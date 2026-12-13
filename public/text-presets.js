// Text presets — the library behind the rail's Text panel.
//
// Why these exist: adding text today means finding Layers > Add, which nobody
// discovers. Canva and Polotno both solve it the same way — a panel of styled
// blocks you click to drop on the canvas — so this mirrors that.
//
// Where the styles came from: the 25 published templates contain 77 hand-styled
// text layers across 26 font families. Those treatments were art-directed by
// hand and are the product's taste; inventing a parallel set of "generic" styles
// would have been strictly worse. So the presets below are HARVESTED from real
// template layers, deduped to one entry per visually distinct treatment.
//
// Three deliberate omissions, each with a reason:
//
//   No colour. The harvested layers use 19 different colours, every one chosen
//   against that template's own background. TrackVis backgrounds are user photos
//   and video, so a baked-in colour is a coin flip — it would land unreadable as
//   often as not. Presets carry structure; colour stays at the layer default.
//
//   No position. Presets land centred (see centeredPlacement), not at the
//   coordinates they happened to occupy in their source template.
//
//   No defaulted fields. Nearly every harvested layer carried the same
//   glow/shake/motion/breathe/marquee/drift values (50/50/50/50/100/1) — those
//   are LAYER_DEFAULTS showing through, not styling. Only genuinely non-default
//   values appear below, so a preset is a patch over the defaults rather than a
//   full layer that silently pins unrelated settings.
//
// `size` needs no artboard conversion: layerFontSize multiplies by
// canvas.width / 1080 and all three ratios are 1080 wide, so these numbers are
// already resolution-independent.

/** Size bands. Ordered largest first, which is the order the panel renders. */
export const PRESET_BANDS = [
  { id: 'display', label: 'Display' },
  { id: 'title', label: 'Title' },
  { id: 'body', label: 'Body' },
];

/** Placeholder copy per band — replaced the moment the user types. */
const BAND_TEXT = {
  display: 'Your title',
  title: 'Subheading',
  body: 'Body text',
};

export const TEXT_PRESETS = [
  // ── Display ──────────────────────────────────────────────────────────────
  { id: 'anton-caps', band: 'display', label: 'Anton Caps', from: 'rebellion',
    style: { family: 'anton', size: 281, bold: true, textTransform: 'upper', introAnimStyle: 'fade-up' } },
  { id: 'neon-fade', band: 'display', label: 'Neon Fade', from: 'blitz',
    style: { family: 'rubik-80s-fade', size: 298, textTransform: 'upper', loopEffect: 'shake', shakeIntensity: 40 } },
  { id: 'cormorant-caps', band: 'display', label: 'Cormorant Caps', from: 'geometric',
    style: { family: 'cormorant', size: 298, textTransform: 'upper', loopEffect: 'shake', shakeIntensity: 40 } },
  { id: 'script-hero', band: 'display', label: 'Script Hero', from: 'summer-solstace',
    style: { family: 'leckerli', size: 311, rotation: -10, loopEffect: 'shake', introAnimStyle: 'scramble' } },
  { id: 'raleway-caps', band: 'display', label: 'Raleway Caps', from: 'stand-up',
    style: { family: 'raleway', size: 267, bold: true, textTransform: 'upper', wrapWidth: 0.94, introAnimStyle: 'fade-down' } },
  { id: 'mono-one', band: 'display', label: 'Mono One', from: 'fire',
    style: { family: 'rubik-mono-one', size: 216, textTransform: 'upper', wrapWidth: 0.92, loopEffect: 'shake', shakeIntensity: 85, introAnimStyle: 'rise' } },

  // ── Title ────────────────────────────────────────────────────────────────
  { id: 'pixel', band: 'title', label: 'Pixel', from: 'lofi',
    style: { family: 'pixel', size: 178, bold: true, introAnimStyle: 'slide-right' } },
  { id: 'glitch', band: 'title', label: 'Glitch', from: 'pop-punk',
    style: { family: 'rubik-glitch', size: 172, rotation: -8, wrapWidth: 0.83, introAnimStyle: 'scramble' } },
  { id: 'wet-paint', band: 'title', label: 'Wet Paint', from: 'graffiti',
    style: { family: 'rubik-wet-paint', size: 169, italic: true, rotation: -5, wrapWidth: 0.69 } },
  { id: 'modak', band: 'title', label: 'Modak', from: 'graffiti',
    style: { family: 'modak', size: 164, italic: true, rotation: -5, wrapWidth: 0.67 } },
  { id: 'bebas', band: 'title', label: 'Bebas', from: 'live-vegas-event',
    style: { family: 'bebas', size: 119, bold: true } },
  { id: 'marker', band: 'title', label: 'Marker', from: 'spray-paint',
    style: { family: 'marker', size: 104, rotation: 5 } },

  // ── Body ─────────────────────────────────────────────────────────────────
  { id: 'poppins', band: 'body', label: 'Poppins', from: 'album-release',
    style: { family: 'poppins', size: 86, introAnimStyle: 'zoom' } },
  { id: 'playfair-glow', band: 'body', label: 'Playfair Glow', from: 'space',
    style: { family: 'playfair', size: 85, italic: true, loopEffect: 'glow', glowIntensity: 200, introAnimStyle: 'split' } },
  { id: 'sans-bold', band: 'body', label: 'Sans Bold', from: 'spray-paint',
    style: { family: 'instrument-sans', size: 70, bold: true } },
  { id: 'serif', band: 'body', label: 'Serif', from: 'album-release',
    style: { family: 'instrument-serif', size: 69, introAnimStyle: 'zoom' } },
  { id: 'mono-shake', band: 'body', label: 'Mono Shake', from: 'mount-fuji',
    style: { family: 'space-mono', size: 65, loopEffect: 'shake', introAnimStyle: 'slide-right' } },
  { id: 'mono-ticker', band: 'body', label: 'Mono Ticker', from: 'retro-vinyl',
    style: { family: 'space-mono', size: 37, loopEffect: 'marquee' } },
];

