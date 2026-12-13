// How many bars fit in a waveform of a given size?
//
// The old rule divided by both width and height:
//
//   scale = (drawH / 80) * (totalW / (WAVE_REF * 0.55));
//   count = base / scale;
//
// so a waveform got SPARSER as it grew. A 64-base style went from 31 bars at
// the default size to 20 at full width, and to 23 at full width with a taller
// height — a handful of thin marks stretched across the frame. Reported as
// "making it wide almost makes it disappear", which is what the arithmetic says.
//
// The obvious repair — constant density, count rising with width — was tried
// and rejected: published templates run from waveSize 0.30 to 1.00 fairly
// evenly, and it would have restyled about 21 of 25 of them. Correct in the
// abstract, wrong for a library that already exists.
//
// So the growth terms are CLAMPED at the default instead. At or below the
// default size nothing changes at all; past it, the count stops falling rather
// than continuing down. Templates at 0.30-0.65 are untouched; the eight above
// get denser, which is the fix they needed.
//
// If a density control is ever added, `density` is the multiplier for it.

const WAVE_REF = 1080;
const DEFAULT_W = 0.65 * WAVE_REF;   // waveSize 0.65
const DEFAULT_H = 140;               // waveHeight 140

/**
 * Bar count for a style at a given size.
 *
 * @param {number} base - Per-style density weight (bars=64, line=200, …).
 * @param {number} totalW - Waveform width in pixels.
 * @param {number} [drawH=DEFAULT_H] - Drawn height in pixels.
 * @param {number} [density=1] - User multiplier.
 * @returns {number} At least 6 — below that nothing reads as a waveform.
 */
/**
 * The styles that carve their element width out of the total by subtracting
 * gaps — the only ones whose geometry can go negative.
 *
 * `dots` (radius) and `pills` (slot = totalW / count) are deliberately absent:
 * their sizes are always positive by construction, so there is nothing to
 * check and listing them would imply a risk they do not have.
 *
 * This table is the SINGLE definition of each style's density and spacing. It
 * lives here rather than inline in the draw functions so that something other
 * than a browser can evaluate it — specifically scripts/audit-templates.mjs,
 * which now checks every published template's waveform geometry. A formula
 * that only exists inside drawBlocks cannot be checked in bulk, and "check it
 * in bulk" is the entire reason the in-the-clouds crash went unnoticed through
 * 25 templates.
 *
 * `tall` mirrors effectiveWaveHeight in main.js: some styles are allowed a
 * taller share of the artboard.
 */
export const GAPPED_STYLES = {
  bars:     { base: 64, gapMin: 2, gapDiv: 40, minBar: 2, tall: false },
  blocks:   { base: 48, gapMin: 3, gapDiv: 35, minBar: 2, tall: false },
  mirror:   { base: 64, gapMin: 2, gapDiv: 40, minBar: 2, tall: true },
  steps:    { base: 44, gapMin: 2, gapDiv: 40, minBar: 1, tall: false },
  spectrum: { base: 80, gapMin: 1, gapDiv: 80, minBar: 2, tall: false },
};

/** Gap in pixels between elements, for a style at a drawn height. */
export function waveGap(style, drawH) {
  const s = GAPPED_STYLES[style];
  if (!s) return 0;
  return Math.max(s.gapMin, (drawH > 0 ? drawH : 0) / s.gapDiv);
}

/** Per-style density weight, the `base` passed to waveCount. */
export function waveBase(style) {
  return GAPPED_STYLES[style]?.base ?? 0;
}

/**
 * The fitted element count for a style — density, then reality.
 *
 * Exists so a draw function needs one call and one import rather than
 * assembling base, minBar and two helpers at each of five call sites. Verified
 * against the published library before wiring: it changes the count only for
 * the two `blocks` templates that were already producing unusable geometry
 * (in-the-clouds at -2.48px, blitz at 0.83px). bars, mirror, steps and
 * spectrum are unchanged on every template.
 */
export function barCountFor(style, totalW, drawH, density = 1) {
  const s = GAPPED_STYLES[style];
  if (!s) return 6;
  return fitCount(waveCount(s.base, totalW, drawH, density), totalW, waveGap(style, drawH), s.minBar);
}

/** Drawn width of the waveform. Mirrors waveWidthPx in main.js. */
export function waveWidth(waveSize, canvasW) {
  if (!(waveSize > 0) || !(canvasW > 0)) return 0;
  return Math.min(waveSize * WAVE_REF, canvasW);
}

