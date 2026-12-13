// The scene's clock, always visible under the preview.
//
// Time is the one thing every scene has, and it used to live two clicks away
// inside a nav panel — which is why "where do I trim this video?" was a fair
// question rather than a labelling problem. The window that this strip owns
// is not merely export length: `getClipAnimT()` makes it the period of every
// loop animation, so it is the scene's heartbeat.
//
// This transport is growing an optional per-layer automation lane (design
// locked: one node pair per layer — filled for entrance, hollow for exit —
// dragged directly on the lane; prototyped at public/test-automation-lane.html)
// swapped in over this same waveform strip, not stacked alongside it.
//
// Deliberately still NOT a CapCut-style timeline even with that added: no
// clips, no tracks, no arbitrary nesting — exactly one node pair per layer,
// always. Chosen over a real timeline because it is simpler to build and to
// use, and because the node-on-a-lane idiom is what DAW users already know
// from Logic/Ableton automation lanes — this adopts that pattern rather than
// inventing a new one.
//
// The waveform, the drag and the peaks are all the pre-existing scrubber:
// #clipSection was MOVED here, not rebuilt, so drawTimelineCanvas /
// beginClipDrag / timelinePct / clipHitTest keep working untouched. What is
// new is the empty state, the play button and the source menu.

import { setIcon, refreshIcons } from './icons.js';
import { syncNavWaveform } from './nav-waveform.js';
import { initAutomationLane } from './automation-lane-view.js';
import { colorForLayer } from './automation-lane-math.js';
import { computePeaks } from './waveform-peaks-math.js';
import { closeDrawer } from './ctx-toolbar.js';

/**
 * Publish the transport's real height so the zoom HUD can sit above it.
 *
 * It used to be a hardcoded px value in CSS, re-measured by hand whenever the
 * strip changed — which meant it was wrong every time somebody forgot, most
 * recently overlapping the waveform when the strip grew from 36px to 50px.
 * A ResizeObserver makes the two impossible to desynchronise.
 */
function trackTransportHeight() {
  const el = document.querySelector('.audio-transport');
  const col = document.querySelector('.preview-col') || document.documentElement;
  if (!el || typeof ResizeObserver === 'undefined') return;
  const publish = () => col.style.setProperty('--tv-transport-h', `${Math.round(el.getBoundingClientRect().height)}px`);
  new ResizeObserver(publish).observe(el);
  publish();
}

const app = () => window.__tvApp;
const $ = id => document.getElementById(id);

/** Video layers that could supply audio — anything holding a video. */
function audioCandidates() {
  const a = app();
  if (!a) return [];
  // Only videos with AUDIBLE audio. Stock footage routinely ships a full but
  // silent track, so "has a video element" — or even "has an audio track" —
  // would offer the user silence. layerHasAudio is set by a background probe
  // on load, so a video not yet probed simply is not offered yet.
  return (a.photoLayerIds || [])
    .filter(id => a.photoLayers?.[id]?._videoEl && a.layerHasAudio?.(id))
    .map(id => ({ id, name: a.photoLayers[id].bgVideoDisplayName || 'Video' }));
}

// ── Window handles ───────────────────────────────────────────────────────────
//
// The length used to be a slider sitting apart from the window it described,
// which meant setting a clip took two controls that never looked related.
// Dragging the edges is the same gesture as dragging the window, so the whole
// selection is operated one way.
//
// The hidden #clipDurationSlider stays the clamp's source of truth: wakeServer
// writes the server's export cap onto its `max`, so reading it here means the
// handles cannot exceed what the server will actually render.

function clipBounds() {
  const slider = $('clipDurationSlider');
  return {
    min: parseFloat(slider?.min) || 5,
    max: parseFloat(slider?.max) || 20,
  };
}

