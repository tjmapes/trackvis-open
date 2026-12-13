// Shape-mask geometry.
//
// A mask is one string: an SVG path `d` authored in a 0-100 viewBox. That is
// the whole data model. `new Path2D(d)` is native and `Path2D.addPath(path,
// matrix)` takes a DOMMatrix, so painting one is a transform, not a parser —
// and this module is the arithmetic that produces the transform.
//
// Pure: no DOM, no canvas, no Path2D. Everything here is numbers, which is the
// half worth testing.

/** The coordinate space every mask file is authored in. */
export const MASK_VIEWBOX = 100;

/** How a mask fills its frame. */
export const MASK_FITS = Object.freeze(['stretch', 'contain']);
/**
 * `stretch`: the mask fills its frame, so dragging any handle reshapes the
 * shape. That is what Canva does, and it is what makes the handles mean
 * something — the box you grab and the shape you see are the same box.
 *
 * The complaint that sent us to `contain` was NOT about dragging. It was that
 * a shape applied to a full-bleed 9:16 layer is born distorted, inheriting a
 * frame nobody chose for it. That is fixed where it happens (see
 * squareFrameWithin and its use in mask-panel), not by making the mask refuse
 * to fill its frame — which only moved the distortion into the handles.
 */
export const DEFAULT_MASK_FIT = 'stretch';

export function normalizeMaskFit(fit) {
  return MASK_FITS.includes(fit) ? fit : DEFAULT_MASK_FIT;
}

/**
 * Is this a mask path we are willing to hand to Path2D?
 *
 * Masks ship as files in `public/masks/`, and only the `d` attribute is ever
 * read — the SVG itself is never injected anywhere. This is the second half of
 * that: a `d` is only ever path commands and numbers, so anything else means
 * the file was not what we thought and is refused rather than passed on.
 */
export function isValidMaskPath(d) {
  return typeof d === 'string' && d.trim().length > 0 && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\-\s]+$/.test(d);
}

/**
 * The transform that maps a 0-100 mask into a frame rect.
 *
 * Returns the six numbers of an affine matrix (a, b, c, d, e, f) in the order
 * DOMMatrix and ctx.transform both take, so the caller never does arithmetic.
 *
 *   stretch — the mask distorts to the frame. What a rectangular crop wants:
 *             the shape's edges land exactly on the frame's edges.
 *   contain — the mask keeps its own 1:1 proportions and is centred in the
 *             frame. What a circle wants, since a "stretched circle" is an
 *             ellipse and usually not what was picked.
 */
export function maskTransform(rect, fit = DEFAULT_MASK_FIT) {
  const w = Math.max(0, Number(rect?.w) || 0);
  const h = Math.max(0, Number(rect?.h) || 0);
  const x = Number(rect?.x) || 0;
  const y = Number(rect?.y) || 0;
  const sx = w / MASK_VIEWBOX;
  const sy = h / MASK_VIEWBOX;
  if (normalizeMaskFit(fit) === 'contain') {
    const s = Math.min(sx, sy);
    // Centred, so the leftover space is split rather than all falling on one
    // side — an off-centre circle in a wide frame reads as a bug.
    return { a: s, b: 0, c: 0, d: s, e: x + (w - s * MASK_VIEWBOX) / 2, f: y + (h - s * MASK_VIEWBOX) / 2 };
  }
  return { a: sx, b: 0, c: 0, d: sy, e: x, f: y };
}

/**
 * The box a mask actually covers once placed — the frame for stretch, a
 * centred square for contain.
 *
 * The caller needs this for anything that has to line up with the visible
 * shape rather than the frame: an exposure overlay, a texture pass, a stroke.
 */
export function maskedRect(rect, fit = DEFAULT_MASK_FIT) {
  const m = maskTransform(rect, fit);
  return { x: m.e, y: m.f, w: m.a * MASK_VIEWBOX, h: m.d * MASK_VIEWBOX };
}

/**
 * The largest centred SQUARE inside a frame, in the frame's own 0-1 units.
 *
 * Masks are authored in a square viewBox, so a square frame is the only one
 * that shows a shape undistorted. Applying a circle to a full-bleed 9:16 layer
 * otherwise produced an extreme ellipse the moment it was picked — a shape
 * nobody chose, born stretched. This gives the shape honest proportions to
 * start from; stretching it afterwards is then a deliberate drag, exactly as
 * in Canva.
 *
 * Units are the subtlety: `frame` is fractions of the artboard, and a square
 * in PIXELS is not a square in fractions unless the artboard's aspect is
 * folded back in. Hence artW/artH rather than a pure 0-1 calculation.
 */
export function squareFrameWithin(frame, artW, artH) {
  const aw = Math.max(0, Number(artW) || 0);
  const ah = Math.max(0, Number(artH) || 0);
  const fw = Math.max(0, Number(frame?.w) || 0);
  const fh = Math.max(0, Number(frame?.h) || 0);
  if (!aw || !ah || !fw || !fh) return frame ? { ...frame } : { x: 0, y: 0, w: 1, h: 1 };
  const side = Math.min(fw * aw, fh * ah); // pixels
  const w = side / aw;
  const h = side / ah;
  const x = Number(frame.x) || 0;
  const y = Number(frame.y) || 0;
  // Centred on the frame it replaces, so the shape appears where the layer
  // already was rather than jumping to a corner.
  return { x: x + (fw - w) / 2, y: y + (fh - h) / 2, w, h };
}

/**
 * Pull the path out of a mask file.
 *
 * Only the `d` attribute is ever taken — never the SVG itself, which is what
 * makes an arbitrary file in the library safe to serve and safe to draw. A
 * file with no usable path returns null and simply does not appear.
 */
export function extractMaskPath(svgText) {
  const d = typeof svgText === 'string' ? svgText.match(/\sd="([^"]+)"/)?.[1] : null;
  return d && isValidMaskPath(d) ? d.trim() : null;
}

/**
 * Turn a filename into a catalogue entry, or null.
 *
 * Same directory-as-catalogue principle as the streaming icons: the folder
 * listing IS the library, so adding a mask is dropping a file in. The name is
 * the only metadata, humanised for the picker.
 */
export function parseMaskFilename(filename) {
  if (typeof filename !== 'string' || !filename.toLowerCase().endsWith('.svg')) return null;
  const slug = filename.slice(0, -4);
  if (!slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) return null;
  return {
    file: filename,
    slug,
    name: slug.replace(/(^|-)([a-z0-9])/g, (_, s, c) => (s ? ' ' : '') + c.toUpperCase()),
  };
}

/** Curated order for the picker; anything unlisted sorts after, A-Z. */
const MASK_ORDER = [
  'circle', 'squircle', 'rounded-square', 'pill', 'arch', 'arch-inverted',
  'blob-soft', 'blob-pebble', 'blob-lobed', 'blob-cloud', 'blob-splat', 'ripple',
  'leaf', 'slant', 'diamond', 'triangle', 'hexagon', 'shield',
  'bubble', 'ticket', 'wave-bottom', 'torn-bottom', 'star', 'burst', 'flower',
];

export function buildMaskCatalog(filenames) {
  const entries = (filenames || []).map(parseMaskFilename).filter(Boolean);
  const rank = slug => {
    const i = MASK_ORDER.indexOf(slug);
    return i === -1 ? MASK_ORDER.length : i;
  };
  return entries.sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
}
