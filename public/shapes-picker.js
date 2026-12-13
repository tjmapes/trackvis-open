// Shapes picker — parametric kinds (rect/ellipse/polygon/star/line) plus the
// mask library's 25 organic silhouettes, reused as fill/stroke geometry
// instead of a photo crop (ROADMAP.md "Stage F" — two shape sources, one
// draw path; shape-render.js resolves both to a Path2D the same way).
//
// Parametric tiles are drawn with the real path-building geometry, not a
// stand-in icon — buildMotionCardGrid's hardcoded value->Lucide-icon lookup
// table (main.js) is the anti-pattern this deliberately avoids: a fixed icon
// per option can't represent a star's point count or a polygon's side count,
// and a picker that doesn't match what it places is how these things drift.
// Mask tiles reuse mask-panel.js's own CSS-mask-image thumbnail technique for
// the same reason: the tile IS the file the canvas will draw, via
// getMaskPath2D, so it cannot disagree with it either.
//
// Same DOM-half shape as elements-picker.js/streaming-icons.js: mount into
// a host div, place via addImageLayer or an existing layer target. Unlike
// those two there is no legacy modal entry point — shapes are rail-only
// from day one.

import {
  polygonPoints, starPoints, roundRectRadius, lineArrowheadPoints, SHAPE_KINDS, defaultShape, defaultMaskShape,
} from './shape-geometry.js';
import { markSource } from './pexels.js';
import { mountShapeControls } from './shape-panel.js';
import { ensureMaskLibrary, getMaskCatalog } from './mask-panel.js';

const app = () => window.__tvApp;

const KIND_LABEL = { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', line: 'Line' };

let _shapeTarget = null;

/** Where the next pick should land. null = create a layer for it. */
export function setShapeTarget(layerTarget) {
  _shapeTarget = layerTarget || null;
}

/** Same box a shape places at by default — the thumbnail has to be an
 *  honest preview, so it uses the shape's own default aspect rather than a
 *  fixed square. */
function drawThumbPath(ctx, shape, size) {
  const dw = size * 0.62;
  const dh = dw * shape.aspect;
  ctx.save();
  ctx.translate(size / 2, size / 2);
  const path = new Path2D();
  if (shape.kind === 'rect') {
    const r = roundRectRadius(shape.radius || 0, dw, dh);
    if (path.roundRect) path.roundRect(-dw / 2, -dh / 2, dw, dh, r);
    else path.rect(-dw / 2, -dh / 2, dw, dh);
  } else if (shape.kind === 'ellipse') {
    path.ellipse(0, 0, dw / 2, dh / 2, 0, 0, Math.PI * 2);
  } else if (shape.kind === 'polygon' || shape.kind === 'star') {
    const pts = shape.kind === 'polygon'
      ? polygonPoints(shape.sides, dw, dh)
      : starPoints(shape.points, shape.innerRatio, dw, dh);
    pts.forEach((pt, i) => {
      const x = pt.x - dw / 2, y = pt.y - dh / 2;
      if (i === 0) path.moveTo(x, y); else path.lineTo(x, y);
    });
    path.closePath();
  } else if (shape.kind === 'line') {
    path.moveTo(-dw / 2, 0);
    path.lineTo(dw / 2, 0);
    // The tile has to place what it shows — reported: the Line tile
    // previewed a bare dash while placing it always drew an arrowhead
    // (DEFAULT_SHAPE_PARAMS.line's arrowEnd:true), the exact "tile
    // disagrees with what gets placed" anti-pattern this module's own
    // header comment calls out. headSize is clamped to the thumbnail's own
    // width rather than used raw — at full size (dw ~hundreds of px) 24px
    // is a modest arrowhead; at a 40px-wide tile it would swallow the line.
    const headSize = Math.min(shape.headSize, dw * 0.35);
    if (shape.arrowEnd) {
      const [tip, a, b] = lineArrowheadPoints(-dw / 2, 0, dw / 2, 0, headSize);
      path.moveTo(a.x, a.y); path.lineTo(tip.x, tip.y); path.lineTo(b.x, b.y);
    }
    if (shape.arrowStart) {
      const [tip, a, b] = lineArrowheadPoints(dw / 2, 0, -dw / 2, 0, headSize);
      path.moveTo(a.x, a.y); path.lineTo(tip.x, tip.y); path.lineTo(b.x, b.y);
    }
  }
  if (shape.kind === 'line') {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke(path);
  } else {
    ctx.fillStyle = '#1a1a1a';
    ctx.fill(path);
  }
  ctx.restore();
}

function buildTile(kind) {
  const shape = defaultShape(kind);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mask-card';
  btn.title = KIND_LABEL[kind];
  const SIZE = 64;
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  drawThumbPath(canvas.getContext('2d'), shape, SIZE);
  btn.appendChild(canvas);
  btn.addEventListener('click', () => place(kind));
  return btn;
}

/** A mask-library tile, same markup/CSS as mask-panel.js's crop-mask grid
 *  (.mask-card / .mask-card-shape, CSS mask-image on the real SVG file) —
 *  not the canvas-drawn thumbnail the parametric tiles use, since there is
 *  no local geometry to draw with: the file itself is the thumbnail. */
function buildMaskTile(slug, name) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mask-card';
  btn.title = name;
  const mark = document.createElement('span');
  mark.className = 'mask-card-shape';
  const url = `url("/masks/${slug}.svg")`;
  mark.style.webkitMaskImage = url;
  mark.style.maskImage = url;
  btn.appendChild(mark);
  btn.addEventListener('click', () => place(null, slug));
  return btn;
}

