import { contentRect, frameRect, migrateToFrameContent, contentFromRect, frameFromRect, isFullFrame, clampContent, resizeFrameKeepingContent } from './frame-content-math.js';

// Pure rectangle <-> focus/zoom conversion functions for photo layers.
// No DOM references, no imports from main.js — safe to import from both
// main.js (runtime) and node:test (unit tests) without pulling in the DOM.

// ---------------------------------------------------------------------------
// Frame + content adapter (Stage C step 3)
//
// The layer's real placement model is now `layer.frame` + `layer.content` (see
// frame-content-math.js). The legacy imgFit/imgInsetScale/imgCoverZoom/imgFocus
// fields are retained on saved data, but only as INPUT to the one-time
// migration below — nothing reads them once a layer has been migrated.
//
// The migration is lazy rather than done at load, for one hard reason: it needs
// the media's natural size, and a layer's image or video has usually not
// decoded when its settings are restored. Migrating with a zero media size
// would bake in a wrong frame. So it happens here, at the first geometry
// request that has a real size — which is also the first moment the layer could
// possibly be drawn or hit-tested.
//
// Everything downstream keeps calling rectFromPhotoLayer and getting the same
// rect it always did, so the ~240 existing references to the legacy fields did
// not have to change in lockstep with this.
// ---------------------------------------------------------------------------

/**
 * Return the layer's {frame, content}, migrating it in place the first time.
 * Mutates `layer` deliberately — the migration must stick, or a layer would be
 * re-derived from stale legacy fields after every edit and lose its changes.
 */
export function ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  if (layer.frame && layer.content) return { frame: layer.frame, content: layer.content };
  if (!(mediaWidth > 0) || !(mediaHeight > 0)) return null;
  const { frame, content } = migrateToFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  layer.frame = frame;
  layer.content = content;
  return { frame, content };
}

/**
 * The layer's GEOMETRY rect — the box the user grabs, and what the selection
 * proxy mirrors. Always the FRAME.
 *
 * It used to return the media rect for a full-frame layer, so the box was the
 * picture rather than the mask. That made a full-bleed layer impossible to
 * shrink: corners scaled the CONTENT, which floors at covering, so the only
 * available direction was bigger. Reported as "I can't resize this pexels video
 * at all except bigger". With the box always being the frame, a corner drag
 * shrinks the mask and a full-bleed layer becomes an inset one — which is what
 * the retired Inset pill used to do, now as a gesture.
 *
 * Distinct from the DRAW rect below, and the distinction is load-bearing. The
 * two are equal for every layer migrated from the old model (the old inset box
 * was a FIT, so the box and the drawn media were the same rectangle), and they
 * diverge exactly when the media is cropped inside its mask — which is what
 * step 4 adds. Conflating them makes the forward/inverse pair non-invertible
 * the moment a frame's aspect stops matching its media's.
 */
