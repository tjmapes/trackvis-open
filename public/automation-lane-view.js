// Renders and drives the real animation-timing lane inside the transport bar.
// All geometry/drag math is automation-lane-math.js (pure, tested); this file
// is the DOM/canvas glue: pointer events, drawing, and wiring node drags back
// to the real per-layer startSec/durationMs/exitSec fields.
//
// The drawing here is a deliberate 1:1 port of test-automation-lane.html's
// own drawLane — same insets, same gridlines/axis labels, same chip and dot
// styling, same colours — because that prototype is what the design decision
// (node + duration tail) was actually made against. Diverging from it in the
// real editor is what "why don't all layers have a color" and "this needs to
// look JUST like the prototype" were reports of: two renderers that were
// supposed to be the same thing had quietly drifted apart.
//
// Deliberately not pure — it owns a live <canvas> and reacts to pointer
// events — but it holds no state of its own beyond what a single drag needs;
// everything else is read fresh from `getState()` on every render and drag
// frame, the same "ask, don't cache" shape as audio-transport.js's own drag
// handling.

import {
  timeToX, xToTime, durationToY, yToDuration, clampNode, hitTestNode,
  findNodeSnaps, colorForLayer, clampExit, DURATION_RANGE,
} from './automation-lane-math.js';
import { drawPeakBars } from './waveform-bars-draw.js';

const NODE_R = 7;
const GRAB_R = 14;
const SNAP_SEC = 0.12;
// Lane insets for the FAST/SLOW axis labels and the second gridline labels —
// exactly the prototype's PAD, so the drawable area maps time/duration to
// pixel the same way in both places.
const PAD = { l: 46, r: 14, t: 12, b: 22 };

/** Apply alpha to a hex colour token. Canvas has no colour-mix, and every
 *  token here is a real user-facing theme colour, not a fixed constant —
 *  same reasoning as main.js's own withAlpha for the waveform strip. */
