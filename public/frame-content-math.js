// Frame + content placement for media layers.
//
// Replaces the imgFit/imgInsetScale/imgCoverZoom/imgFocusX/imgFocusY model with
// two independent things:
//
//   frame   — a rectangle in ARTBOARD FRACTIONS, {x, y, w, h}, top-left based.
//             This is the mask: the region of the artboard the layer occupies.
//   content — how the media sits INSIDE that frame: {scale, offsetX, offsetY},
//             where scale is a multiple of "exactly covering the frame" and the
//             offsets are fractions of the slack in each axis, in [-1, 1].
//
// Why this shape, given the old one worked:
//
//  1. The old model stored no position, only a focus FRACTION of
//     `extent - size`. Its meaning therefore changed whenever the size changed,
//     which produced four separate reported bugs in one session — a layer
//     sliding when resized by a slider, by a drag, by a ratio switch, and by a
//     clamped scale. A frame has an actual position, so resizing it cannot move
//     it, and that entire bug class stops existing rather than being defended
//     against.
//
//  2. "Full" and "Inset" stop being modes. Full is a frame equal to the
//     artboard; inset is a smaller frame. One code path, no imgFit branch.
//
//  3. Cropping becomes expressible. The frame is the crop rectangle and the
//     content transform is what the crop reveals — which is exactly the
//     interaction the owner asked for (side handles resize the frame, corners
//     scale both, double-click enters crop mode).
//
// The invariant, and the one rule everything else defends: CONTENT ALWAYS
// COVERS THE FRAME. A frame is a window onto media, never a window onto empty
// space, so a scale below "covering" is not representable and a resize that
// would expose a gap grows the content instead.

/** Frame covering the whole artboard — what "Full" means in the new model. */
export const FULL_FRAME = Object.freeze({ x: 0, y: 0, w: 1, h: 1 });

/** Content sitting dead centre at exactly covering scale. */
export const DEFAULT_CONTENT = Object.freeze({ scale: 1, offsetX: 0, offsetY: 0 });

// Ceilings on how far a gesture can stretch things. Neither is a taste
// judgement: the draw rect is media size x scale, so an unbounded value means an
// arbitrarily large canvas draw every frame. The old model bounded cover zoom at
// 4x covering for exactly this reason, and it stays 4x so a runaway drag cannot
// stutter the render loop. MAX_FRAME matches it so the mask and the media cannot
// be stretched to different extremes.
export const MAX_CONTENT_SCALE = 4;
export const MAX_FRAME = 4;
export const MIN_FRAME = 0.02;

// How much of the artboard newly loaded media occupies, before the user moves
// or resizes it. Matches the old Inset default so the feel is unchanged from
// what people were already used to reaching for.
export const NATURAL_FRAME_SCALE = 0.72;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** The frame in artboard pixels. */
export function frameRect(frame, canvasWidth, canvasHeight) {
  return {
    x: frame.x * canvasWidth,
    y: frame.y * canvasHeight,
    w: frame.w * canvasWidth,
    h: frame.h * canvasHeight,
  };
}

/**
 * The scale at which the media exactly covers the frame — the unit `scale` is
 * measured in. Independent of content offsets, so it is safe to call before the
 * content is known.
 */
export function coverScaleFor(frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  if (!(mediaWidth > 0) || !(mediaHeight > 0)) return 1;
  const f = frameRect(frame, canvasWidth, canvasHeight);
  return Math.max(f.w / mediaWidth, f.h / mediaHeight);
}

/**
 * Where the media is drawn, in artboard pixels.
 *
 * Offsets are fractions of the SLACK — the overhang beyond the frame in each
 * axis — so ±1 pins the media to one edge and 0 centres it. Expressing them
 * that way means an offset stays meaningful when the scale changes, which is
 * precisely what the old focus fraction failed to do.
 */
