// The Waveform pane in the rail — same job as the Text library, for the
// wave layer: the rail is where you FIND and PICK a look, not just where you
// tune one you already have. Before this, a style was a name in a plain
// <select>; nineteen of them, none previewed.
//
// Every thumbnail draws the REAL style function, not an illustration of it —
// wave-styles.js and wave-extra.js were split out of main.js for exactly
// this, so a picker could draw the same shapes the live scene draws without
// touching the live canvas, the live audio graph, or any main.js global.
//
// Only the HOVERED card animates. Nineteen simultaneously animating canvases
// was priced out and rejected — same cost profile that tabled the mobile
// editor over render perf. One live preview at a time, matching
// nav-waveform.js's own rule for the same reason: never cost anything when
// nothing is asking for it.

import { WAVE_STYLES, TALL_STYLES } from './wave-styles.js';
import { EXTRA_WAVE_STYLES, EXTRA_STYLE_BASE, CENTRED_EXTRA_STYLES } from './wave-extra.js';
import { waveCount } from './wave-density.js';

const tv = () => window.__tvApp;

const STYLE_LABELS = {
  bars: 'Bars', blocks: 'Blocks', line: 'Line', fill: 'Fill', mirror: 'Mirror',
  ridge: 'Ridge', dots: 'Dots', pills: 'Pills', blob: 'Blob', spectrum: 'Spectrum',
  spark: 'Spark', orb: 'Orb', steps: 'Steps', comb: 'Comb',
  peakhold: 'Peak hold', areapeak: 'Area + peak', comet: 'Comet',
  ghost: 'Ghost trail', halo: 'Halo',
};

// Fixed list order, matching the <select> this replaces (index.html), so a
// style keeps the same rank whichever picker someone learned first.
const STYLE_ORDER = Object.keys(STYLE_LABELS);

const THUMB_W = 260;
const THUMB_H = 72;
// Fixed neutral swatch, not the live waveColor — a card should read as the
// same icon regardless of the scene's own palette; only its shape needs to
// match what clicking it produces.
const THUMB_COLOR = '#16181d';

/**
 * Synthetic sample sources, shared by every card and every frame.
 *
 * Deliberately NOT main.js's getFreqBand/getSample no-audio fallback: those
 * are tuned to read as "idle, nothing playing" (small, quiet motion), which
 * is the right restraint for an editor with no track loaded but the wrong
 * thing to show off a STYLE's shape in a 72px-tall card. These are louder
 * and busier on purpose — legible at a glance is the job here.
 */
function syntheticBand(t, idx) {
  const v = 0.35 + 0.3 * Math.sin(t * 1.6 + idx * 0.7) + 0.15 * Math.sin(t * 0.5 + idx * 1.3);
  return Math.max(0, Math.min(1, v));
}
function syntheticSample(t, idx) {
  const v = Math.sin(t * 1.3 + idx * 0.12) * 0.5 + Math.sin(t * 0.4 + idx * 0.3) * 0.2;
  return Math.max(-1, Math.min(1, v));
}

/**
 * waveCount() (wave-density.js) is tuned against production canvas sizes,
 * clamped at a 1080×140 reference — the exact numbers a template gets at
 * default waveSize/waveHeight. Asked for a 260×72 thumbnail directly, it
 * scales as if that were a real (tiny) waveform and returns bar counts
 * sized to the CANVAS's own pixel width rather than to what reads at that
 * width: 223 bars in 223px, sub-pixel and antialiased down to a blob (Dots)
 * or near-invisible (Peak hold, Comet).
 *
 * Rather than patch waveCount for a scale it was never meant to run at, each
 * card draws at this reference size instead — WORK_W/WORK_H mirror
 * wave-density.js's own DEFAULT_W (0.65 × WAVE_REF) and DEFAULT_H (140), so
 * waveCount lands on exactly the density it was tuned for — then the result
 * is scaled down onto the visible canvas. This is the whole fix: every
 * style's real geometry (bar width, gap, dot radius, corner radius) comes
 * out the same as a template at default size, not a smaller reimplementation
 * of it.
 */