export function rectFromPhotoLayer(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const fc = ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (fc) {
    const r = frameRect(fc.frame, canvasWidth, canvasHeight);
    return { left: r.x, top: r.y, width: r.w, height: r.h, angle: layer.rotation };
  }
  // Media not measurable yet: fall back to the legacy math so a layer mid-load
  // still produces a finite rect rather than NaN.
  return legacyRectFromPhotoLayer(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
}

/**
 * The rect the media is actually PAINTED into, which may overflow the frame —
 * that overflow is the crop. Callers that draw should clip to
 * `frameRect(layer.frame, ...)` and paint this.
 *
 * Equal to rectFromPhotoLayer for all migrated data; they separate only once a
 * frame is resized away from its media's aspect.
 */
export function drawRectFromPhotoLayer(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const fc = ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (!fc) return legacyRectFromPhotoLayer(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  const r = contentRect(fc.frame, fc.content, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  return { left: r.x, top: r.y, width: r.w, height: r.h, angle: layer.rotation };
}

// The pre-Stage-C geometry. Kept because the migration is defined as "produces
// these exact pixels", and tests assert that equivalence directly.
export function legacyRectFromPhotoLayer(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const scale = layer.imgFit === 'inset'
    ? Math.min(canvasWidth * layer.imgInsetScale / mediaWidth, canvasHeight * layer.imgInsetScale / mediaHeight)
    : Math.max(canvasWidth / mediaWidth, canvasHeight / mediaHeight) * layer.imgCoverZoom;
  const width = mediaWidth * scale;
  const height = mediaHeight * scale;
  return {
    left: (canvasWidth - width) * layer.imgFocusX,
    top: (canvasHeight - height) * layer.imgFocusY,
    width,
    height,
    angle: layer.rotation,
  };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/**
 * Turn an on-screen rect from a gesture back into placement data.
 *
 * Which of the two things the rect describes depends on whether the layer fills
 * the artboard, not on a mode flag:
 *
 *   full frame  — there is nowhere for the mask to go, so the gesture is
 *                 panning/zooming the MEDIA inside it. Writes content.
 *   inset frame — the box the user grabbed IS the mask. Writes frame, and
 *                 leaves content alone so the media does not jump inside it.
 *
 * That is exactly the behaviour cover and inset had before, now derived from
 * geometry rather than branched on `imgFit`.
 *
 * Returns `{ frame?, content?, rotation }` — assign onto the layer. It no
 * longer returns imgFocus/imgInsetScale/imgCoverZoom, because nothing reads
 * them after migration.
 */
export function photoLayerFromRect(rect, layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const fc = ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  const r = { x: rect.left, y: rect.top, w: rect.width, h: rect.height };
  if (!fc) return { rotation: rect.angle };
  if (isFullFrame(fc.frame)) {
    // Pan by the DELTA between where the box was dragged to and where the frame
    // actually is — not by re-deriving content from the dragged rect.
    //
    // Now that the box is the frame, a move hands back a frame-SIZED rect, so
    // contentFromRect saw slack of zero and computed an offset of zero: the
    // background became undraggable even with 2333px of overhang available.
    // Reported as "I'm unable to drag the video around now".
    //
    // The caller must re-sync the proxy to the frame after applying this, or
    // the delta is measured against a stale origin and compounds each frame.
    const f = frameRect(fc.frame, canvasWidth, canvasHeight);
    const drawn = contentRect(fc.frame, fc.content, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
    const slackX = Math.max(0, drawn.w - f.w) / 2;
    const slackY = Math.max(0, drawn.h - f.h) / 2;
    return {
      content: clampContent({
        scale: fc.content.scale,
        offsetX: fc.content.offsetX + (slackX > 0 ? (rect.left - f.x) / slackX : 0),
        offsetY: fc.content.offsetY + (slackY > 0 ? (rect.top - f.y) / slackY : 0),
      }),
      rotation: rect.angle,
      // Signals the caller that the proxy has to be put back on the frame.
      panned: true,
    };
  }
  return { frame: frameFromRect(r, canvasWidth, canvasHeight, MIN_REACH_PX / canvasWidth), rotation: rect.angle };
}

// Apply a motion transform to a photo rect, scaling about `anchor`.
//
// The anchor should be the centre of the frame the viewer actually SEES, which
// is not the same as the centre of the photo rect:
//
//   - Full/cover — the photo is deliberately larger than the artboard and its
//     rect is positioned by the focus point, so its centre is usually well
//     outside the visible area. Scaling about it made Pulse and Bounce look
//     like they were zooming toward a corner rather than breathing in place.
//     Measured on a 9:16 artboard with a 3413px-wide photo at focusX 0.157:
//     the rect centre sits at x≈1341 while the artboard centre is 540, so the
//     visible image slid ~800px worth of direction sideways on every pulse.
//     Reported as "Pulse and Bounce bounce toward the top left".
//     Anchor is the ARTBOARD centre here.
//
//   - Inset — the photo box IS the visible frame (getPhotoClipRect returns the
//     rect itself), so it must pulse in place. Anchoring to the artboard centre
//     would slide the whole framed photo toward the middle. Anchor is the
//     rect's own centre, which is also what drawInsetFillBackground needs so
//     its cutout keeps lining up with the photo exactly.
//
// Defaults to the rect's own centre, preserving the old behaviour for callers
// that want it.
export function applyMotionToRect(rect, motion, anchorX = rect.dx + rect.dw / 2, anchorY = rect.dy + rect.dh / 2) {
  const dw = rect.dw * motion.scale;
  const dh = rect.dh * motion.scale;
  return {
    dx: anchorX + (rect.dx - anchorX) * motion.scale + motion.panX,
    dy: anchorY + (rect.dy - anchorY) * motion.scale + motion.panY,
    dw,
    dh,
  };
}

// How many px of a layer must stay on the artboard so it can always be grabbed
// again. Mirrors MIN_REACH in fabric-overlay.js.
export const MIN_REACH_PX = 40;

export function cropPhotoFrameFromRect(rect, layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const fc = ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (!fc) return { rotation: rect.angle };
  const next = {
    x: rect.left / canvasWidth,
    y: rect.top / canvasHeight,
    w: rect.width / canvasWidth,
    h: rect.height / canvasHeight,
  };
  const out = resizeFrameKeepingContent(
    { frame: fc.frame, content: fc.content }, next,
    canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  return { frame: out.frame, content: out.content, rotation: rect.angle };
}

/**
 * Crop mode's write-back: the gesture moves or scales the MEDIA inside a fixed
 * mask. The mirror image of cropPhotoFrameFromRect, which moves the mask and
 * holds the media.
 *
 * Together those two are the whole crop interaction, and neither needs a mode
 * flag in the data — the frame and the content are independent, so which one a
 * gesture writes is purely a question of which gesture it was.
 */
export function contentPhotoFromRect(rect, layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const fc = ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (!fc) return { rotation: rect.angle };
  return {
    content: contentFromRect(
      { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
      fc.frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight),
    rotation: rect.angle,
  };
}

/**
 * A SCALE gesture: the dragged rect becomes the frame outright.
 *
 * Distinct from photoLayerFromRect, which handles MOVES and has to decide
 * between panning the picture and moving the mask. A scale is never ambiguous —
 * the box is the frame, so resizing the box resizes the frame.
 */
export function photoFrameFromRect(rect, layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  ensureFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  return {
    frame: frameFromRect(
      { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
      canvasWidth, canvasHeight, MIN_REACH_PX / canvasWidth),
    rotation: rect.angle,
  };
}
