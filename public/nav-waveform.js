// A waveform that dances to the track, painted INTO the top nav.
//
// This is decoration, not a control — a micro-detail that says "this app is
// about music" the moment a song is loaded. It therefore has to obey three
// rules, in order of importance:
//
//   1. Never compete with the header. It lives behind the brand and the nav
//      buttons, low-contrast, and fades out before it reaches them.
//   2. Never cost anything when idle. The rAF loop runs ONLY while audio is
//      playing; paused, it paints one static frame and stops.
//   3. Never appear without a reason. No track, no canvas — the header looks
//      exactly as it did before a song is loaded.
//
// It reads the live AnalyserNode while playing, so it responds to the actual
// signal rather than replaying stored peaks. When paused it falls back to the
// track's own peak data, so the shape still describes THIS song rather than
// sitting flat.

const app = () => window.__tvApp;

const WIDTH_FRACTION = 0.33;   // left third, as specified
const BAR_W = 2;
const BAR_GAP = 3;
const SMOOTHING = 0.55;        // how much of the previous frame each bar keeps

let canvas = null;
let ctx = null;
let raf = 0;
let levels = null;             // smoothed bar heights, 0..1
let freq = null;               // scratch buffer for analyser reads

function ensureCanvas() {
  const header = document.getElementById('appHeader');
  if (!header) return null;
  if (canvas && canvas.isConnected) return canvas;

  canvas = document.createElement('canvas');
  canvas.className = 'nav-waveform';
  canvas.setAttribute('aria-hidden', 'true');   // decorative: not announced
  // Behind the header's content. The header is position:sticky, which makes it
  // a containing block, so absolute positioning here stays inside the bar.
  header.prepend(canvas);
  ctx = canvas.getContext('2d');
  return canvas;
}

/** Match the backing store to the CSS box. Cheap, and it has to survive a
 *  window resize because the header is fluid. */
function size() {
  const header = document.getElementById('appHeader');
  if (!header || !canvas) return false;
  const r = header.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * WIDTH_FRACTION));
  const h = Math.max(1, Math.round(r.height));
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h };
}

/** Bar heights for this frame: live analyser while playing, stored peaks when
 *  parked. Both normalised to 0..1 so the draw path does not care which. */
function sample(count) {
  const a = app();
  const an = a?.analyser;
  if (a?.isPlaying && an) {
    if (!freq || freq.length !== an.frequencyBinCount) freq = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(freq);
    // Log-ish bucketing: linear bins put almost everything in the first few
    // bars, which reads as a spike and a flat line rather than as music.
    const out = new Array(count);
    for (let i = 0; i < count; i++) {
      const lo = Math.floor(Math.pow(i / count, 1.7) * freq.length);
      const hi = Math.max(lo + 1, Math.floor(Math.pow((i + 1) / count, 1.7) * freq.length));
      let sum = 0;
      for (let j = lo; j < hi; j++) sum += freq[j];
      out[i] = Math.min(1, (sum / (hi - lo)) / 200);
    }
    return out;
  }
  // Parked: describe the song statically from its own peaks.
  const peaks = a?.timelinePeaks;
  if (!peaks || !peaks.length) return null;
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = peaks[Math.floor((i / count) * peaks.length)] * 0.55;
  return out;
}

function draw() {
  const dims = size();
  if (!dims) return;
  const { w, h } = dims;
  ctx.clearRect(0, 0, w, h);

  const count = Math.max(1, Math.floor(w / BAR_GAP));
  const next = sample(count);
  if (!next) return;

  if (!levels || levels.length !== count) levels = next.slice();
  const cy = h / 2;
  const maxH = (h - 10) / 2;

  for (let i = 0; i < count; i++) {
    // Ease toward the target so bars glide instead of strobing at 60fps.
    levels[i] = levels[i] * SMOOTHING + next[i] * (1 - SMOOTHING);
    const bh = Math.max(1, levels[i] * maxH);
    const x = i * BAR_GAP;
    // Fade out toward the right so it dissolves under the nav rather than
    // stopping at a hard edge. Squared, so most of the fade happens late.
    const t = i / count;
    ctx.globalAlpha = 0.30 * (1 - t * t);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(x, cy - bh, BAR_W, bh * 2, BAR_W / 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function loop() {
  draw();
  raf = app()?.isPlaying ? requestAnimationFrame(loop) : 0;
}

/**
 * Call on any state change that could start/stop audio or load a track.
 * Idempotent: safe to call every time the transport syncs.
 */
export function syncNavWaveform() {
  const a = app();
  const hasTrack = !!a?.audioBuf;
  const header = document.getElementById('appHeader');
  if (!header) return;

  if (!hasTrack) {
    // No song: remove it entirely rather than leaving an empty canvas, so the
    // header is byte-identical to how it looked before audio existed.
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    canvas?.remove();
    canvas = null; ctx = null; levels = null;
    return;
  }

  if (!ensureCanvas()) return;

  if (a.isPlaying) {
    if (!raf) raf = requestAnimationFrame(loop);   // start; loop self-sustains
  } else {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    draw();                                        // one static frame, then idle
  }
}

export function initNavWaveform() {
  window.addEventListener('resize', () => { if (canvas) draw(); });
  syncNavWaveform();
}
