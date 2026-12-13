// Waveform styles that remember previous frames.
//
// The fourteen styles in main.js are stateless — each frame draws the current
// spectrum and nothing else. These six carry memory, which is the whole point:
// the reference that prompted them is a spectrum with a pale outline hanging
// above it, and that outline is what the sound just WAS.
//
// Two rules make that memory safe.
//
// 1. Decay runs on the VIRTUAL clock, never on frame count or wall time.
//    Exports are deterministic — driven by export-elapsed seconds — and a decay
//    measured per frame would fall at a different rate whenever the render rate
//    differed from playback, so the same scene would export differently each
//    run. Every style here is a function of `dt` in seconds.
//
// 2. State resets when the clock jumps backwards (a loop, a seek, the start of
//    an export). Without that the first frames of an export inherit whatever
//    the editor happened to be showing.
//
// Trails need the canvas NOT to be cleared, which the editor cannot offer — it
// clears every frame to composite layers. They draw into their own buffer,
// dim it rather than wiping it, and composite the result.

/** Fade applied per second to a trail buffer. Tuned so a gesture stays legible
 *  for roughly a second at 30fps without smearing into mush. */
const TRAIL_FADE_PER_SEC = 2.6;

/** How far a held peak falls per second, as a fraction of full height. */
const PEAK_FALL_PER_SEC = 0.42;

/**
 * Seconds since the last frame, and whether state should be discarded.
 *
 * @param {object} st - Per-style scratch object.
 * @param {number} t - Virtual clock, seconds.
 * @returns {{dt: number, reset: boolean}}
 */
export function tick(st, t) {
  const prev = st._t;
  st._t = t;
  if (prev == null) return { dt: 0, reset: true };
  const dt = t - prev;
  // Only a BACKWARDS jump resets — a loop, a seek, an export starting over.
  //
  // A long gap must not. The editor renders on demand rather than continuously,
  // so while paused the gap between frames is routinely far more than a frame,
  // and treating that as a reset wiped the history every time: Scan showed a
  // single column and nothing else, which is exactly what was reported.
  //
  // Large gaps are CLAMPED instead, so a stall fades a trail by at most a
  // quarter second's worth rather than collapsing it in one step.
  if (dt < 0) return { dt: 0, reset: true };
  return { dt: Math.min(dt, 0.25), reset: false };
}

/** A buffer the size of the drawing area, reused between frames. */
function buffer(st, w, h) {
  if (!st.buf || st.buf.width !== w || st.buf.height !== h) {
    st.buf = Object.assign(document.createElement('canvas'), { width: w, height: h });
    st.bctx = st.buf.getContext('2d');
  }
  return st.bctx;
}

/** Peaks that rise instantly and fall at a fixed rate per second. */
function updatePeaks(st, values, dt, reset) {
  if (reset || !st.peaks || st.peaks.length !== values.length) {
    st.peaks = values.slice();
    return st.peaks;
  }
  for (let i = 0; i < values.length; i++) {
    st.peaks[i] = Math.max(values[i], st.peaks[i] - PEAK_FALL_PER_SEC * dt);
  }
  return st.peaks;
}

const sample = (io) => {
  const out = new Array(io.count);
  for (let i = 0; i < io.count; i++) out[i] = io.band(i, io.count);
  return out;
};

const peakStroke = (ctx, drawH, color = 'rgba(255,255,255,.7)') => {
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, drawH / 90);
};

// ── The styles ─────────────────────────────────────────────────────────────
//
// Each takes { ctx, wx, wy, totalW, drawH, color, count, band, t, state }.
// wx/wy is the anchor: the waveform is centred on wx and sits above wy, which
// is what every anchored style in main.js already assumes.

