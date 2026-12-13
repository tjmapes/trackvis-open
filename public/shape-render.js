// Canvas2D drawing for parametric Shapes — the DOM/canvas half of
// shape-geometry.js's pure point math. Extracted from main.js to stay under
// its line budget (tests/module-budget.test.js) and because this is a
// self-contained draw routine: it takes a ctx and a plain shape object,
// nothing else from main.js's module state.

import { polygonPoints, starPoints, roundRectRadius, lineArrowheadPoints } from './shape-geometry.js';
import { getMaskPath2D } from './mask-panel.js';
import { maskTransform } from './mask-math.js';

/** Build the Path2D for a shape's kind, in LOCAL coordinates centered on
 *  (0,0) — matching where drawImageOverlayLayer's ctx is translated to
 *  before this is ever called. `dw`/`dh` are the layer's on-canvas box. */
function shapePath2D(shape, dw, dh) {
  const p = new Path2D();
  // Mask-library source: same 25 SVGs the photo/video crop mask (mask-panel.js)
  // already parses into a cached Path2D in a 0-100 viewBox — reused here as
  // fill/stroke geometry instead of a clip. maskTransform (mask-math.js, pure)
  // maps that viewBox onto this shape's LOCAL box; 'stretch' matches how the
  // rest of Shapes already treats its box (drag = reshape), not the 'contain'
  // a photo crop wants (drag = recompose within a fixed silhouette).
  if (shape.path) {
    const maskPath = getMaskPath2D(shape.path);
    if (!maskPath) return p; // library not loaded yet — empty this frame, next kickRender draws it
    const m = maskTransform({ x: -dw / 2, y: -dh / 2, w: dw, h: dh }, 'stretch');
    p.addPath(maskPath, new DOMMatrix([m.a, m.b, m.c, m.d, m.e, m.f]));
    return p;
  }
  if (shape.kind === 'rect') {
    const r = roundRectRadius(shape.radius || 0, dw, dh);
    if (p.roundRect) {
      p.roundRect(-dw / 2, -dh / 2, dw, dh, r);
    } else {
      // Same manual arcTo fallback shape as wave-styles.js's roundRect().
      const x = -dw / 2, y = -dh / 2;
      p.moveTo(x + r, y);
      p.arcTo(x + dw, y, x + dw, y + dh, r);
      p.arcTo(x + dw, y + dh, x, y + dh, r);
      p.arcTo(x, y + dh, x, y, r);
      p.arcTo(x, y, x + dw, y, r);
      p.closePath();
    }
    return p;
  }
  if (shape.kind === 'ellipse') {
    p.ellipse(0, 0, dw / 2, dh / 2, 0, 0, Math.PI * 2);
    return p;
  }
  if (shape.kind === 'polygon' || shape.kind === 'star') {
    const pts = shape.kind === 'polygon'
      ? polygonPoints(shape.sides, dw, dh)
      : starPoints(shape.points, shape.innerRatio, dw, dh);
    pts.forEach((pt, i) => {
      const x = pt.x - dw / 2, y = pt.y - dh / 2;
      if (i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    });
    p.closePath();
    return p;
  }
  if (shape.kind === 'line') {
    p.moveTo(-dw / 2, 0);
    p.lineTo(dw / 2, 0);
    if (shape.arrowEnd) {
      const [tip, a, b] = lineArrowheadPoints(-dw / 2, 0, dw / 2, 0, shape.headSize);
      p.moveTo(a.x, a.y); p.lineTo(tip.x, tip.y); p.lineTo(b.x, b.y);
    }
    if (shape.arrowStart) {
      const [tip, a, b] = lineArrowheadPoints(dw / 2, 0, -dw / 2, 0, shape.headSize);
      p.moveTo(a.x, a.y); p.lineTo(tip.x, tip.y); p.lineTo(b.x, b.y);
    }
    return p;
  }
  return p;
}

// Dashed/dotted removed from the picker (shape-panel.js) — the dash bunches
// up into a hazard-tape look on a sharp vertex, reported live. Deliberately
// missing from this map rather than deleted from the shape's own dashStyle
// field: a scene saved before this change still has dashStyle: 'dashed', and
// the `|| []` fallback below now renders that as a real solid line instead
// of leaving it stuck looking broken forever.
const DASH_PATTERNS = { solid: [] };

/** Fill + inside-stroke a shape into ctx, already translated/scaled to the
 *  layer's box. The stroke is drawn INSIDE the path — centering it would
 *  hang half outside the shape's own bounds and get clipped by the layer
 *  box at large widths, visibly wrong at the slider's upper end. Clip to
 *  the path first, then stroke at 2x width; the outer half is discarded. */
function paintShapeContent(ctx, shape, dw, dh) {
  const path = shapePath2D(shape, dw, dh);
  const isLine = shape.kind === 'line';
  if (!isLine && shape.fill && shape.fill !== 'none') {
    ctx.fillStyle = shape.fill;
    ctx.fill(path);
  }
  if (shape.stroke && shape.stroke !== 'none' && shape.strokeWidth > 0) {
    ctx.save();
    if (!isLine) ctx.clip(path);
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = isLine ? shape.strokeWidth : shape.strokeWidth * 2;
    ctx.setLineDash(DASH_PATTERNS[shape.dashStyle] || []);
    ctx.lineJoin = 'round';
    ctx.lineCap = isLine ? 'round' : 'butt';
    ctx.stroke(path);
    ctx.restore();
  }
}

/** The one thing that differs between a bitmap image-overlay layer and a
 *  shape one: what gets painted into the -dw/2..dw/2 × -dh/2..dh/2 box.
 *  Everything around this call (transform, opacity, blend, intro) is
 *  identical for both, by construction — see imageOverlayNaturalSize in
 *  main.js. */
export function paintImageOverlayContent(ctx, layer, src, dw, dh) {
  if (layer.shape) { paintShapeContent(ctx, layer.shape, dw, dh); return; }
  ctx.drawImage(src, -dw / 2, -dh / 2, dw, dh);
}
