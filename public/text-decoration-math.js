// Text stroke and background-box geometry.
//
// Both are independent per-layer properties, not loop effects: they compose
// with whatever animation the layer already has. (A `'outline'` loop-effect
// value existed years ago and was disabled; normalizeLoopEffect still maps it
// to 'off'. This is the proper version of it.)
//
// Pure: no DOM, no canvas. The caller measures the text and does the painting;
// everything here is arithmetic, which is the half that has been worth testing.

/** Stroke width at 100, as a fraction of font size. */
const STROKE_MAX_FRACTION = 0.16;
/** Background padding at spread 100, as a fraction of font size. */
const BG_PAD_X_MAX_FRACTION = 0.5;
const BG_PAD_Y_MAX_FRACTION = 0.35;

const clamp01to100 = n => Math.max(0, Math.min(100, Number(n) || 0));
const isHex = c => typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim());

/** Layer defaults. Width/spread 0 means the effect is off. */
export const STROKE_DEFAULTS = Object.freeze({ width: 0, color: '#000000' });
export const TEXT_BG_DEFAULTS = Object.freeze({
  enabled: false, color: '#000000', roundness: 0, spread: 40, opacity: 100,
});

export function normalizeStroke(v) {
  if (!v || typeof v !== 'object') return { ...STROKE_DEFAULTS };
  return {
    width: clamp01to100(v.width),
    color: isHex(v.color) ? v.color : STROKE_DEFAULTS.color,
  };
}

export function normalizeTextBg(v) {
  if (!v || typeof v !== 'object') return { ...TEXT_BG_DEFAULTS };
  return {
    enabled: !!v.enabled,
    color: isHex(v.color) ? v.color : TEXT_BG_DEFAULTS.color,
    roundness: clamp01to100(v.roundness ?? TEXT_BG_DEFAULTS.roundness),
    spread: clamp01to100(v.spread ?? TEXT_BG_DEFAULTS.spread),
    opacity: clamp01to100(v.opacity ?? TEXT_BG_DEFAULTS.opacity),
  };
}

/**
 * Stroke radius in px.
 *
 * Scaled by font size rather than being an absolute px value, so a stroke that
 * looks right on a 120px headline still looks right when the size slider moves
 * — and so the same layer survives an aspect-ratio switch, where font sizes are
 * the one thing that does not rescale.
 */
export function strokeWidthPx(width, fontSize) {
  return (clamp01to100(width) / 100) * STROKE_MAX_FRACTION * (Number(fontSize) || 0);
}

/**
 * Offsets to stamp a filled copy of the glyphs at, to build a stroke.
 *
 * NOT `ctx.strokeText`. strokeText traces one outline path per glyph, and at
 * large widths on a tight counter (o, e, a) the offset curves from opposite
 * inner edges self-intersect — the canvas fill rule then renders that as a
 * visible gap, the "hole in the O". Repeated filled stamps have no stroke
 * geometry to self-intersect, so they cannot produce it. Validated in
 * public/test-scrapbook.html before this shipped.
 *
 * Several CONCENTRIC rings, not one ring with more samples. A single ring at
 * the full radius is a continuous sweep only in the limit; at any finite
 * sample count it dilates smoothly-curved edges properly but can leave a notch
 * where a sharp convex corner (the terminal of an "e") falls between two
 * angular samples. Confirmed visually at 40px. Inner rings fill the dilation
 * at every radius, which is what actually removes the notch.
 *
 * Sample count scales with radius: a 2px stroke does not need 90 stamps, and
 * this runs per line per frame.
 */
export function strokeStampOffsets(radiusPx, { rings = 4 } = {}) {
  const r = Number(radiusPx) || 0;
  if (r <= 0) return [];
  const baseSteps = Math.max(16, Math.round(r * 2.2));
  const out = [];
  for (let ring = 1; ring <= rings; ring++) {
    const rr = r * (ring / rings);
    const steps = Math.max(8, Math.round(baseSteps * (ring / rings)));
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      out.push({ x: Math.cos(angle) * rr, y: Math.sin(angle) * rr });
    }
  }
  return out;
}

/** Background padding in px, from the spread control. */
export function bgPadding(spread, fontSize) {
  const s = clamp01to100(spread) / 100;
  const size = Number(fontSize) || 0;
  return { x: s * BG_PAD_X_MAX_FRACTION * size, y: s * BG_PAD_Y_MAX_FRACTION * size };
}

/**
 * Corner radius in px, as a fraction of the box's own height.
 *
 * Half the height is a full pill, so 100 lands exactly there rather than at
 * some arbitrary px cap that would look different on every font size.
 */
export function bgCornerRadius(roundness, rectH) {
  return (clamp01to100(roundness) / 100) * (Math.max(0, Number(rectH) || 0) / 2);
}

/**
 * One background rect per line, in the renderer's own local space.
 *
 * Per line, not one box around the block — that is what the reference does,
 * and it is the only version that looks right on ragged multi-line text, where
 * a single box leaves big empty wedges beside the short lines.
 *
 * The renderer draws with textAlign set and the anchor at x = 0, so a line's
 * left edge is 0 / -w/2 / -w for left / center / right. Line i's text is drawn
 * at y = i * lineH with textBaseline 'top'.
 *
 * `ascentTop`/`descentTop` are the glyph ink's extents measured RELATIVE TO
 * THAT SAME 'top' baseline — how far the ink reaches above the i*lineH draw
 * origin (ascentTop) and below it (descentTop). Canvas text metrics are
 * baseline-relative, so these MUST be measured with textBaseline='top' to
 * match where the glyphs actually land. The previous version took
 * alphabetic-baseline ascent/descent and positioned the box at
 * `y = i*lineH - padY` with height `ascent+descent`, which assumed the ink
 * started at the draw origin and ran downward — wrong for 'top' baseline,
 * where the ink starts slightly ABOVE the origin. The result was a box tight
 * at the top and floated well below the text, reserving descender depth the
 * caps never used (reported: "barely beyond the top but lots of margin on the
 * bottom... should grow outwardly equally"). Positioning from the ink's own
 * top-relative extents makes padY land equally on every side.
 *
 * Empty lines get no rect: a blank line in the middle of a caption should be a
 * gap, not a floating bar.
 */
export function textBgRects({ lineWidths, lineH, ascentTop, descentTop, align = 'left', padX = 0, padY = 0 }) {
  const widths = Array.isArray(lineWidths) ? lineWidths : [];
  const a = Number(ascentTop) || 0;
  const d = Number(descentTop) || 0;
  return widths.reduce((out, w, i) => {
    if (!(w > 0)) return out;
    const left = align === 'center' ? -w / 2 : align === 'right' ? -w : 0;
    out.push({
      x: left - padX,
      y: i * lineH - a - padY,
      w: w + padX * 2,
      h: a + d + padY * 2,
    });
    return out;
  }, []);
}

/** `#rrggbb` + 0-100 opacity as an rgba() string. */
export function hexToRgba(hex, opacity) {
  const h = isHex(hex) ? hex.trim() : '#000000';
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${clamp01to100(opacity) / 100})`;
}