// mask-panel.js's library ships circle.svg and star.svg — mask-authored
// silhouettes that exist for the photo-crop picker, where there is no
// parametric alternative. Here there is: parametric 'ellipse' and 'star'
// already cover a circle and a 5-point star, adjustably (star even exposes
// point-count/inner-ratio the mask can't). Appending the mask catalog
// unfiltered put two near-identical tiles in the same flat grid with
// nothing distinguishing them — reported live ("we have two circles and
// two stars"). Excluding by slug, not deleting the files: mask-panel.js's
// own crop grid still needs both.
const MASK_SLUGS_DUPLICATING_PARAMETRIC = new Set(['circle', 'star']);

export function buildShapeCardGrid(host) {
  if (!host || host.childElementCount) return; // static set, build once
  SHAPE_KINDS.forEach(kind => host.appendChild(buildTile(kind)));
  // Async and appended after: the parametric kinds are placeable immediately
  // (no fetch), and the mask catalog is shared with mask-panel.js's own
  // /masks/index.json load rather than fetched twice.
  ensureMaskLibrary().then(catalog => {
    if (!host.isConnected) return; // panel closed before the fetch resolved
    for (const e of catalog) {
      if (MASK_SLUGS_DUPLICATING_PARAMETRIC.has(e.slug)) continue;
      host.appendChild(buildMaskTile(e.slug, e.name));
    }
  }).catch(() => {});
}

function place(kind, maskSlug) {
  const a = app();
  if (!a) return;
  const shape = maskSlug ? defaultMaskShape(maskSlug) : defaultShape(kind);
  if (!shape) return;
  const target = _shapeTarget;
  _shapeTarget = null;

  const layerId = target || a.addImageLayer?.();
  if (!layerId) return;
  const layer = a.imageLayers?.[layerId];
  if (!layer) return;

  // Replace swaps the silhouette only — styling should survive, or Replace
  // is just delete-and-re-add wearing a different button. Fill always
  // carries. Stroke/width/dash carry only when the old shape actually had a
  // visible stroke (strokeWidth > 0): a typical shape defaults to
  // stroke:'none', and carrying that INTO a line would clobber the
  // non-zero stroke line needs to not place invisible (see
  // DEFAULT_SHAPE_PARAMS.line's own comment in shape-geometry.js). Kind-
  // specific fields (radius/sides/points/arrowStart/headSize...) never
  // carry — the new kind's own defaults for those are already correct, and
  // a rect's radius has no meaning on a star.
  if (target && layer.shape) {
    const prev = layer.shape;
    shape.fill = prev.fill;
    if (prev.strokeWidth > 0) {
      shape.stroke = prev.stroke;
      shape.strokeWidth = prev.strokeWidth;
      shape.dashStyle = prev.dashStyle;
    }
  }
  layer.shape = shape;
  layer.visible = true;
  // A brand-new shape defaults to IMAGE_LAYER_DEFAULTS.introAnimate: false —
  // right for a sticker/logo/uploaded image (where popping in unannounced
  // is often what's wanted), wrong for a shape, which reads as a design
  // element that's supposed to arrive with everything else. Reported live:
  // "shapes just appear instantly, awkward." Only on first placement — a
  // Replace on an existing shape layer (`target` truthy) must not silently
  // flip a setting the user may have deliberately turned off.
  if (!target) {
    layer.introAnimate = true;
    // addImageLayer() mounted the layer panel a moment ago and synced its
    // "Intro animation" toggle from the IMAGE_LAYER_DEFAULTS default (false) —
    // BEFORE this line flips the data to true. Left alone, the shape animates
    // in (data true) while the toggle reads OFF: reported "loaded with it
    // disabled yet still animated in." Re-sync the switch to the data now.
    const introSwitch = document.getElementById(`${layerId}AnimateCheckMotion`);
    if (introSwitch) introSwitch.checked = true;
  }
  markSource(layerId, 'shapes');
  a.saveSettings?.();
  a.kickRender?.();
  mountShapeControls(document.querySelector(`.layer-card[data-layer="${layerId}"]`), layerId);
  // addImageLayer() already rebuilt the nav row once, BEFORE shape was set
  // above — its label/icon read `layer.shape` and got the pre-shape
  // (bitmap-image) answer. Rebuild again now that it's set.
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__fabricOverlaySelectProxy?.(layerId);
}

/** Render inside the Shapes drawer pane. No modal to reparent — the grid
 *  is static (5 kinds), built directly into `host`. */
export function mountShapesInline(host) {
  buildShapeCardGrid(host);
}

export function initShapesPicker() {
  // Nothing to wire at startup — no modal, no search, no source toggle.
  // Kept as an exported no-op so main.js's init list reads the same shape
  // as initElementsPicker()/initStreamingIcons() beside it.
}