/** Place the handles at the window's edges. Called after every timeline draw. */
export function syncClipHandles() {
  const a = app();
  const wrap = $('timelineWrap');
  const inH = $('clipHandleIn');
  const outH = $('clipHandleOut');
  if (!wrap || !inH || !outH) return;
  const dur = a?.audioBuf?.duration || 0;
  if (!dur) { inH.hidden = true; outH.hidden = true; return; }
  const start = a.clipStart || 0;
  const len = a.clipDuration || 0;
  inH.hidden = false;
  outH.hidden = false;
  inH.style.left = `${(start / dur) * 100}%`;
  outH.style.left = `${Math.min(100, ((start + len) / dur) * 100)}%`;
}

function beginHandleDrag(e, edge) {
  const a = app();
  const wrap = $('timelineWrap');
  const dur = a?.audioBuf?.duration || 0;
  if (!wrap || !dur) return;
  e.preventDefault();
  e.stopPropagation(); // must not also start the move-the-window drag
  const rect = wrap.getBoundingClientRect();
  const { min, max } = clipBounds();
  const at = clientX => Math.max(0, Math.min(dur, ((clientX - rect.left) / rect.width) * dur));

  // Pinned ONCE, not recomputed per move. setClipDuration rounds to a whole
  // second, so a length derived from the live window carried that rounding
  // error back into the next frame's end position — the selection marched
  // sideways a few milliseconds at a time for as long as you dragged.
  // Rounding here, and holding the fixed edge still, makes the drag exact.
  const fixedEnd = (a.clipStart || 0) + (a.clipDuration || 0);
  const fixedStart = a.clipStart || 0;

  const move = ev => {
    const t = at(ev.clientX);
    const len = Math.round(Math.max(min, Math.min(max, edge === 'in' ? fixedEnd - t : t - fixedStart)));
    a.setClipDuration?.(len, { persist: false });
    // The IN edge moves the start so the OUT edge lands back where it was;
    // the OUT edge leaves the start alone.
    if (edge === 'in') a.setClipStart?.(fixedEnd - len, { persist: false });
    syncClipHandles();
    refreshAutomationLane();
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    a.saveSettings?.();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

/**
 * Fill the source dropdown. Rebuilt on every open because its contents depend
 * on which layers currently hold video — a menu listing a layer deleted a
 * moment ago is worse than no menu.
 *
 * Bootstrap's dropdown rather than a hand-rolled one: it sizes to its content
 * and handles viewport overflow, which the custom version did not — long
 * track names were being clipped.
 */
function buildSourceMenu(menuId = 'audioSourceMenu') {
  const a = app();
  const menu = $(menuId);
  if (!menu) return;
  menu.innerHTML = '';

  const item = (label, sub, onClick, { active = false, iconName = null, destructive = false } = {}) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dropdown-item audio-source-item'
      + (active ? ' is-active' : '') + (destructive ? ' is-destructive' : '');
    b.innerHTML = (iconName ? `<i data-lucide="${iconName}" class="audio-source-item-icon" aria-hidden="true"></i>` : '') +
      `<span class="audio-source-item-text">` +
        `<span class="audio-source-item-label"></span>` +
        (sub ? `<span class="audio-source-item-sub"></span>` : '') +
      `</span>`;
    // textContent, not innerHTML: a track name is user-supplied.
    b.querySelector('.audio-source-item-label').textContent = label;
    if (sub) b.querySelector('.audio-source-item-sub').textContent = sub;
    b.addEventListener('click', onClick);
    li.appendChild(b);
    menu.appendChild(li);
  };

  const origin = a?.audioOrigin;
  const sep = () => {
    const li = document.createElement('li');
    li.innerHTML = '<hr class="dropdown-divider my-1">';
    menu.appendChild(li);
  };

  // What is playing, first and named. The menu used to open on "Upload a
  // track…" with the current track nowhere in it, so the one thing you came
  // to check was the one thing missing. Reported.
  if (origin) {
    const name = origin.name || a?.audioFileName || 'Track';
    item(name, origin.kind === 'layer' ? 'From this video\u2019s audio' : 'Currently the scene\u2019s audio',
      () => {}, { active: true, iconName: origin.kind === 'layer' ? 'film' : 'music' });
  }

  for (const cand of audioCandidates()) {
    if (a?.layerOwnsAudio?.(cand.id)) continue;   // already shown as current
    item(cand.name, 'Use this video\u2019s audio', async () => {
      await a?.useLayerAudio?.(cand.id);
      sync();
    }, { iconName: 'film' });
  }

  sep();

  // Replace vs Upload: the same file input, but the word has to match what it
  // does. With a track loaded, picking another one replaces it.
  item(origin ? 'Replace track\u2026' : 'Upload a track\u2026', 'MP3 \u00b7 WAV \u00b7 max 10 min',
    () => $('audioInput')?.click(), { iconName: 'upload' });

  if (origin) {
    item('Delete track', 'The scene plays silently', () => { a?.clearAudio?.(); sync(); },
      { iconName: 'trash-2', destructive: true });
  }

  refreshIcons(menu);
}

/** Reflect the current audio state. Safe to call as often as you like. */
export function sync() {
  const a = app();
  const hasAudio = !!a?.audioBuf;
  // Track loaded or cleared — the nav decoration only exists when there is a
  // song, so it has to hear about this, not just about play/pause.
  syncNavWaveform();
  const empty = $('audioTransportEmpty');
  const loaded = $('audioTransportLoaded');
  if (!empty || !loaded) return;

  empty.hidden = hasAudio;
  loaded.hidden = !hasAudio;
  if (!hasAudio) { const b = $('audioTransportSource'); if (b) b.hidden = true; }
  // A source-menu click (e.g. Delete track) fires from INSIDE whichever
  // dropdown is currently open, then this function immediately swaps which
  // container is hidden. Reported live: deleting the track left the OTHER
  // (now-revealed) dropdown's menu stuck open with no way to close it — its
  // toggle button had just appeared, so nothing had ever told Bootstrap to
  // hide it. Force both closed on every state change rather than trust
  // whichever one happens to still be tracking itself correctly.
  const srcToggle = $('audioTransportSource');
  const addToggle = $('audioTransportAdd');
  if (srcToggle) bootstrap.Dropdown.getInstance(srcToggle)?.hide();
  if (addToggle) bootstrap.Dropdown.getInstance(addToggle)?.hide();

  if (!hasAudio) {
    // Only offer the video route when there is actually a video to take it
    // from — an option that cannot be chosen is just noise.
    const cands = audioCandidates();
    const hint = $('audioTransportHint');
    if (hint) {
      hint.hidden = cands.length === 0;
      hint.textContent = cands.length ? 'or use a video’s audio' : '';
    }
    return;
  }

  const name = a.audioOrigin?.name || 'Track';
  const nameEl = $('audioTransportName');
  if (nameEl) nameEl.textContent = name.length > 26 ? `${name.slice(0, 26)}…` : name;
  const srcBtn = $('audioTransportSource');
  if (srcBtn) {
    // Nothing to name when there is no audio, and the transport's empty
    // state is already the invitation — two prompts for one action is worse
    // than one.
    srcBtn.hidden = false;
    srcBtn.title = a.audioOrigin?.kind === 'layer' ? `Audio from ${name}` : name;
    // Song file and a video's own soundtrack rendered identically (same music
    // note, same plain name) — indistinguishable in a screenshot, which cost
    // real time diagnosing a customer's start-point report. Film icon for the
    // layer-sourced case makes the distinction visible without hovering.
    setIcon(srcBtn, a.audioOrigin?.kind === 'layer' ? 'film' : 'music');
  }
  syncPlayIcon();
  syncClipHandles();
  refreshAutomationLane();
}

/**
 * The line showing where in the song you are. Driven by the app's own
 * startedAt via playheadSec, so it cannot drift from what you hear — a
 * second clock would.
 */
export function syncPlayhead() {
  const a = app();
  const el = $('clipPlayhead');
  if (el) {
    const dur = a?.audioBuf?.duration || 0;
    const at = a?.playheadSec ?? 0;
    if (!dur || !a?.isPlaying) { el.hidden = true; }
    else { el.hidden = false; el.style.left = `${Math.max(0, Math.min(100, (at / dur) * 100))}%`; }
  }
  // The "(20s)" clip-length readout counts down while playing rather than
  // sitting fixed at the configured length — the one number in the
  // transport that a person watching a preview actually wants live.
  // Restored to the plain length the moment playback stops (this runs once
  // more on stop, from syncPlayIcon).
  const clipDur = a?.clipDuration || 0;
  const remaining = a?.isPlaying
    ? Math.max(0, Math.ceil(clipDur - ((a.playheadSec ?? 0) - (a.clipStart || 0))))
    : clipDur;
  const text = `(${remaining}s)`;
  const lenLabel = $('clipLenLabel');
  const mobileLenLabel = $('mobileClipLen');
  if (lenLabel) lenLabel.textContent = text;
  if (mobileLenLabel) mobileLenLabel.textContent = text;
  refreshAutomationLane();
}

let _playheadRaf = null;
function runPlayheadLoop() {
  syncPlayhead();
  _playheadRaf = app()?.isPlaying ? requestAnimationFrame(runPlayheadLoop) : null;
}

/** Mirror the app's own play state rather than tracking a second copy. */
export function syncPlayIcon() {
  const btn = $('audioTransportPlay');
  if (!btn) return;
  const playing = !!app()?.isPlaying;
  // Stop, not pause: togglePreview calls stopAudio(clipStart), which returns
  // the playhead to the start of the window. A pause glyph promised a resume
  // that never existed.
  setIcon(btn, playing ? 'square' : 'play');
  btn.setAttribute('aria-label', playing ? 'Stop' : 'Play');
  // Same signal, so the nav decoration can never disagree with the transport.
  syncNavWaveform();
  // Only animate while something is playing; an idle rAF loop is a tax on
  // every scene that is just sitting there.
  if (playing && !_playheadRaf) runPlayheadLoop();
  else if (!playing) {
    cancelAnimationFrame(_playheadRaf); _playheadRaf = null; syncPlayhead();
    // Back to the start on Stop, not wherever it was scrubbed to — the one
    // line is a playhead first, a scrubber second, and a playhead parks at
    // 0. Reset on STOP rather than on Play-start (the previous behaviour):
    // resetting right as playback began was what made the line visibly jump
    // the instant Play was pressed, since real playback source (state.nowSec)
    // took over mid-transition instead of continuing smoothly from the same
    // pinned position it just resumed from.
    laneHandle?.resetScrub?.();
  }
}

// ── Animation timing lane ────────────────────────────────────────────────
//
// Text-layer-only scope (v1): the intro-timing model this reads/writes
// (startSec/durationMs/exitSec/exitDurationMs) only exists for text layers —
// photo/logo/wave have their own separate, non-staggered intro flags that
// this feature doesn't touch yet.

let laneOpen = false;
let laneSelectedId = null;
let laneHandle = null;

/** Every animatable text layer, in stagger order, with a display-ready
 *  timing even for a layer that has never been dragged: falls back to the
 *  same formula the pre-lane renderer always used, computed but NOT
 *  persisted until the user actually drags the node (mirrors
 *  intro-timing-migration.js's own formula exactly, so a freshly opened lane
 *  never shows a position different from what is already playing). */
function laneLayers() {
  const a = app();
  if (!a) return [];
  // Same list the layers panel colours its rows from (main.js's
  // animatableTextOrder) — one source, so a node and its row can never end up
  // with two different colours for the same layer.
  const order = a.animatableTextOrder || [];
  const introDurationMs = a.introDurationMs ?? 2500;
  return order.map((id, index) => {
    const layer = a.textLayers[id];
    const startSec = layer.startSec ?? (index * introDurationMs * 0.2) / 1000;
    const durationMs = layer.durationMs ?? introDurationMs;
    return {
      id,
      label: (layer.text || id).trim().split('\n')[0].slice(0, 18),
      color: colorForLayer(id, order),
      startSec,
      durationMs,
      exitSec: layer.exitSec ?? null,
      exitDurationMs: layer.exitDurationMs ?? null,
    };
  });
}

function laneState() {
  const a = app();
  const clipDur = a?.clipDuration || 10;
  let peaks = [];
  if (a?.audioBuf) {
    peaks = computePeaks(a.audioBuf.getChannelData(0), a.audioBuf.sampleRate, a.clipStart || 0, clipDur, 300);
  }
  // Clip-relative, matching the lane's own zoomed axis — playheadSec is
  // absolute song position, but every node's startSec is relative to the
  // clip window's own start.
  const nowSec = a?.isPlaying ? (a.playheadSec ?? 0) - (a.clipStart || 0) : null;
  return { peaks, clipDur, layers: laneLayers(), selectedId: laneSelectedId, nowSec };
}

function ensureLane() {
  if (laneHandle) return laneHandle;
  const canvas = $('timingLaneCanvas');
  if (!canvas) return null;
  laneHandle = initAutomationLane(canvas, laneState, {
    onNodeChange(id, patch) {
      const a = app();
      const layer = a?.textLayers?.[id];
      if (!layer) return;
      // Seed BOTH fields on first drag if either is still using the
      // formula fallback — otherwise a duration-only drag would leave
      // startSec unset and the next lane render would snap it back to the
      // formula position on the very next read.
      const current = laneLayers().find((l) => l.id === id);
      layer.startSec = patch.startSec ?? current?.startSec ?? layer.startSec;
      layer.durationMs = patch.durationMs ?? current?.durationMs ?? layer.durationMs;
      if ('exitSec' in patch) layer.exitSec = patch.exitSec;
      if ('exitDurationMs' in patch) layer.exitDurationMs = patch.exitDurationMs;
      a.saveSettings?.();
      a.resetIntroAnim?.();
      a.kickRender?.();
      laneHandle.render();
    },
    onSelect(id) {
      laneSelectedId = id;
      // Highlight-only: clicking a node must not open any panel — the lane
      // itself already shows the layer's name and colour on click.
      window.__tvDesktopEditor?.highlightLayerRow?.(id);
      laneHandle.render();
    },
    onScrub(sec) {
      app()?.setIntroScrubSec?.(sec);
    },
    onScrubEnd() {
      app()?.endIntroScrub?.();
    },
  });
  return laneHandle;
}

/** Called by desktop-editor.js's selectLayerTab so clicking a layer row in
 *  the existing layers panel highlights (does not re-select, avoiding a
 *  feedback loop) its node here too. */
function onLayerSelected(id) {
  if (!laneOpen || laneSelectedId === id) return;
  laneSelectedId = id;
  laneHandle?.render();
}

function setLaneOpen(open) {
  laneOpen = open;
  const wrap = $('timingLaneWrap');
  const waveWrap = $('timelineWrap');
  const btn = $('audioTransportTiming');
  const loaded = $('audioTransportLoaded');
  const resizeHandle = $('audioTransportResizeHandle');
  if (wrap) wrap.hidden = !open;
  if (waveWrap) waveWrap.hidden = open;
  if (btn) btn.setAttribute('aria-pressed', String(open));
  if (resizeHandle) resizeHandle.hidden = !open;
  loaded?.classList.toggle('is-lane-open', open);
  if (open) {
    // The lane wants as much width as the transport row can give it. The
    // left drawer (layer settings, templates, etc.) is the other thing on
    // screen competing for that same horizontal space, and a scene is never
    // being timed and having its style edited in the same glance — so
    // opening the lane closes whichever drawer pane was open, handing the
    // whole canvas column's width to the transport instead of splitting it
    // three ways.
    closeDrawer();
    ensureLane()?.render();
  } else {
    // A pinned (or in-progress) scrub must not survive the lane closing —
    // otherwise reopening it later would still be stuck showing whatever
    // instant it was left on instead of starting fresh.
    app()?.endIntroScrub?.();
    laneHandle?.resetScrub?.();
  }
}

// Only text layers ever populate the lane (laneLayers() above). A scene with
// none — no text layers at all, or every one animate-off — has nothing to
// show; the toggle button staying enabled invited opening an empty lane with
// no explanation. Reported live: "should the timeline button even show when
// there is no text?"
function hasAnyLaneLayers() {
  return laneLayers().length > 0;
}

function refreshAutomationLane() {
  const btn = $('audioTransportTiming');
  const hasLayers = hasAnyLaneLayers();
  if (btn) {
    btn.hidden = !hasLayers;
    btn.disabled = !hasLayers;
  }
  if (!hasLayers && laneOpen) setLaneOpen(false);
  if (laneOpen) laneHandle?.render();
}

const LANE_MIN_H = 140;
const LANE_MAX_H = 480;

/** Drags the strip straddling the transport's top border to resize the
 *  lane. Height lives as an inline --tv-lane-h custom property on
 *  #timingLaneWrap itself (read by the CSS rule that sizes it), rather than
 *  in JS state, so it just keeps working across re-renders with no extra
 *  bookkeeping. */
function initLaneResize() {
  const handle = $('audioTransportResizeHandle');
  const wrap = $('timingLaneWrap');
  if (!handle || !wrap) return;
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = wrap.getBoundingClientRect().height || 210;
    handle.classList.add('is-dragging');
    try { handle.setPointerCapture(e.pointerId); } catch (_) {}
    const move = (ev) => {
      // The handle sits ABOVE the transport, so dragging it UP (smaller
      // clientY) has to make the lane TALLER, not shorter.
      const h = Math.max(LANE_MIN_H, Math.min(LANE_MAX_H, startH + (startY - ev.clientY)));
      wrap.style.setProperty('--tv-lane-h', `${h}px`);
      refreshAutomationLane();
    };
    const up = () => {
      handle.classList.remove('is-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
}

window.__tvAutomationLane = { onLayerSelected, refresh: refreshAutomationLane };

// Exposed so main.js can refresh the strip once a background audio probe
// answers, without importing this module's internals.
window.__tvAudioTransport = { sync, syncPlayIcon, syncClipHandles, refreshAutomationLane };

export function initAudioTransport() {
  if (!$('audioTransport')) return;
  trackTransportHeight();
  void import('./nav-waveform.js').then((m) => m.initNavWaveform());

  // Both the empty-state button and the hint open the same file picker the
  // Audio panel uses, so there is one upload path, not two.
  // Empty state: with a video present the choice is worth offering, otherwise
  // go straight to the file picker rather than showing a one-item menu.
  const openFromEmpty = () => {
    // Straight to the file picker when there is nothing to choose between —
    // a one-item menu is a click for nothing.
    if (!audioCandidates().length) { $('audioInput')?.click(); return; }
    buildSourceMenu('audioSourceMenuEmpty');
    bootstrap.Dropdown.getOrCreateInstance($('audioTransportAdd')).show();
  };
  $('audioTransportAdd')?.addEventListener('click', openFromEmpty);
  $('audioTransportHint')?.addEventListener('click', openFromEmpty);

  $('clipHandleIn')?.addEventListener('pointerdown', e => beginHandleDrag(e, 'in'));
  $('clipHandleOut')?.addEventListener('pointerdown', e => beginHandleDrag(e, 'out'));

  // Wrapped, NOT passed directly: a listener is called with the Event as its
  // first argument, which would land in buildSourceMenu's menuId parameter
  // and make it look up an element by an Event object — returning null, so
  // the menu silently stayed empty.
  $('audioSourceHost')?.addEventListener('show.bs.dropdown', () => buildSourceMenu());

  // Reuses the existing preview toggle, so the transport cannot disagree with
  // the app's own playback state.
  $('audioTransportPlay')?.addEventListener('click', () => {
    app()?.togglePreview?.();
    // The toggle is async in places; settle the icon on the next frame.
    requestAnimationFrame(syncPlayIcon);
  });

  $('audioTransportTiming')?.addEventListener('click', () => setLaneOpen(!laneOpen));
  initLaneResize();

  // Growing/shrinking the lane changes .audio-transport's own height, which
  // trackTransportHeight already observes for --tv-transport-h — piggyback
  // on that same observer to keep the lane's canvas sized correctly rather
  // than adding a second one.
  const transportEl = $('audioTransport');
  if (transportEl && typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => refreshAutomationLane()).observe(transportEl);
  }

  sync();
}