const WORK_W = 702;   // 0.65 * 1080 — wave-density.js's DEFAULT_W
const WORK_DRAW_H = 140; // wave-density.js's DEFAULT_H
// Two content-box heights, not one: a fixed 300px box for every style left
// the fourteen one-directional styles (which only ever use the bottom ~140px
// of it) scaled down to fit a mostly-empty box, shrunk far more than they
// needed to be — "hard to see some of the details" was this, not the anchor
// or density fix. Flat styles get a box sized to what they actually use;
// only the five that grow both directions from wy need the taller one.
const WORK_H_FLAT = 190;  // WORK_DRAW_H (140) + margin, ~= thumbnail aspect
const WORK_H_TALL = 300;  // room for the full ±WORK_DRAW_H span
const WORK_H_MAX = WORK_H_TALL;
const workCanvas = document.createElement('canvas');
workCanvas.width = WORK_W;
workCanvas.height = WORK_H_MAX;
const workCtx = workCanvas.getContext('2d');

/** One frame, drawn at production reference scale into the shared offscreen
 *  canvas, then scaled down onto the visible card. Shared by the static
 *  build pass and the hover rAF loop — a card never has two draw paths. */
function paintFrame(canvasEl, styleId, t, state) {
  workCtx.setTransform(1, 0, 0, 1, 0, 0);
  workCtx.clearRect(0, 0, WORK_W, WORK_H_MAX);
  // wave-extra.js's trailing styles do ctx.globalAlpha *= fade / ctx.globalAlpha
  // /= fade per tap — a round-trip that only holds exactly if alpha starts at
  // 1 each frame (drawWaveform() in main.js guarantees this by setting it
  // itself before every call).
  workCtx.globalAlpha = 1;

  // Mirrors main.js's own anchor rule (effectiveWaveHeight/getWaveRenderSize):
  // mirror/ridge/orb/comb and the one centred extra style (halo) grow both
  // directions from wy, everything else grows up from wy as its bottom edge.
  const tall = TALL_STYLES.has(styleId) || CENTRED_EXTRA_STYLES.has(styleId);
  const contentH = tall ? WORK_H_TALL : WORK_H_FLAT;
  const wx = WORK_W / 2;
  const wy = tall ? contentH / 2 : contentH - 20;
  const totalW = WORK_W * 0.86;
  const drawH = WORK_DRAW_H;
  const band = (idx, total) => syntheticBand(t, idx);
  const sample = (idx, total) => syntheticSample(t, idx);

  // Colour stays the fixed neutral swatch — not the live waveColor. A card
  // in someone's yellow-on-black brand and someone else's pink-on-white
  // brand should still look like the same set of icons; only the SHAPE
  // (anchor, proportions) needs to match what clicking it produces.
  const color = THUMB_COLOR;

  workCtx.save();
  const stateless = WAVE_STYLES[styleId];
  if (stateless) {
    stateless(workCtx, { wx, wy, totalW, drawH, color, alpha: 1, band, sample });
  } else {
    const extra = EXTRA_WAVE_STYLES[styleId];
    // peakColor: the reference's white peak line is correct against
    // production's usual dark scene background, but invisible against this
    // panel's light card chrome — an optional override (default unchanged)
    // rather than a second copy of peakhold/areapeak.
    if (extra) extra({
      ctx: workCtx, wx, wy, totalW, drawH, color, peakColor: THUMB_COLOR,
      count: waveCount(EXTRA_STYLE_BASE[styleId], totalW, drawH),
      band, t, state,
    });
  }
  workCtx.restore();

  const ctx = canvasEl._ctx;
  const dpr = canvasEl._dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, THUMB_W, THUMB_H);
  // object-fit: contain, not a stretch — a non-uniform scale would warp
  // circles (Dots, Orb) into ellipses. Cropped to contentH (not the shared
  // canvas's full WORK_H_MAX), so a flat style's near-aspect-matched box
  // fills the card instead of scaling down to fit room it never draws into.
  const scale = Math.min(THUMB_W / WORK_W, THUMB_H / contentH);
  const destW = WORK_W * scale;
  const destH = contentH * scale;
  ctx.drawImage(workCanvas, 0, 0, WORK_W, contentH,
    (THUMB_W - destW) / 2, (THUMB_H - destH) / 2, destW, destH);
}

/**
 * The five trailing/memory styles (wave-extra.js) draw FROM their own state,
 * which starts empty — a single frame at t=0 shows a trail that has not
 * trailed yet. Warming up a few synthetic ticks before the card's resting
 * frame is what makes those five look like themselves at rest, same as the
 * live scene does after a few seconds of playback. The fourteen stateless
 * styles ignore `state` entirely, so running them through the same warm-up
 * is harmless — one code path for all nineteen cards, not two.
 */