function withAlpha(hex, a) {
  const c = hex.trim();
  if (!c.startsWith('#')) return c;
  const h = c.length === 4 ? c.slice(1).split('').map((ch) => ch + ch).join('') : c.slice(1, 7);
  const num = parseInt(h, 16);
  return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${a})`;
}

/** Reads the real theme tokens once per render — canvas can't reference CSS
 *  custom properties directly, so this is the same "read getComputedStyle,
 *  draw with the value" shape drawTimelineCanvas already uses in main.js for
 *  --tv-accent, extended to the handful of ink/line tokens the lane needs. */
function readTokens() {
  const s = getComputedStyle(document.documentElement);
  const get = (name, fallback) => s.getPropertyValue(name).trim() || fallback;
  return {
    ink: get('--tv-ink', '#16181d'),
    inkSoft: get('--tv-ink-soft', '#5b606b'),
    inkFaint: get('--tv-ink-faint', '#c2c5cf'),
    line: get('--tv-line', '#e8e9ee'),
    accent: get('--tv-accent', '#2a2d36'),
    surface: get('--tv-surface', '#ffffff'),
  };
}

function laneBox(canvas) {
  const rect = canvas.getBoundingClientRect();
  const w = rect.width, h = rect.height;
  return { w, h, iw: Math.max(1, w - PAD.l - PAD.r), ih: Math.max(1, h - PAD.t - PAD.b) };
}

function nodePixels(canvas, layer, clipDur) {
  const { iw, ih } = laneBox(canvas);
  return {
    x: PAD.l + timeToX(layer.startSec, clipDur, iw),
    y: PAD.t + durationToY(layer.durationMs, ih, DURATION_RANGE),
  };
}

function exitPixels(canvas, layer, clipDur) {
  if (layer.exitSec == null) return null;
  const { iw, ih } = laneBox(canvas);
  return {
    x: PAD.l + timeToX(layer.exitSec, clipDur, iw),
    y: PAD.t + durationToY(layer.exitDurationMs ?? 300, ih, DURATION_RANGE),
  };
}

/**
 * Every draggable handle on the lane, flattened. A layer contributes its
 * entrance always and its exit only when it has one.
 */
function handles(canvas, layers, clipDur) {
  const out = [];
  layers.forEach((l, i) => {
    out.push({ ...nodePixels(canvas, l, clipDur), index: i, kind: 'in' });
    const ex = exitPixels(canvas, l, clipDur);
    if (ex) out.push({ ...ex, index: i, kind: 'out' });
  });
  return out;
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {() => {peaks:number[], clipDur:number, layers:Array, selectedId:string|null, nowSec:number|null}} getState
 * @param {{onNodeChange:(id:string,patch:object)=>void, onSelect:(id:string|null)=>void, onScrub:(sec:number)=>void, onScrubEnd:()=>void}} callbacks
 */
export function initAutomationLane(canvas, getState, { onNodeChange, onSelect, onScrub, onScrubEnd }) {
  const ctx = canvas.getContext('2d');
  let hoverId = null;
  let drag = null; // { index, kind, grabX, grabY, snapAtSec }
  // Dragging empty lane background previews the scene at that instant —
  // separate from `drag` (which is always a NODE) so the two can never be
  // confused about which one is active. Pins where you leave it, like a real
  // scrubber, rather than snapping back to rest on release — `null` means
  // "never touched, showing normal rest" (the idle ghost handle at 0);
  // anything else is a real pinned preview, active drag or not.
  let scrubSec = null;
  let draggingScrub = false;
  let tk = readTokens(); // refreshed at the top of every render()

  function chip(ax, ay, lines, color, box) {
    const padX = 8, padY = 6, lh = 16;
    ctx.font = '600 13px -apple-system, system-ui, sans-serif';
    const w0 = ctx.measureText(lines[0]).width;
    ctx.font = '12px -apple-system, system-ui, sans-serif';
    const w1 = lines[1] ? ctx.measureText(lines[1]).width : 0;
    const cw = Math.max(w0, w1) + padX * 2;
    const ch = (lines[1] ? lh * 2 : lh) + padY * 2 - 3;

    let bx = ax + NODE_R + 7;
    let by = ay - ch - NODE_R - 4;
    if (by < 2) by = ay + NODE_R + 4;
    if (bx + cw > box.w - 2) bx = ax - NODE_R - 7 - cw;

    ctx.beginPath();
    ctx.roundRect(bx, by, cw, ch, 6);
    ctx.fillStyle = withAlpha(tk.surface, 0.97);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.textAlign = 'left';
    ctx.font = '600 13px -apple-system, system-ui, sans-serif';
    ctx.fillStyle = tk.ink;
    ctx.fillText(lines[0], bx + padX, by + padY + 10);
    if (lines[1]) {
      ctx.font = '12px -apple-system, system-ui, sans-serif';
      ctx.fillStyle = tk.inkSoft;
      ctx.fillText(lines[1], bx + padX, by + padY + 10 + lh);
    }
  }

  function dot(x, y, color, { hollow, big, ring } = {}) {
    if (ring) {
      ctx.beginPath();
      ctx.arc(x, y, NODE_R + 5, 0, Math.PI * 2);
      ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1;
    }
    ctx.beginPath();
    ctx.arc(x, y, big ? NODE_R + 2 : NODE_R, 0, Math.PI * 2);
    ctx.fillStyle = hollow ? tk.surface : color;
    ctx.fill();
    ctx.strokeStyle = hollow ? color : tk.surface;
    ctx.lineWidth = hollow ? 2.5 : 2;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function render() {
    tk = readTokens();
    const state = getState();
    const dpr = window.devicePixelRatio || 1;
    const box = laneBox(canvas);
    canvas.width = box.w * dpr;
    canvas.height = box.h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);

    const { iw, ih, w } = box;
    const clipDur = state.clipDur;
    const layers = state.layers;

    // Waveform backdrop — faint, purely a timing reference. drawPeakBars
    // paints from (0,0), so the padded drawable area is done via a
    // translated context rather than duplicating its geometry here.
    if (state.peaks?.length) {
      ctx.save();
      ctx.translate(PAD.l, PAD.t);
      drawPeakBars(ctx, state.peaks, {
        width: iw, height: ih, accentColor: withAlpha(tk.inkSoft, 0.16), mutedColor: withAlpha(tk.inkSoft, 0.16),
      });
      ctx.restore();
    }

    // Frame + second gridlines.
    ctx.lineWidth = 1;
    ctx.strokeStyle = tk.line;
    ctx.strokeRect(PAD.l + 0.5, PAD.t + 0.5, iw - 1, ih - 1);
    ctx.fillStyle = tk.inkFaint;
    ctx.font = '10px -apple-system, system-ui, sans-serif';
    ctx.textAlign = 'center';
    const gridStep = clipDur > 30 ? 5 : 2;
    for (let s = 0; s <= clipDur; s += gridStep) {
      const x = PAD.l + timeToX(s, clipDur, iw);
      ctx.beginPath();
      ctx.moveTo(x + 0.5, PAD.t); ctx.lineTo(x + 0.5, PAD.t + ih);
      ctx.strokeStyle = s === 0 ? tk.line : withAlpha(tk.line, 0.75);
      ctx.stroke();
      ctx.fillStyle = tk.inkFaint;
      ctx.fillText(`${s}s`, x, PAD.t + ih + 14);
    }

    // Y axis: FAST at the top, SLOW at the bottom.
    ctx.textAlign = 'right';
    ctx.fillStyle = tk.inkSoft;
    ctx.font = '10px -apple-system, system-ui, sans-serif';
    ctx.fillText('FAST', PAD.l - 8, PAD.t + 9);
    ctx.fillText('SLOW', PAD.l - 8, PAD.t + ih - 1);

    // Snap guide, while dragging. Not a theme token — deliberately the same
    // loud magenta every other snap guide in the app (fabric-overlay's
    // alignment guides) uses, so a snap reads the same everywhere it happens.
    if (drag?.snapAtSec != null) {
      const x = PAD.l + timeToX(drag.snapAtSec, clipDur, iw);
      ctx.strokeStyle = '#ff21b0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, PAD.t); ctx.lineTo(x, PAD.t + ih);
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    // One line, not two: it's the scrubber when idle (dragging previews a
    // moment) and the real playhead the instant playback starts — the same
    // gesture continues into the same visual, so pressing Play from a
    // scrubbed position doesn't jump. Position comes from real playback
    // (state.nowSec) whenever it's actually running; otherwise from the
    // scrub position, pinned wherever it was left, or 0 if never touched.
    // audio-transport.js resets the pin back to 0 on Stop — a playhead parks
    // at the start, not at whatever spot it was scrubbed to last.
    {
      const live = state.nowSec != null && state.nowSec >= 0 && state.nowSec <= clipDur;
      const sec = live ? state.nowSec : (scrubSec ?? 0);
      const sx = PAD.l + timeToX(sec, clipDur, iw);
      const active = live || scrubSec != null;
      ctx.strokeStyle = active ? tk.accent : withAlpha(tk.accent, 0.35);
      ctx.lineWidth = active ? 2 : 1.5;
      if (!active) ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(sx, PAD.t); ctx.lineTo(sx, PAD.t + ih);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx - 5, PAD.t); ctx.lineTo(sx + 5, PAD.t); ctx.lineTo(sx, PAD.t + 7);
      ctx.closePath();
      if (active) {
        ctx.fillStyle = tk.accent;
        ctx.fill();
      } else {
        ctx.fillStyle = tk.surface;
        ctx.fill();
        ctx.strokeStyle = withAlpha(tk.accent, 0.5);
        ctx.stroke();
      }
      if (active) {
        ctx.textAlign = 'center';
        ctx.font = '600 11px -apple-system, system-ui, sans-serif';
        ctx.fillStyle = tk.accent;
        ctx.fillText(`${sec.toFixed(2)}s`, sx, PAD.t + ih + 14);
      }
    }

    // Selected drawn last so its label/ring sit above neighbours when bunched.
    const order = layers
      .map((l, i) => ({ l, i }))
      .sort((a, b) => (a.l.id === state.selectedId ? 1 : 0) - (b.l.id === state.selectedId ? 1 : 0));

    for (const { l, i } of order) {
      const color = l.color || colorForLayer(l.id);
      const { x, y } = nodePixels(canvas, l, clipDur);
      const ex = exitPixels(canvas, l, clipDur);
      const isDragging = drag && drag.index === i;
      const isSel = l.id === state.selectedId;
      const isHot = isSel || l.id === hoverId;

      if (ex) {
        const xInEnd = PAD.l + timeToX(Math.min(clipDur, l.startSec + l.durationMs / 1000), clipDur, iw);
        ctx.strokeStyle = color;
        ctx.globalAlpha = isHot ? 0.5 : 0.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(xInEnd, y); ctx.lineTo(ex.x, ex.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      ctx.strokeStyle = color;
      ctx.globalAlpha = isHot ? 0.95 : 0.42;
      ctx.lineWidth = isDragging || isSel ? 5 : 4;
      ctx.lineCap = 'round';

      const x2 = PAD.l + timeToX(Math.min(clipDur, l.startSec + l.durationMs / 1000), clipDur, iw);
      ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x2, y);
      ctx.stroke();

      if (ex) {
        const xOutEnd = PAD.l + timeToX(Math.min(clipDur, l.exitSec + (l.exitDurationMs ?? 300) / 1000), clipDur, iw);
        ctx.beginPath();
        ctx.moveTo(ex.x, ex.y); ctx.lineTo(xOutEnd, ex.y);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1;

      dot(x, y, color, { big: isDragging && drag.kind === 'in', ring: isSel });
      if (ex) dot(ex.x, ex.y, color, { hollow: true, big: isDragging && drag.kind === 'out', ring: isSel });

      // Ghost exit handle: only on the selected layer with no exit yet.
      if (isSel && !ex) {
        const gx = PAD.l + iw - 10;
        ctx.globalAlpha = 0.4;
        ctx.setLineDash([2, 3]);
        dot(gx, y, color, { hollow: true });
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.textAlign = 'right';
        ctx.font = '10px -apple-system, system-ui, sans-serif';
        ctx.fillStyle = tk.inkFaint;
        ctx.fillText('drag to add exit', gx - NODE_R - 5, y + 3);
      }

      // Text only for the selected/hovered layer — colour carries identity
      // the rest of the time.
      if (isHot) {
        const end = l.startSec + l.durationMs / 1000;
        chip(x, y, [
          l.label || l.id,
          `in ${l.startSec.toFixed(2)}s → ${end.toFixed(2)}s · ${Math.round(l.durationMs)}ms`,
        ], color, box);
        if (ex) {
          chip(ex.x, ex.y, [
            `out ${l.exitSec.toFixed(2)}s`,
            `${Math.round(l.exitDurationMs ?? 0)}ms fade`,
          ], color, box);
        }
      }
    }
  }

  function pointerPos(e) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function onPointerDown(e) {
    let state = getState();
    const box = laneBox(canvas);
    let hs = handles(canvas, state.layers, state.clipDur);
    const p = pointerPos(e);
    let hit = hitTestNode(p.x, p.y, hs, GRAB_R);

    // The ghost exit handle on a selected layer with none: grabbing it
    // CREATES the exit, so adding one is the same gesture as moving one — the
    // drag has to continue from here, not stop, or the node lands pinned at
    // the ghost's fixed position with no way to place it in the same
    // gesture. onNodeChange mutates the real layer synchronously (see
    // audio-transport.js's ensureLane), so re-reading getState() right after
    // it already sees the new exit and can find its handle to keep dragging.
    if (hit == null && state.selectedId) {
      const l = state.layers.find((x) => x.id === state.selectedId);
      if (l && l.exitSec == null) {
        const g = { x: PAD.l + box.iw - 10, y: nodePixels(canvas, l, state.clipDur).y };
        if (hitTestNode(p.x, p.y, [g], GRAB_R) === 0) {
          const exitSec = clampExit({ ...l, exitSec: xToTime(g.x - PAD.l, state.clipDur, box.iw) }, state.clipDur);
          onNodeChange?.(l.id, { exitSec, exitDurationMs: l.exitDurationMs ?? 300 });
          state = getState();
          hs = handles(canvas, state.layers, state.clipDur);
          hit = hs.findIndex((h) => state.layers[h.index].id === l.id && h.kind === 'out');
        }
      }
    }

    if (hit == null) {
      onSelect?.(null);
      // Empty lane background: scrub instead of dragging a node. Pinned to
      // the pointer immediately (not just on move) so even a click-and-hold
      // with no drag shows the scene at that instant right away.
      draggingScrub = true;
      scrubSec = xToTime(p.x - PAD.l, state.clipDur, box.iw);
      onScrub?.(scrubSec);
      try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
      canvas.style.cursor = 'ew-resize';
      render();
      return;
    }
    const h = hs[hit];
    const layer = state.layers[h.index];
    onSelect?.(layer.id);
    drag = {
      index: h.index, kind: h.kind, grabX: p.x - h.x, grabY: p.y - h.y, snapAtSec: null,
      // Raw (unscaled) pointer-mapped time/duration as of the last move —
      // shift-drag scales the DELTA since this, not the absolute distance
      // from the drag's start. Anchoring to "since last event" instead of
      // "since drag start" is what makes the fine-control ratio the same
      // physical-pixels-per-second regardless of how many pointermove
      // events the browser happens to fire during the drag.
      lastRawT: xToTime(h.x - PAD.l, state.clipDur, box.iw),
      lastRawD: yToDuration(h.y - PAD.t, box.ih, DURATION_RANGE),
    };
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor = 'grabbing';
    e.preventDefault();
    render();
  }

  function onPointerMove(e) {
    const state = getState();
    const box = laneBox(canvas);
    const p = pointerPos(e);

    if (draggingScrub) {
      scrubSec = Math.max(0, Math.min(state.clipDur, xToTime(p.x - PAD.l, state.clipDur, box.iw)));
      onScrub?.(scrubSec);
      render();
      return;
    }

    if (!drag) {
      const hs = handles(canvas, state.layers, state.clipDur);
      const idx = hitTestNode(p.x, p.y, hs, GRAB_R);
      const nextHover = idx == null ? null : state.layers[hs[idx].index].id;
      if (nextHover !== hoverId) { hoverId = nextHover; render(); }
      // Empty background is scrubable everywhere, not just at the parked
      // handle — ew-resize hints that before anyone has to discover it by
      // clicking blind.
      canvas.style.cursor = idx == null ? 'ew-resize' : 'grab';
      return;
    }

    canvas.style.cursor = 'grabbing';
    const layer = state.layers[drag.index];
    if (!layer) return;

    const px = p.x - drag.grabX - PAD.l;
    const py = p.y - drag.grabY - PAD.t;
    const curT = drag.kind === 'in' ? layer.startSec : layer.exitSec;
    const curD = drag.kind === 'in' ? layer.durationMs : (layer.exitDurationMs ?? 300);
    const rawT = xToTime(px, state.clipDur, box.iw);
    const rawD = yToDuration(py, box.ih, DURATION_RANGE);
    // Fine control scales the RAW delta since the last move event, not the
    // absolute distance from the drag's start — scaling toward an absolute
    // target instead converges most of the way there within the first few
    // pointermove events a real drag fires, so shift barely felt different
    // by release. Delta-scaling keeps a fixed physical-pixels-to-value
    // ratio no matter how many events fire.
    let t = e.shiftKey ? curT + (rawT - drag.lastRawT) * 0.25 : rawT;
    let d = e.shiftKey ? curD + (rawD - drag.lastRawD) * 0.25 : rawD;
    drag.lastRawT = rawT;
    drag.lastRawD = rawD;

    const others = [];
    state.layers.forEach((l, i) => {
      if (!(i === drag.index && drag.kind === 'in')) others.push({ startSec: l.startSec, durationMs: l.durationMs });
      if (l.exitSec != null && !(i === drag.index && drag.kind === 'out')) {
        others.push({ startSec: l.exitSec, durationMs: l.exitDurationMs ?? 300 });
      }
    });
    const snap = findNodeSnaps({ startSec: t }, others, SNAP_SEC);
    drag.snapAtSec = null;
    if (snap) { t = snap.atSec; drag.snapAtSec = snap.atSec; }

    if (drag.kind === 'in') {
      const clamped = clampNode({ startSec: t, durationMs: d }, { clipDur: state.clipDur, range: DURATION_RANGE });
      const next = { ...layer, ...clamped };
      const exitSec = clampExit(next, state.clipDur);
      onNodeChange?.(layer.id, { ...clamped, exitSec: layer.exitSec == null ? null : exitSec });
    } else {
      const clamped = clampNode({ startSec: t, durationMs: d }, { clipDur: state.clipDur, range: DURATION_RANGE });
      const exitSec = clampExit({ ...layer, exitSec: clamped.startSec, exitDurationMs: clamped.durationMs }, state.clipDur);
      onNodeChange?.(layer.id, { exitSec, exitDurationMs: clamped.durationMs });
    }
  }

  function onPointerUp() {
    if (drag) { drag = null; canvas.style.cursor = 'default'; render(); }
    if (draggingScrub) {
      // Stays pinned where it was released — like a real scrubber, not a
      // press-and-hold peek. Only closing the lane (resetScrub, below) or a
      // double-click on empty background clears it back to rest.
      draggingScrub = false;
      canvas.style.cursor = 'ew-resize';
      render();
    }
  }

  function onDoubleClick(e) {
    const state = getState();
    const hs = handles(canvas, state.layers, state.clipDur);
    const p = pointerPos(e);
    const idx = hitTestNode(p.x, p.y, hs, GRAB_R);
    if (idx == null) {
      // Empty background: double-click clears a pinned scrub back to rest.
      if (scrubSec != null) { scrubSec = null; onScrubEnd?.(); render(); }
      return;
    }
    const h = hs[idx];
    if (h.kind === 'out') onNodeChange?.(state.layers[h.index].id, { exitSec: null, exitDurationMs: null });
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('dblclick', onDoubleClick);

  return {
    render,
    /** Clears a pinned scrub back to rest — called when the lane closes, so
     *  reopening it later starts fresh rather than still parked wherever it
     *  was last left. Does not itself touch the real intro/exit clock
     *  (main.js's endIntroScrub, called separately, owns that). */
    resetScrub() {
      scrubSec = null;
      draggingScrub = false;
    },
    destroy() {
      canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
    },
  };
}