export const EXTRA_WAVE_STYLES = {
  /** Bars with a peak line above them. The reference, in its simplest form. */
  peakhold(io) {
    const { ctx, wx, wy, totalW, drawH, color, count } = io;
    const { dt, reset } = tick(io.state, io.t);
    const vals = sample(io);
    const peaks = updatePeaks(io.state, vals, dt, reset);
    const gap = Math.max(1, drawH / 44);
    const bw = (totalW - gap * (count - 1)) / count;
    const x0 = wx - totalW / 2;
    ctx.fillStyle = color;
    for (let i = 0; i < count; i++) {
      const h = vals[i] * drawH;
      ctx.fillRect(x0 + i * (bw + gap), wy - h, bw, h);
    }
    peakStroke(ctx, drawH, io.peakColor);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const x = x0 + i * (bw + gap) + bw / 2;
      const y = wy - peaks[i] * drawH;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.stroke();
  },

  /** Filled body, bright edge, held peak above. Closest to the reference. */
  areapeak(io) {
    const { ctx, wx, wy, totalW, drawH, color, count } = io;
    const { dt, reset } = tick(io.state, io.t);
    const vals = sample(io);
    const peaks = updatePeaks(io.state, vals, dt, reset);
    const x0 = wx - totalW / 2;
    const at = (i) => x0 + (i / (count - 1)) * totalW;

    const grd = ctx.createLinearGradient(0, wy - drawH, 0, wy);
    grd.addColorStop(0, color);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha *= 0.55;
    ctx.beginPath();
    ctx.moveTo(x0, wy);
    for (let i = 0; i < count; i++) ctx.lineTo(at(i), wy - vals[i] * drawH);
    ctx.lineTo(x0 + totalW, wy);
    ctx.closePath();
    ctx.fillStyle = grd;
    ctx.fill();
    ctx.globalAlpha /= 0.55;

    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1.5, drawH / 55);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const y = wy - vals[i] * drawH;
      i ? ctx.lineTo(at(i), y) : ctx.moveTo(at(i), y);
    }
    ctx.stroke();

    peakStroke(ctx, drawH, io.peakColor);
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const y = wy - peaks[i] * drawH;
      i ? ctx.lineTo(at(i), y) : ctx.moveTo(at(i), y);
    }
    ctx.stroke();
  },

  /** Bars dragging a short tail of their own recent values. */
  comet(io) {
    const { ctx, wx, wy, totalW, drawH, color, count } = io;
    const { reset } = tick(io.state, io.t);
    const st = io.state;
    if (reset || !st.hist || st.hist.length !== count) st.hist = Array.from({ length: count }, () => []);
    const vals = sample(io);
    const gap = Math.max(1, drawH / 44);
    const bw = (totalW - gap * (count - 1)) / count;
    const x0 = wx - totalW / 2;
    const TAIL = 8;
    for (let i = 0; i < count; i++) {
      const h = st.hist[i];
      h.unshift(vals[i]);
      if (h.length > TAIL) h.pop();
      for (let k = h.length - 1; k >= 0; k--) {
        const fade = 1 - k / TAIL;
        ctx.globalAlpha *= fade;
        ctx.fillStyle = color;
        const v = h[k] * drawH * fade;
        ctx.fillRect(x0 + i * (bw + gap), wy - v, bw, v);
        ctx.globalAlpha /= fade;
      }
    }
  },

  /** A line whose previous positions fade out behind it. */
  ghost(io) {
    const { ctx, wx, wy, totalW, drawH, color, count } = io;
    const { dt, reset } = tick(io.state, io.t);
    const w = Math.ceil(totalW) + 4;
    const h = Math.ceil(drawH) + 4;
    const b = buffer(io.state, w, h);
    if (reset) b.clearRect(0, 0, w, h);

    // Dim, don't clear. globalCompositeOperation 'destination-out' removes
    // alpha evenly, which fades to transparent rather than to black — drawing
    // a translucent black rectangle would leave a dark box over the artwork.
    b.globalCompositeOperation = 'destination-out';
    b.fillStyle = `rgba(0,0,0,${Math.min(1, TRAIL_FADE_PER_SEC * dt)})`;
    b.fillRect(0, 0, w, h);
    b.globalCompositeOperation = 'source-over';

    const vals = sample(io);
    b.strokeStyle = color;
    b.lineWidth = Math.max(1.5, drawH / 55);
    b.lineJoin = 'round';
    b.beginPath();
    for (let i = 0; i < count; i++) {
      const x = 2 + (i / (count - 1)) * (w - 4);
      const y = h - 2 - vals[i] * drawH;
      i ? b.lineTo(x, y) : b.moveTo(x, y);
    }
    b.stroke();
    ctx.drawImage(io.state.buf, wx - totalW / 2 - 2, wy - drawH - 2);
  },

  /** The same decay wrapped into a ring. Sits behind centred artwork. */
  halo(io) {
    const { ctx, wx, wy, totalW, drawH, color, count } = io;
    const { dt, reset } = tick(io.state, io.t);
    const size = Math.ceil(Math.max(totalW, drawH * 2)) + 4;
    const b = buffer(io.state, size, size);
    if (reset) b.clearRect(0, 0, size, size);

    b.globalCompositeOperation = 'destination-out';
    b.fillStyle = `rgba(0,0,0,${Math.min(1, TRAIL_FADE_PER_SEC * dt)})`;
    b.fillRect(0, 0, size, size);
    b.globalCompositeOperation = 'source-over';

    const vals = sample(io);
    const c = size / 2;
    const r0 = size * 0.22;
    b.strokeStyle = color;
    b.lineWidth = Math.max(1.5, drawH / 55);
    b.lineJoin = 'round';
    b.beginPath();
    for (let i = 0; i <= count; i++) {
      const k = i % count;
      const a = (k / count) * Math.PI * 2 - Math.PI / 2;
      const r = r0 + vals[k] * (size * 0.24);
      const x = c + Math.cos(a) * r;
      const y = c + Math.sin(a) * r;
      i ? b.lineTo(x, y) : b.moveTo(x, y);
    }
    b.closePath();
    b.stroke();
    // Centred on the anchor rather than sitting above it: a ring has no bottom
    // edge to stand on, and anchoring it like a bar chart pushes it off-centre.
    ctx.drawImage(io.state.buf, wx - size / 2, wy - size / 2);
  },

};

/** Styles that draw around their anchor rather than above it. */
export const CENTRED_EXTRA_STYLES = new Set(['halo']);

/** Per-style bar-count weight, matching main.js's getWaveCount(base) calls. */
export const EXTRA_STYLE_BASE = {
  peakhold: 64, areapeak: 120, comet: 40, ghost: 140, halo: 90,
};
