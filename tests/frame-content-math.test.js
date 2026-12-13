import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FULL_FRAME, DEFAULT_CONTENT,
  frameRect, coverScaleFor, contentRect, clampContent, clampFrame,
  migrateToFrameContent, fillFrame, resizeFrameKeepingContent,
  contentFromRect, frameFromRect, isFullFrame, naturalFrame, fitFrameToMedia,
} from '../public/frame-content-math.js';
import { legacyRectFromPhotoLayer } from '../public/photo-rect-math.js';

// Stage C step 3. The old model stored a focus FRACTION of (extent - size),
// so a stored position meant something different the moment the size changed.
// Frame + content replaces it: the frame is where the layer IS, the content is
// how the media sits inside it. These tests exist mostly to pin two things —
// that the migration reproduces the OLD renderer's pixels exactly, and that the
// covering invariant cannot be violated by any operation.

const W = 1080, H = 1920;                  // 9:16, the default artboard
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} !== ${b}`);
const nearRect = (a, b, eps = 1e-9) => {
  for (const k of ['x', 'y', 'w', 'h']) near(a[k], b[k], eps);
};

/**
 * The OLD renderer's geometry, transcribed independently from the model under
 * test. Everything in migrateToFrameContent is checked against this rather than
 * against itself, because a migration that agrees with its own arithmetic and
 * disagrees with the shipped renderer would silently reframe every saved scene.
 */
function legacyRect(layer, canvasWidth, canvasHeight, mediaWidth, mediaHeight) {
  const focusX = layer.imgFocusX ?? 0.5, focusY = layer.imgFocusY ?? 0.5;
  let w, h;
  if (layer.imgFit === 'inset') {
    const s = Math.min(
      (canvasWidth * layer.imgInsetScale) / mediaWidth,
      (canvasHeight * layer.imgInsetScale) / mediaHeight,
    );
    w = mediaWidth * s; h = mediaHeight * s;
  } else {
    const s = Math.max(canvasWidth / mediaWidth, canvasHeight / mediaHeight) * (layer.imgCoverZoom ?? 1);
    w = mediaWidth * s; h = mediaHeight * s;
  }
  return { x: (canvasWidth - w) * focusX, y: (canvasHeight - h) * focusY, w, h };
}

const roundTrip = (layer, mw, mh) => {
  const { frame, content } = migrateToFrameContent(layer, W, H, mw, mh);
  return contentRect(frame, content, W, H, mw, mh);
};

test('the transcribed legacy renderer really is the shipped one', () => {
  // Without this, every "reproduces the old renderer" test below is only
  // checking the migration against my own retyping of it.
  for (const imgFit of ['cover', 'inset']) {
    for (const imgFocusX of [0, 0.37, 1]) {
      for (const [mw, mh] of [[2000, 1000], [900, 1600]]) {
        const layer = { imgFit, imgFocusX, imgFocusY: 0.62, imgCoverZoom: 1.3, imgInsetScale: 0.55, rotation: 0 };
        const real = legacyRectFromPhotoLayer(layer, W, H, mw, mh);
        const mine = legacyRect(layer, W, H, mw, mh);
        nearRect(mine, { x: real.left, y: real.top, w: real.width, h: real.height });
      }
    }
  }
});

test('a full frame is the whole artboard', () => {
  nearRect(frameRect(FULL_FRAME, W, H), { x: 0, y: 0, w: W, h: H });
});

test('cover scale is the larger ratio, so the media never gaps the frame', () => {
  // A wide image in a tall frame is driven by height, not width.
  near(coverScaleFor(FULL_FRAME, W, H, 2000, 1000), H / 1000);
  near(coverScaleFor(FULL_FRAME, W, H, 1000, 4000), W / 1000);
});

test('default content covers the frame exactly and is centred', () => {
  const r = contentRect(FULL_FRAME, DEFAULT_CONTENT, W, H, 2000, 1000);
  near(r.h, H);
  assert.ok(r.w > W, 'a wide image in a tall frame must overhang horizontally');
  near(r.x + r.w / 2, W / 2, 1e-9);
  near(r.y, 0);
});

test('offset ±1 pins the media to an edge and never past it', () => {
  const mw = 2000, mh = 1000;
  const left = contentRect(FULL_FRAME, { scale: 1, offsetX: 1, offsetY: 0 }, W, H, mw, mh);
  near(left.x, 0, 1e-9);
  const right = contentRect(FULL_FRAME, { scale: 1, offsetX: -1, offsetY: 0 }, W, H, mw, mh);
  near(right.x + right.w, W, 1e-9);
  // Out-of-range values clamp rather than exposing the frame.
  nearRect(contentRect(FULL_FRAME, { scale: 1, offsetX: 5, offsetY: 0 }, W, H, mw, mh), left);
});

test('an offset stays meaningful when the scale changes — the old model\'s core defect', () => {
  // The bug this whole step exists to kill: change the size, position slides.
  // An edge-pinned image must stay edge-pinned at any zoom.
  const mw = 2000, mh = 1000;
  for (const scale of [1, 1.4, 3]) {
    const r = contentRect(FULL_FRAME, { scale, offsetX: 1, offsetY: 0 }, W, H, mw, mh);
    near(r.x, 0, 1e-9);
  }
});

test('there is no slack to move through when the media fits an axis exactly', () => {
  // Square media in a square frame: any offset is a no-op, not a gap.
  const frame = { x: 0, y: 0, w: 1, h: W / H };
  const a = contentRect(frame, { scale: 1, offsetX: 0, offsetY: 0 }, W, H, 500, 500);
  const b = contentRect(frame, { scale: 1, offsetX: 1, offsetY: -1 }, W, H, 500, 500);
  nearRect(a, b);
});

test('migrating a cover layer reproduces the old renderer exactly', () => {
  for (const focusX of [0, 0.25, 0.5, 1]) {
    for (const focusY of [0, 0.5, 1]) {
      for (const imgCoverZoom of [1, 1.35, 2.2]) {
        for (const [mw, mh] of [[2000, 1000], [900, 1600], [1000, 1000]]) {
          const layer = { imgFit: 'cover', imgCoverZoom, imgFocusX: focusX, imgFocusY: focusY };
          nearRect(roundTrip(layer, mw, mh), legacyRect(layer, W, H, mw, mh), 1e-7);
        }
      }
    }
  }
});

test('migrating an inset layer reproduces the old renderer exactly', () => {
  for (const focusX of [0, 0.5, 1]) {
    for (const focusY of [0, 0.3, 1]) {
      for (const imgInsetScale of [0.35, 0.72, 1]) {
        for (const [mw, mh] of [[2000, 1000], [900, 1600]]) {
          const layer = { imgFit: 'inset', imgInsetScale, imgFocusX: focusX, imgFocusY: focusY };
          nearRect(roundTrip(layer, mw, mh), legacyRect(layer, W, H, mw, mh), 1e-7);
        }
      }
    }
  }
});

test('an inset layer becomes a moved FRAME, not a moved content offset', () => {
  // The distinction the whole model turns on. Old focus positioned the box on
  // the artboard, so it must land on the frame; the media stays centred and
  // exactly covering inside it. If this leaked into content.offset instead, the
  // frame would sit centre-artboard and cropping would later be nonsense.
  const layer = { imgFit: 'inset', imgInsetScale: 0.5, imgFocusX: 0, imgFocusY: 1 };
  const { frame, content } = migrateToFrameContent(layer, W, H, 1000, 1000);
  assert.deepEqual(content, { scale: 1, offsetX: 0, offsetY: 0 });
  near(frame.x, 0, 1e-9);
  near(frame.y + frame.h, 1, 1e-9);
});

test('a cover layer keeps the whole artboard as its frame', () => {
  const { frame } = migrateToFrameContent(
    { imgFit: 'cover', imgCoverZoom: 1.5, imgFocusX: 0.2, imgFocusY: 0.9 }, W, H, 2000, 1000);
  assert.deepEqual(frame, { x: 0, y: 0, w: 1, h: 1 });
});

test('a layer with no placement fields migrates to the sane default', () => {
  const { frame, content } = migrateToFrameContent({}, W, H, 2000, 1000);
  assert.deepEqual(frame, { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(content, { scale: 1, offsetX: 0, offsetY: 0 });
});

test('a zoom below covering is raised, never stored', () => {
  // Saves exist with imgCoverZoom < 1 (the old slider allowed it and the old
  // renderer letterboxed). Representing that would break the invariant, so it
  // is clamped up — a deliberate, visible change to those scenes.
  const { content } = migrateToFrameContent({ imgFit: 'cover', imgCoverZoom: 0.6 }, W, H, 2000, 1000);
  assert.equal(content.scale, 1);
});

test('clampContent enforces the invariant on every field', () => {
  assert.deepEqual(clampContent({ scale: 0.2, offsetX: -9, offsetY: 4 }), { scale: 1, offsetX: -1, offsetY: 1 });
  assert.deepEqual(clampContent({}), { scale: 1, offsetX: 0, offsetY: 0 });
});

test('a frame keeps a grabbable amount of itself on the artboard', () => {
  const r = clampFrame({ x: -5, y: 3, w: 0.4, h: 0.4 }, 0.04);
  near(r.x, 0.04 - 0.4);
  near(r.y, 1 - 0.04);
  // A frame smaller than the reach cannot be asked to keep more than it has.
  const tiny = clampFrame({ x: -5, y: -5, w: 0.02, h: 0.02 }, 0.04);
  near(tiny.x, 0);
  near(tiny.y, 0);
});

test('fill frame snaps to the artboard and keeps the content', () => {
  const { frame, content } = fillFrame({ scale: 1.6, offsetX: 0.4, offsetY: 0 });
  assert.deepEqual(frame, { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(content, { scale: 1.6, offsetX: 0.4, offsetY: 0 });
});

test('shrinking a frame crops — the media does not move on screen', () => {
  const mw = 2000, mh = 1000;
  const prev = { frame: { ...FULL_FRAME }, content: { scale: 1.4, offsetX: 0.5, offsetY: 0 } };
  const before = contentRect(prev.frame, prev.content, W, H, mw, mh);
  const next = resizeFrameKeepingContent(prev, { x: 0.1, y: 0.2, w: 0.6, h: 0.5 }, W, H, mw, mh);
  nearRect(contentRect(next.frame, next.content, W, H, mw, mh), before, 1e-7);
});

test('growing a frame past the media pulls the media up to fill it', () => {
  // The other half of the invariant: a frame is never a window onto nothing.
  const mw = 2000, mh = 1000;
  const prev = { frame: { x: 0.3, y: 0.3, w: 0.2, h: 0.1 }, content: { ...DEFAULT_CONTENT } };
  const next = resizeFrameKeepingContent(prev, { x: 0, y: 0, w: 1, h: 1 }, W, H, mw, mh);
  const r = contentRect(next.frame, next.content, W, H, mw, mh);
  const f = frameRect(next.frame, W, H);
  assert.ok(r.w >= f.w - 1e-7 && r.h >= f.h - 1e-7, 'content must still cover the frame');
  assert.equal(next.content.scale, 1, 'and it should fill exactly, not overshoot');
});

test('a resize that changes nothing changes nothing', () => {
  const mw = 900, mh = 1600;
  const prev = { frame: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, content: { scale: 1.3, offsetX: -0.4, offsetY: 0.2 } };
  const next = resizeFrameKeepingContent(prev, prev.frame, W, H, mw, mh);
  nearRect(next.frame, prev.frame);
  near(next.content.scale, prev.content.scale, 1e-9);
  near(next.content.offsetX, prev.content.offsetX, 1e-9);
  near(next.content.offsetY, prev.content.offsetY, 1e-9);
});

test('media of unknown size degrades instead of producing NaN', () => {
  // Proxies are built before an image decodes; naturalWidth is 0 until then.
  const r = contentRect(FULL_FRAME, DEFAULT_CONTENT, W, H, 0, 0);
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Number.isFinite(r[k]), `${k} is not finite`);
  const { frame, content } = migrateToFrameContent({ imgFit: 'inset', imgInsetScale: 0.5 }, W, H, 0, 0);
  for (const v of [frame.x, frame.y, frame.w, frame.h, content.scale]) assert.ok(Number.isFinite(v));
});

test('contentFromRect is an exact inverse of contentRect', () => {
  // The write-back half of every media drag and scale. If this is not exact,
  // a gesture drifts a little on each commit — the failure mode that is
  // invisible in one drag and obvious after ten.
  const mw = 1500, mh = 900;
  const frames = [FULL_FRAME, { x: 0.1, y: 0.25, w: 0.5, h: 0.3 }, { x: -0.2, y: 0.4, w: 1.4, h: 0.6 }];
  for (const frame of frames) {
    for (const scale of [1, 1.7, 4]) {
      for (const offsetX of [-1, -0.3, 0, 0.85, 1]) {
        for (const offsetY of [-1, 0.2, 1]) {
          const content = clampContent({ scale, offsetX, offsetY });
          const rect = contentRect(frame, content, W, H, mw, mh);
          const back = contentFromRect(rect, frame, W, H, mw, mh);
          near(back.scale, content.scale, 1e-9);
          // An axis with no slack cannot carry an offset, so it round-trips to
          // 0 rather than to what went in. Assert the RECT round-trips, which
          // is the property that actually matters.
          nearRect(contentRect(frame, back, W, H, mw, mh), rect, 1e-7);
        }
      }
    }
  }
});

test('frameFromRect is an exact inverse of frameRect', () => {
  for (const frame of [{ x: 0.1, y: 0.25, w: 0.5, h: 0.3 }, { x: -0.02, y: 0.9, w: 0.4, h: 0.2 }]) {
    const back = frameFromRect(frameRect(frame, W, H), W, H);
    nearRect(back, frame, 1e-9);
  }
});

test('a huge inset stretch cannot strand the layer off-canvas', () => {
  // The reported bug, in the new units: the old inverse divided by
  // (extent - size), so a near-artboard-sized layer got a meaningless fraction
  // that became thousands of px once the size changed back. Here the position
  // is clamped in the same units it is stored in.
  const stretched = { x: -4000, y: -9000, w: W * 6, h: H * 6 };
  const frame = frameFromRect(stretched, W, H);
  assert.ok(frame.x + frame.w >= 0.04 - 1e-9, 'nothing grabbable left on the artboard');
  assert.ok(frame.x <= 1 - 0.04 + 1e-9);
  assert.ok(frame.y + frame.h >= 0.04 - 1e-9);
  assert.ok(frame.y <= 1 - 0.04 + 1e-9);
});

test('isFullFrame distinguishes a pan from a move', () => {
  assert.equal(isFullFrame(FULL_FRAME), true);
  assert.equal(isFullFrame(migrateToFrameContent({ imgFit: 'cover' }, W, H, 900, 900).frame), true);
  assert.equal(isFullFrame({ x: 0, y: 0, w: 0.999, h: 1 }), false);
});

test('every operation leaves the covering invariant true', () => {
  // A blunt sweep over the whole surface: whatever path a layer takes, the
  // content still covers the frame at the end of it.
  const mw = 1500, mh = 900;
  const cases = [];
  for (const imgFit of ['cover', 'inset']) {
    for (const f of [0, 0.5, 1]) {
      cases.push(migrateToFrameContent(
        { imgFit, imgFocusX: f, imgFocusY: 1 - f, imgCoverZoom: 1.2, imgInsetScale: 0.6 }, W, H, mw, mh));
    }
  }
  cases.push(fillFrame({ scale: 2, offsetX: 1, offsetY: -1 }));
  for (const c of [...cases]) {
    cases.push(resizeFrameKeepingContent(c, { x: 0.05, y: 0.4, w: 0.9, h: 0.25 }, W, H, mw, mh));
    cases.push(resizeFrameKeepingContent(c, { x: 0, y: 0, w: 2, h: 2 }, W, H, mw, mh));
  }
  for (const { frame, content } of cases) {
    const f = frameRect(frame, W, H);
    const r = contentRect(frame, content, W, H, mw, mh);
    assert.ok(r.w >= f.w - 1e-6 && r.h >= f.h - 1e-6, 'content stopped covering the frame');
    assert.ok(r.x <= f.x + 1e-6 && r.y <= f.y + 1e-6, 'content left a gap at the top-left');
    assert.ok(r.x + r.w >= f.x + f.w - 1e-6 && r.y + r.h >= f.y + f.h - 1e-6, 'gap at the bottom-right');
  }
});

// ── natural placement for newly loaded media ────────────────────────────
// New media used to arrive as a FULL frame regardless of its shape, so a
// landscape photo on a portrait artboard was instantly cropped to a slice of
// its middle. It now arrives fitted, so the first thing you see is the whole
// image at its real proportions.

test('newly loaded media is centred and preserves its aspect ratio', () => {
  const mw = 1600, mh = 900;
  const f = naturalFrame(W, H, mw, mh);
  near(f.x + f.w / 2, 0.5, 1e-9);
  near(f.y + f.h / 2, 0.5, 1e-9);
  // Aspect in PIXELS must match the media's, not in fraction units.
  near((f.w * W) / (f.h * H), mw / mh, 1e-9);
});

test('it contains rather than covers — neither axis exceeds the budget', () => {
  for (const [mw, mh] of [[1600, 900], [900, 1600], [1000, 1000], [4000, 500]]) {
    const f = naturalFrame(W, H, mw, mh, 0.72);
    assert.ok(f.w <= 0.72 + 1e-9, `width ${f.w} exceeded the budget`);
    assert.ok(f.h <= 0.72 + 1e-9, `height ${f.h} exceeded the budget`);
    // ...and one axis actually reaches it, or it would be needlessly small.
    assert.ok(Math.abs(f.w - 0.72) < 1e-9 || Math.abs(f.h - 0.72) < 1e-9,
      'neither axis hit the budget');
  }
});

test('a landscape photo on a portrait artboard becomes a centred band', () => {
  // The case that motivated this: previously cropped to a tall middle slice.
  const f = naturalFrame(W, H, 1920, 1080);
  near(f.w, 0.72, 1e-9);              // width-constrained
  assert.ok(f.h < f.w, 'should be wider than it is tall in fraction units');
  assert.ok(f.y > 0.3 && f.y < 0.5, 'sits around the vertical middle');
});

test('the frame is never full-bleed, so the media is always visibly a layer', () => {
  for (const [mw, mh] of [[1080, 1920], [1920, 1080], [500, 500]]) {
    assert.equal(isFullFrame(naturalFrame(W, H, mw, mh)), false);
  }
});

test('media of unknown size falls back to a full frame rather than NaN', () => {
  // Video dimensions are zero until metadata loads; a NaN frame would strand
  // the layer with unreachable handles.
  assert.deepEqual(naturalFrame(W, H, 0, 0), { x: 0, y: 0, w: 1, h: 1 });
  assert.deepEqual(naturalFrame(0, 0, 100, 100), { x: 0, y: 0, w: 1, h: 1 });
});

test('the content covers its natural frame exactly, with no crop', () => {
  const mw = 1600, mh = 900;
  const frame = naturalFrame(W, H, mw, mh);
  const r = contentRect(frame, DEFAULT_CONTENT, W, H, mw, mh);
  const f = frameRect(frame, W, H);
  near(r.w, f.w, 1e-6);
  near(r.h, f.h, 1e-6);
});

// ── fit frame to media ──────────────────────────────────────────────────
// Reported: once you start cropping it is very hard to get the frame back to
// fitting the image. There was no operation for it at all.

test('fitting reshapes the frame to the media aspect', () => {
  const mw = 1600, mh = 900;
  const cropped = { x: 0.1, y: 0.2, w: 0.3, h: 0.5 }; // nothing like 16:9
  const { frame } = fitFrameToMedia(cropped, W, H, mw, mh);
  near((frame.w * W) / (frame.h * H), mw / mh, 1e-6);
});

test('fitting preserves the centre, so the layer does not jump', () => {
  const cropped = { x: 0.1, y: 0.2, w: 0.3, h: 0.5 };
  const { frame } = fitFrameToMedia(cropped, W, H, 1600, 900);
  near(frame.x + frame.w / 2, cropped.x + cropped.w / 2, 1e-6);
  near(frame.y + frame.h / 2, cropped.y + cropped.h / 2, 1e-6);
});

test('fitting preserves area, so it changes shape without changing weight', () => {
  const cropped = { x: 0.1, y: 0.2, w: 0.3, h: 0.5 };
  const before = (cropped.w * W) * (cropped.h * H);
  const { frame } = fitFrameToMedia(cropped, W, H, 1600, 900);
  near((frame.w * W) * (frame.h * H), before, 1e-3);
});

test('fitting clears the crop, or the new frame would be re-cropped instantly', () => {
  const { content } = fitFrameToMedia({ x: 0.1, y: 0.2, w: 0.3, h: 0.5 }, W, H, 1600, 900);
  assert.deepEqual(content, { scale: 1, offsetX: 0, offsetY: 0 });
});

test('fitting an already-fitted frame is a no-op', () => {
  // Idempotent, so mashing the button cannot drift the layer.
  const mw = 1600, mh = 900;
  const once = fitFrameToMedia(naturalFrame(W, H, mw, mh), W, H, mw, mh);
  const twice = fitFrameToMedia(once.frame, W, H, mw, mh);
  nearRect(twice.frame, once.frame, 1e-6);
});

test('after fitting, the media covers the frame with nothing cropped away', () => {
  const mw = 900, mh = 1600;
  const { frame, content } = fitFrameToMedia({ x: 0, y: 0, w: 0.9, h: 0.2 }, W, H, mw, mh);
  const r = contentRect(frame, content, W, H, mw, mh);
  const f = frameRect(frame, W, H);
  near(r.w, f.w, 1e-6);
  near(r.h, f.h, 1e-6);
});

test('unknown media size leaves the frame alone rather than collapsing it', () => {
  const cropped = { x: 0.1, y: 0.2, w: 0.3, h: 0.5 };
  const { frame } = fitFrameToMedia(cropped, W, H, 0, 0);
  nearRect(frame, cropped);
});
