// Pure geometry for parametric Shapes (Stage F, first slice). No DOM, no
// canvas — regular polygons and stars are just trig, and trig is exactly
// the kind of thing this codebase has been bitten by before (focus-fraction
// drift, the inset reach blowup) when it wasn't pinned down before wiring.
//
// rect/ellipse are NOT here: `ctx.roundRect`/`ctx.ellipse` are direct,
// un-error-prone canvas primitives with no custom math behind them — nothing
// to extract. Only the shapes whose point placement is hand-rolled trig live
// in this module.

/** Points of a regular N-gon, evenly spaced, first vertex pointing up.
 *  Fit to the smaller half-dimension of a w×h box, centered in it. */
export function polygonPoints(sides, w, h) {
  const n = Math.max(3, Math.round(sides));
  const cx = w / 2, cy = h / 2;
  const r = Math.min(w, h) / 2;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (i / n) * Math.PI * 2;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

/** Points of an N-point star: alternating outer/inner radius, first outer
 *  vertex pointing up. `innerRatio` (0-1) is the inner radius as a fraction
 *  of the outer one — 0 collapses to a line through the center, 1 collapses
 *  to a regular 2N-gon (both degenerate but must not throw or divide by 0). */
export function starPoints(points, innerRatio, w, h) {
  const n = Math.max(3, Math.round(points));
  const ratio = Math.min(1, Math.max(0, innerRatio));
  const cx = w / 2, cy = h / 2;
  const outerR = Math.min(w, h) / 2;
  const innerR = outerR * ratio;
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = -Math.PI / 2 + (i / (n * 2)) * Math.PI * 2;
    pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return pts;
}

/** A rounded-rect radius has to stay inside the box it rounds, or
 *  `ctx.roundRect` throws (confirmed precedent: wave-styles.js's own
 *  roundRect() helper exists because of exactly this). `radius` here is a
 *  0-50 "percent of the short side" control value, not a raw pixel radius —
 *  converted and clamped in one step so the caller can never pass a value
 *  that throws. */
export function roundRectRadius(radiusPercent, w, h) {
  const short = Math.min(w, h);
  const px = (Math.max(0, Math.min(100, radiusPercent)) / 100) * (short / 2);
  return Math.max(0, Math.min(px, w / 2, h / 2));
}

/** Three points forming an arrowhead triangle at (x2,y2), pointing along the
 *  direction from (x1,y1) to (x2,y2). Degenerates gracefully (returns a
 *  zero-area triangle rather than NaN) when the two points coincide. */
export function lineArrowheadPoints(x1, y1, x2, y2, headSize) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const size = Math.max(0, headSize);
  const backX = x2 - ux * size, backY = y2 - uy * size;
  const perpX = -uy * (size / 2), perpY = ux * (size / 2);
  return [
    { x: x2, y: y2 },
    { x: backX + perpX, y: backY + perpY },
    { x: backX - perpX, y: backY - perpY },
  ];
}

export const SHAPE_KINDS = ['rect', 'ellipse', 'polygon', 'star', 'line'];

/** One aspect + params per kind, used both for a freshly-placed shape and
 *  for the picker's thumbnails (same defaults, so a tile is an honest
 *  preview of what placing it produces). */
export const DEFAULT_SHAPE_PARAMS = {
  rect: { aspect: 1, radius: 0 },
  ellipse: { aspect: 1 },
  polygon: { aspect: 1, sides: 6 },
  star: { aspect: 1, points: 5, innerRatio: 0.5 },
  // A line has no fill — it IS its stroke, so unlike every other kind it
  // needs a non-zero strokeWidth default or it places invisible.
  line: { aspect: 0.12, arrowStart: false, arrowEnd: true, headSize: 24, stroke: '#000000', strokeWidth: 8 },
};

export function defaultShape(kind) {
  const params = DEFAULT_SHAPE_PARAMS[kind];
  if (!params) return null;
  return {
    kind,
    fill: '#000000',
    stroke: 'none',
    strokeWidth: 0,
    dashStyle: 'solid',
    ...params,
  };
}

/** Second shape source: a slug into the mask library (public/masks/), reused
 *  as fill/stroke geometry instead of a photo crop. `kind` stays null rather
 *  than e.g. 'mask' — shape-panel.js's kind-specific control row and
 *  shape-render.js's kind branches already treat an unmatched kind as "no
 *  extra controls, plain fill+stroke", which is exactly right for an organic
 *  shape with no parameters of its own. Authored in a square viewBox, so
 *  aspect 1 is the honest default, same reasoning as squareFrameWithin for
 *  the crop-mask picker. */
export function defaultMaskShape(slug) {
  if (!slug) return null;
  return {
    kind: null,
    path: slug,
    aspect: 1,
    fill: '#000000',
    stroke: 'none',
    strokeWidth: 0,
    dashStyle: 'solid',
  };
}