function paintResting(canvasEl, styleId) {
  const state = {};
  // 3 simulated seconds, not the ~0.75s first tried: wave-extra.js's own
  // decay constant (TRAIL_FADE_PER_SEC = 2.6) needs roughly that long to
  // reach a steady, LEGIBLE trail — 0.75s left Peak hold and Comet reading
  // as nearly blank cards, correct in the math but useless as a preview.
  const steps = 60;
  for (let i = 0; i <= steps; i++) paintFrame(canvasEl, styleId, i * 0.05, state);
}

function cardElement(styleId) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'wave-style-card';
  card.dataset.waveStyle = styleId;
  card.title = `Use ${STYLE_LABELS[styleId]}`;

  const canvasEl = document.createElement('canvas');
  const dpr = window.devicePixelRatio || 1;
  canvasEl.width = THUMB_W * dpr;
  canvasEl.height = THUMB_H * dpr;
  canvasEl.style.width = `${THUMB_W}px`;
  canvasEl.style.height = `${THUMB_H}px`;
  canvasEl._ctx = canvasEl.getContext('2d');
  canvasEl._dpr = dpr;

  const label = document.createElement('span');
  label.className = 'wave-style-label';
  label.textContent = STYLE_LABELS[styleId];

  card.append(canvasEl, label);
  paintResting(canvasEl, styleId);

  // Hover animation: one rAF loop, alive only while THIS card is hovered.
  // Started/stopped on the card, not tracked globally — at most one is ever
  // running, since a pointer can only hover one element, but the loop still
  // needs to know to stop itself when the pointer leaves.
  let raf = 0;
  let animState = {};
  const tick = (startedAt) => {
    const t = (performance.now() - startedAt) / 1000;
    paintFrame(canvasEl, styleId, t, animState);
    raf = requestAnimationFrame(() => tick(startedAt));
  };
  card.addEventListener('mouseenter', () => {
    animState = {};
    const startedAt = performance.now();
    raf = requestAnimationFrame(() => tick(startedAt));
  });
  card.addEventListener('mouseleave', () => {
    cancelAnimationFrame(raf);
    raf = 0;
    paintResting(canvasEl, styleId);
  });

  return card;
}

function render(host) {
  const grid = document.createElement('div');
  grid.className = 'wave-style-grid';
  for (const styleId of STYLE_ORDER) grid.appendChild(cardElement(styleId));
  host.replaceChildren(grid);
  syncActiveCard();
}

/**
 * Marks the card matching the wave's current style — there's exactly one
 * wave (see the singleton note above `tv`), so exactly one card is ever
 * "selected," same idea as a font-size chip being highlighted in a settings
 * panel. Called on build and after every pick; also exposed on window so
 * main.js's syncWaveUI() — the one place that already re-syncs every other
 * wave control after a template load, New Scene, or the native style
 * <select> — can keep this in step too, without main.js importing this
 * module directly (matches its existing window.__tvDesktopEditor bridges).
 */
function syncActiveCard() {
  const host = document.getElementById('waveformLibraryBody');
  if (!host) return;
  const current = tv()?.waveStyle;
  host.querySelectorAll('.wave-style-card').forEach((card) => {
    card.classList.toggle('selected', card.dataset.waveStyle === current);
  });
}
window.__tvSyncWaveformPanel = syncActiveCard;

/** Build once, on first open — nineteen canvases is worth not rebuilding. */
export function openWaveformLibrary() {
  const host = document.getElementById('waveformLibraryBody');
  if (!host) return;
  if (host.dataset.built === '1') { syncActiveCard(); return; }
  render(host);
  host.dataset.built = '1';
}

export function initWaveformLibrary() {
  const host = document.getElementById('waveformLibraryBody');
  if (!host) return;
  // Idempotent for the same reason text-library-panel.js's init is: this
  // host is rebuilt-in-place (replaceChildren), never recreated, and
  // afterDrawerMove() re-runs every panel's init on every drawer open AND
  // close — an unguarded listener here would stack once per drawer move.
  if (host.dataset.tvBound === '1') return;
  host.dataset.tvBound = '1';
  host.addEventListener('click', (e) => {
    const card = e.target.closest('[data-wave-style]');
    if (!card) return;
    const styleId = card.dataset.waveStyle;
    tv()?.applyWaveStyle?.(styleId);
    syncActiveCard();
    window.tvCapture?.('wave_style_picked', { styleId });
  });
}