/** Presets for one band, in declaration order. */
export function presetsInBand(bandId) {
  return TEXT_PRESETS.filter((p) => p.band === bandId);
}

export function presetById(id) {
  return TEXT_PRESETS.find((p) => p.id === id) || null;
}

/**
 * The style patch to apply over LAYER_DEFAULTS for a new layer.
 *
 * Returns a fresh object every call. The presets above are module-level
 * constants shared by every caller, so handing out a reference would let one
 * edited layer mutate the library for the whole session.
 */
export function presetStyle(preset) {
  if (!preset?.style) return null;
  return { ...preset.style };
}

/** Placeholder copy for a preset, by band. */
export function presetText(preset) {
  return BAND_TEXT[preset?.band] || BAND_TEXT.body;
}

/**
 * Where a newly added preset lands: horizontally centred, and vertically
 * centred on the artboard.
 *
 * Two things this has to get right, both of which are easy to get wrong:
 *
 *   `x` does not mean the same edge under every alignment — it is the box's
 *   left edge for 'left', its centre for 'center', its right edge for 'right'
 *   (getLayerTextRect in main.js). So x and align must be set together; x: 0.5
 *   alone would left-align the box starting at the middle of the canvas.
 *
 *   `y` is the TOP of the text block, not its centre, so true vertical centring
 *   subtracts half the measured block height. blockH is passed in rather than
 *   measured here because measuring needs a canvas — and keeping that out is
 *   what lets this module be tested without a browser.
 *
 * A missing or nonsensical blockH degrades to putting the top at the midline,
 * which is visibly low but on-canvas — never NaN, which would strand the layer.
 */
export function centeredPlacement({ canvasH, blockH } = {}) {
  let y = 0.5;
  if (canvasH > 0 && blockH > 0) {
    y = 0.5 - (blockH / canvasH) / 2;
    // A block taller than the artboard would otherwise start off-canvas.
    y = Math.max(0.02, Math.min(0.98, y));
  }
  return { x: 0.5, y, align: 'center' };
}