export function contentRect(frame, content, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const f = frameRect(frame, canvasWidth, canvasHeight);
  const cover = coverScaleFor(frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  const scale = cover * (content.scale ?? 1);
  const w = mediaWidth * scale;
  const h = mediaHeight * scale;
  const slackX = Math.max(0, w - f.w) / 2;
  const slackY = Math.max(0, h - f.h) / 2;
  return {
    x: f.x + (f.w - w) / 2 + slackX * clamp(content.offsetX ?? 0, -1, 1),
    y: f.y + (f.h - h) / 2 + slackY * clamp(content.offsetY ?? 0, -1, 1),
    w,
    h,
  };
}

/**
 * Force the covering invariant.
 *
 * A scale below 1 would expose the frame, so it is raised rather than rejected:
 * growing the frame past its content pulls the content up to fit, which is the
 * behaviour the owner described ("if it goes too big, the image fills the
 * mask"). Offsets are clamped to the slack that actually exists.
 */
export function clampContent(content) {
  return {
    scale: clamp(content.scale ?? 1, 1, MAX_CONTENT_SCALE),
    offsetX: clamp(content.offsetX ?? 0, -1, 1),
    offsetY: clamp(content.offsetY ?? 0, -1, 1),
  };
}

/** Keep a frame on the artboard, mirroring the MIN_REACH rule for layers. */
export function clampFrame(frame, minReach = 0.04) {
  const w = clamp(frame.w, MIN_FRAME, MAX_FRAME);
  const h = clamp(frame.h, MIN_FRAME, MAX_FRAME);
  const reachX = Math.min(minReach, w);
  const reachY = Math.min(minReach, h);
  return {
    x: clamp(frame.x, reachX - w, 1 - reachX),
    y: clamp(frame.y, reachY - h, 1 - reachY),
    w,
    h,
  };
}

/**
 * Translate the old model into the new one.
 *
 * cover: the frame is the whole artboard and imgCoverZoom carries straight over
 *   as content scale, because both are already "multiples of covering".
 * inset: imgInsetScale sized a box the media FITS inside, so that box becomes
 *   the frame and the content sits at exactly covering scale within it. The old
 *   focus positioned the box on the artboard, so it becomes the frame's
 *   position — not a content offset. That distinction is the whole point: what
 *   used to move the media now moves the window.
 */
export function migrateToFrameContent(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const focusX = layer.imgFocusX ?? 0.5;
  const focusY = layer.imgFocusY ?? 0.5;

  if (layer.imgFit !== 'inset') {
    return {
      frame: { ...FULL_FRAME },
      content: clampContent({
        scale: layer.imgCoverZoom ?? 1,
        // Old focus ran 0..1 across the overhang, measured as the media's NEAR
        // edge: focus 0 put the media's left edge on the frame's left, which
        // means the media hangs off to the right. The new offset is a signed
        // shift of the media, so that same state is +1, and the mapping is
        // 1 - 2f, not 2f - 1. Getting this backwards mirrors every existing
        // save's framing, so it is pinned by a test.
        offsetX: 1 - focusX * 2,
        offsetY: 1 - focusY * 2,
      }),
    };
  }

  const insetScale = layer.imgInsetScale ?? 0.72;
  let w = insetScale;
  let h = insetScale;
  if (mediaWidth > 0 && mediaHeight > 0) {
    // The old inset box was the media FITTED into insetScale x the artboard, so
    // reproduce that fitted rectangle rather than a square.
    const maxW = canvasWidth * insetScale;
    const maxH = canvasHeight * insetScale;
    const s = Math.min(maxW / mediaWidth, maxH / mediaHeight);
    w = (mediaWidth * s) / canvasWidth;
    h = (mediaHeight * s) / canvasHeight;
  }
  return {
    frame: clampFrame({ x: (1 - w) * focusX, y: (1 - h) * focusY, w, h }),
    content: { ...DEFAULT_CONTENT },
  };
}

/**
 * Inverse of `contentRect`, holding the frame fixed: given where the media
 * should end up on screen, what content transform puts it there?
 *
 * This is the write-back for a drag or scale of the MEDIA inside a fixed mask —
 * panning a full-frame background, and later the crop-mode gesture. Frame and
 * content are recovered separately and neither is inferred from the other,
 * which is what lets a drag and a resize stop interfering with each other.
 */
export function contentFromRect(rect, frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const cover = coverScaleFor(frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (!(cover > 0) || !(mediaWidth > 0) || !(mediaHeight > 0)) return { ...DEFAULT_CONTENT };
  const f = frameRect(frame, canvasWidth, canvasHeight);
  const slackX = Math.max(0, rect.w - f.w) / 2;
  const slackY = Math.max(0, rect.h - f.h) / 2;
  return clampContent({
    scale: (rect.w / mediaWidth) / cover,
    offsetX: slackX > 0 ? (rect.x - (f.x + (f.w - rect.w) / 2)) / slackX : 0,
    offsetY: slackY > 0 ? (rect.y - (f.y + (f.h - rect.h) / 2)) / slackY : 0,
  });
}

/**
 * Inverse for a gesture that moves or resizes the MASK: the on-screen rect
 * becomes the frame directly.
 *
 * No `extent - size` division anywhere, which is the point. The old inverse
 * divided by that denominator, so as a layer's size approached the artboard's
 * the fraction's meaning blew up — a focus of 18.88 was a legal 19px offset at
 * one size and ~13,300px off-canvas at the next. That is the bug behind "I
 * stretched a Pexels video inset really wide, and the handles just are gone
 * now". A frame is stated in the units it is clamped in, at every size.
 */
export function frameFromRect(rect, canvasWidth, canvasHeight, minReach = 0.04) {
  return clampFrame({
    x: rect.x / canvasWidth,
    y: rect.y / canvasHeight,
    w: rect.w / canvasWidth,
    h: rect.h / canvasHeight,
  }, minReach);
}

/** True when the frame is the whole artboard — where a drag pans rather than moves. */
export function isFullFrame(frame, eps = 1e-6) {
  return Math.abs(frame.x) < eps && Math.abs(frame.y) < eps
    && Math.abs(frame.w - 1) < eps && Math.abs(frame.h - 1) < eps;
}

/**
 * "Fill frame": snap the frame to the artboard and re-assert covering.
 *
 * Kept as a one-click CONSTRAINT rather than a mode, because it earns its place
 * twice — it re-solves itself on an aspect-ratio switch, where an absolute
 * frame would leave gaps, and it guarantees no edge gap for a background.
 */
export function fillFrame(content) {
  return { frame: { ...FULL_FRAME }, content: clampContent(content ?? DEFAULT_CONTENT) };
}

/**
 * Resize a frame while holding the content still on screen.
 *
 * Used by the crop handles: dragging a side must reveal or hide media, not
 * shove it around. The content's on-screen rect is recomputed into the new
 * frame's terms, and covering is re-asserted afterwards — so shrinking a frame
 * crops, and growing it past the media pulls the media up to fill.
 */
export function resizeFrameKeepingContent(prev, next, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const before = contentRect(prev.frame, prev.content, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  const frame = clampFrame(next);
  const cover = coverScaleFor(frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight);
  if (!(cover > 0) || !(mediaWidth > 0)) return { frame, content: clampContent(prev.content) };

  const scale = Math.max(1, (before.w / mediaWidth) / cover);
  const f = frameRect(frame, canvasWidth, canvasHeight);
  const w = mediaWidth * cover * scale;
  const h = mediaHeight * cover * scale;
  const slackX = Math.max(0, w - f.w) / 2;
  const slackY = Math.max(0, h - f.h) / 2;
  const centredX = f.x + (f.w - w) / 2;
  const centredY = f.y + (f.h - h) / 2;
  return {
    frame,
    content: clampContent({
      scale,
      offsetX: slackX > 0 ? (before.x - centredX) / slackX : 0,
      offsetY: slackY > 0 ? (before.y - centredY) / slackY : 0,
    }),
  };
}

/**
 * The frame newly loaded media gets: centred, aspect preserved, occupying
 * `scale` of the artboard's smaller-constraining dimension.
 *
 * New media used to land as a FULL frame — the artboard exactly — regardless of
 * its shape, so a 16:9 photo dropped on a 9:16 artboard was immediately cropped
 * to a tall slice of its middle and looked nothing like the file. Fitting
 * instead means what you see first is the whole image at its real proportions.
 *
 * Uses `min` (contain), never `max`: the point is to show the media in full, so
 * neither axis may exceed the budget. A 16:9 photo on a 9:16 artboard is
 * therefore limited by width and ends up a centred band.
 */
export function naturalFrame(canvasWidth, canvasHeight, mediaWidth, mediaHeight, scale = NATURAL_FRAME_SCALE) {
  if (!(mediaWidth > 0) || !(mediaHeight > 0) || !(canvasWidth > 0) || !(canvasHeight > 0)) {
    return { ...FULL_FRAME };
  }
  const fit = Math.min((canvasWidth * scale) / mediaWidth, (canvasHeight * scale) / mediaHeight);
  const w = (mediaWidth * fit) / canvasWidth;
  const h = (mediaHeight * fit) / canvasHeight;
  return clampFrame({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
}

/**
 * Reshape a frame to the media's own aspect ratio, and drop any crop.
 *
 * The escape hatch from cropping. Once a frame's aspect differs from its
 * media's, getting back to "the frame fits the picture" means dragging two
 * handles to exact values by eye — there was no operation for it, which made an
 * easily-reached state effectively one-way.
 *
 * Preserves the frame's CENTRE and its AREA. Area rather than width or height
 * because those make the layer lurch: a frame cropped to a narrow strip would
 * explode vertically if width were kept, and shrink to nothing if the smaller
 * side were. Equal area keeps the visual weight the user already dialled in, so
 * only the shape changes.
 *
 * Also resets content, since a crop that survived would immediately re-crop the
 * newly fitted frame and the button would look broken.
 */
export function fitFrameToMedia(frame, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  if (!(mediaWidth > 0) || !(mediaHeight > 0) || !(canvasWidth > 0) || !(canvasHeight > 0)) {
    return { frame: { ...frame }, content: { ...DEFAULT_CONTENT } };
  }
  const f = frameRect(frame, canvasWidth, canvasHeight);
  const area = Math.max(1, f.w * f.h);
  const aspect = mediaWidth / mediaHeight;
  // w * h = area and w / h = aspect  =>  w = sqrt(area * aspect)
  const wPx = Math.sqrt(area * aspect);
  const hPx = wPx / aspect;
  const cx = f.x + f.w / 2;
  const cy = f.y + f.h / 2;
  return {
    frame: clampFrame({
      x: (cx - wPx / 2) / canvasWidth,
      y: (cy - hPx / 2) / canvasHeight,
      w: wPx / canvasWidth,
      h: hPx / canvasHeight,
    }),
    content: { ...DEFAULT_CONTENT },
  };
}