/** Drawn height. Mirrors effectiveWaveHeight in main.js. */
export function drawnWaveHeight(waveHeight, canvasH, tall = false) {
  if (!(canvasH > 0)) return 0;
  return Math.min(waveHeight > 0 ? waveHeight : 0, canvasH * (tall ? 0.34 : 0.24));
}

/**
 * Resolve a template's stored wave settings into the geometry that will
 * actually be drawn.
 *
 * Returns null for styles with no subtractive gap — those cannot be invalid.
 * Otherwise `{ barWidth }` is the number that matters: at or below zero the
 * renderer throws (roundRect) or draws nothing, and below `minBar` it draws
 * something technically valid and visually absent.
 */
export function barGeometry({ style, waveSize, waveHeight, canvasW = WAVE_REF, canvasH, density = 1 }) {
  const s = GAPPED_STYLES[style];
  if (!s) return null;
  const totalW = waveWidth(waveSize, canvasW);
  const drawH = drawnWaveHeight(waveHeight, canvasH, s.tall);
  if (!(totalW > 0) || !(drawH > 0)) return null;
  const gap = waveGap(style, drawH);
  // Both counts are reported. `requested` is the density the style asks for at
  // this size; `count` is what the width can actually hold. When they differ,
  // the template's intended look is being silently overridden — which is the
  // only signal worth auditing now that fitCount makes the drawn geometry
  // valid by construction. Checking the drawn width alone would be
  // tautological: it can no longer be negative.
  const requested = waveCount(s.base, totalW, drawH, density);
  const count = fitCount(requested, totalW, gap, s.minBar);
  const barWidth = (totalW - gap * (count - 1)) / count;
  const requestedWidth = (totalW - gap * (requested - 1)) / requested;
  return { style, totalW, drawH, gap, count, requested, barWidth, requestedWidth, minBar: s.minBar };
}

/**
 * Cap a bar count to what the width can actually hold.
 *
 * waveCount answers "how dense should this look", which is a question about
 * style. It cannot answer "does this fit", because fitting depends on the
 * per-style gap — and the gap is derived from the REAL drawn height while
 * waveCount deliberately clamps the height term at the default. At
 * waveHeight 320 those two disagree badly: the count came back as if the
 * waveform were 140px tall, the gaps were sized for 320px, and the gaps alone
 * consumed more than the whole width. Bar width went negative, the corner
 * radius went negative with it, and roundRect threw — which aborted the entire
 * frame, so the scene's TEXT vanished too. That is the bug this exists to make
 * impossible, for every style, rather than patching one draw function.
 *
 * Solving n * minBar + gap * (n - 1) <= totalW for n.
 *
 * @param {number} count - Desired count, from waveCount.
 * @param {number} totalW - Waveform width in pixels.
 * @param {number} gap - Gap between elements in pixels.
 * @param {number} [minBar=2] - Thinnest element worth drawing. Below ~2px a
 *   bar reads as nothing, so fitting more is not worth the density.
 * @returns {number} At least 1, never NaN.
 */
export function fitCount(count, totalW, gap, minBar = 2) {
  if (!(count > 0)) return 1;
  if (!(totalW > 0)) return 1;
  const g = gap > 0 ? gap : 0;
  const fits = Math.floor((totalW + g) / (minBar + g));
  return Math.max(1, Math.min(Math.round(count), fits));
}

export function waveCount(base, totalW, drawH = DEFAULT_H, density = 1) {
  if (!(base > 0) || !(totalW > 0)) return 6;
  // Clamped: growing past the default must not keep thinning the waveform.
  const w = Math.min(totalW, DEFAULT_W);
  const h = Math.min(drawH > 0 ? drawH : DEFAULT_H, DEFAULT_H);
  const scale = (h / 80) * (w / (WAVE_REF * 0.55));
  // Capped at one sample per pixel. The old rule had no ceiling, so a very
  // narrow waveform asked for more bars than it had pixels — 21,723 at 1px.
  // One per 2px was tried and was too tight: `line` legitimately puts 210
  // points in 324px, and for a polyline more points is smoother, not thinner.
  const room = Math.max(6, Math.floor(totalW));
  return Math.max(6, Math.min(Math.round((base * density) / scale), room));
}
