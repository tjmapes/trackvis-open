import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rectFromPhotoLayer, drawRectFromPhotoLayer, photoLayerFromRect, cropPhotoFrameFromRect, photoFrameFromRect, contentPhotoFromRect,
} from '../public/photo-rect-math.js';
import { MAX_FRAME, MAX_CONTENT_SCALE } from '../public/frame-content-math.js';

// Stage C step 3 rewrote this contract. photoLayerFromRect no longer returns
// imgFocus/imgInsetScale/imgCoverZoom — it returns a frame or a content
// transform, and which one depends on whether the layer fills the artboard
// rather than on an imgFit flag. The behavioural claims below are the same ones
// the old assertions made; only the vocabulary changed.

const coverLayer = () => ({ imgFit: 'cover', imgFocusX: 0.3, imgFocusY: 0.7, imgCoverZoom: 1.4, rotation: 12 });
const insetLayer = () => ({ imgFit: 'inset', imgFocusX: 0.5, imgFocusY: 0.5, imgInsetScale: 0.72, rotation: 0 });

test('the proxy box is the FRAME, even for a full-bleed layer', () => {
  // Regression guard. rectFromPhotoLayer used to return the MEDIA rect for a
  // full-frame layer, which made such a layer impossible to shrink: corners
  // scaled the content, and content floors at covering, so the only direction
  // available was bigger. Reported as "I can't resize this pexels video at all
  // except bigger".
  const layer = coverLayer();
  const r = rectFromPhotoLayer(layer, 1080, 1920, 4000, 3000);
  assert.equal(r.left, 0);
  assert.equal(r.top, 0);
  assert.equal(r.width, 1080);
  assert.equal(r.height, 1920);
  // The media still overhangs — that is the draw rect's job, not the box's.
  const d = drawRectFromPhotoLayer(layer, 1080, 1920, 4000, 3000);
  assert.ok(d.width > r.width, 'a covering photo must still overhang its frame');
});

test('a corner scale shrinks a full-bleed layer into a mask', () => {
  // The gesture that replaces the retired Inset pill.
  const layer = coverLayer();
  rectFromPhotoLayer(layer, 1080, 1920, 4000, 3000);
  const out = photoFrameFromRect(
    { left: 108, top: 192, width: 540, height: 960, angle: 0 },
    layer, 1080, 1920, 4000, 3000);
  assert.ok(Math.abs(out.frame.w - 0.5) < 1e-9);
  assert.ok(Math.abs(out.frame.h - 0.5) < 1e-9);
  assert.ok(Math.abs(out.frame.x - 0.1) < 1e-9);
});

test('a full-frame MOVE still pans the picture rather than the mask', () => {
  const layer = coverLayer();
  const r = rectFromPhotoLayer(layer, 1080, 1920, 4000, 3000);
  const back = photoLayerFromRect({ ...r, left: r.left - 50 }, layer, 1080, 1920, 4000, 3000);
  assert.equal(back.frame, undefined, 'the artboard-sized mask must not move');
  assert.ok(back.content, 'a full-frame drag pans the content');
});

test('an inset layer round-trips through the frame, leaving content alone', () => {
  const layer = insetLayer();
  const rect = rectFromPhotoLayer(layer, 1080, 1080, 2000, 2000);
  const back = photoLayerFromRect(rect, layer, 1080, 1080, 2000, 2000);
  assert.equal(back.content, undefined, 'the media must not jump inside its mask');
  for (const k of ['x', 'y', 'w', 'h']) {
    assert.ok(Math.abs(back.frame[k] - layer.frame[k]) < 1e-9, `${k}: ${back.frame[k]} vs ${layer.frame[k]}`);
  }
});

test('shrinking a full-frame layer clamps to covering, never below', () => {
  const layer = { imgFit: 'cover', imgFocusX: 0.5, imgFocusY: 0.5, imgCoverZoom: 1, rotation: 0 };
  const rect = rectFromPhotoLayer(layer, 1080, 1920, 4000, 3000);
  const shrunk = { ...rect, width: rect.width * 0.3, height: rect.height * 0.3 };
  const back = photoLayerFromRect(shrunk, layer, 1080, 1920, 4000, 3000);
  assert.ok(back.content.scale >= 1, `expected clamp to >= 1, got ${back.content.scale}`);
});

// ── writeback clamps ────────────────────────────────────────────────────
// A runaway corner drag must not store a size the app cannot draw. Under the old
// model the inset branch was unclamped and could exceed what its own slider
// could express, so the next slider touch snapped the photo. The frame model
// bounds the mask and the media with the same allowance.

test('a runaway drag cannot stretch the mask without bound', () => {
  const layer = insetLayer();
  rectFromPhotoLayer(layer, 1080, 1920, 1200, 675); // force migration
  const huge = photoLayerFromRect(
    { left: 0, top: 0, width: 1080 * 50, height: 1920 * 50, angle: 0 },
    layer, 1080, 1920, 1200, 675,
  );
  assert.equal(huge.frame.w, MAX_FRAME);
  assert.equal(huge.frame.h, MAX_FRAME);
});

test('the ceiling is high enough to cover, which is the point', () => {
  // Reported as "this pexels video is 16:9 and I can't make it wide enough to
  // cover the whole artboard". Structurally impossible now: covering the
  // artboard is a frame of exactly 1x1, and the ceiling is 4x that.
  assert.ok(MAX_FRAME >= 1);
  const layer = insetLayer();
  rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
  const filled = photoLayerFromRect(
    { left: 0, top: 0, width: 1080, height: 1920, angle: 0 },
    layer, 1080, 1920, 1200, 675,
  );
  assert.ok(Math.abs(filled.frame.w - 1) < 1e-9);
  assert.ok(Math.abs(filled.frame.h - 1) < 1e-9);
});

test('an in-range mask resize is stored exactly, not clamped', () => {
  const layer = insetLayer();
  rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
  const r = photoLayerFromRect(
    { left: 108, top: 192, width: 540, height: 480, angle: 0 },
    layer, 1080, 1920, 1200, 675,
  );
  assert.ok(Math.abs(r.frame.x - 0.1) < 1e-9);
  assert.ok(Math.abs(r.frame.w - 0.5) < 1e-9);
  assert.ok(Math.abs(r.frame.h - 0.25) < 1e-9);
});

test('content scale keeps its floor of 1 so a full-frame photo never gaps', () => {
  const layer = { imgFit: 'cover', imgCoverZoom: 1, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
  const r = photoLayerFromRect({ left: 0, top: 0, width: 10, height: 10, angle: 0 }, layer, 1080, 1920, 1200, 675);
  assert.equal(r.content.scale, 1);
});

test('content scale is bounded above so a runaway drag cannot explode the draw rect', () => {
  // The ceiling lives on the CROP-mode path now. photoLayerFromRect is purely a
  // move: on a full-frame layer it pans and deliberately preserves scale, so it
  // is no longer where a runaway scale could enter.
  const layer = { imgFit: 'cover', imgCoverZoom: 1, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
  const r = contentPhotoFromRect(
    { left: 0, top: 0, width: 500000, height: 281250, angle: 0 },
    layer, 1080, 1920, 1200, 675,
  );
  assert.equal(r.content.scale, MAX_CONTENT_SCALE);
});

test('a full-frame move pans by the drag delta, and says so', () => {
  // Regression guard for "I'm unable to drag the video around now". The box is
  // the frame, so a move hands back a frame-SIZED rect; deriving content from
  // it saw zero slack and produced zero offset. It must pan by the delta.
  const layer = { imgFit: 'cover', imgCoverZoom: 1, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  const box = rectFromPhotoLayer(layer, 1080, 1920, 1920, 1080);
  const out = photoLayerFromRect({ ...box, left: box.left - 200 }, layer, 1080, 1920, 1920, 1080);
  assert.ok(out.content, 'a full-frame drag must write content');
  assert.ok(out.content.offsetX < -1e-6, `expected a leftward pan, got ${out.content.offsetX}`);
  assert.equal(out.panned, true, 'the caller has to know to re-seat the proxy');
  assert.equal(out.content.scale, 1, 'a move must not rescale');
});

test('clamped writebacks still round-trip through rectFromPhotoLayer', () => {
  // The clamp must not break the forward/inverse pairing: feeding a clamped
  // value back must reproduce it exactly, or a gesture at the limit drifts.
  for (const make of [insetLayer, coverLayer]) {
    const layer = make();
    rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
    const written = photoFrameFromRect(
      { left: 0, top: 0, width: 999999, height: 999999, angle: 0 },
      layer, 1080, 1920, 1200, 675,
    );
    Object.assign(layer, written);
    const rect = rectFromPhotoLayer(layer, 1080, 1920, 1200, 675);
    const again = photoFrameFromRect(rect, layer, 1080, 1920, 1200, 675);
    for (const key of ['frame', 'content']) {
      if (!written[key]) continue;
      for (const k of Object.keys(written[key])) {
        assert.ok(Math.abs(again[key][k] - written[key][k]) < 1e-9,
          `${key}.${k}: ${again[key][k]} vs ${written[key][k]}`);
      }
    }
  }
});

test('a drag that asks to cover is no longer clamped short', () => {
  // Same claim as before, in frame units: a drag asking for the full artboard
  // gets it. The old model could not, because inset scale was a FIT and a flat
  // ceiling of 2.0 left a 16:9 video 705px short vertically. A frame states the
  // covered region directly, so "cover the artboard" is just w = h = 1 and
  // there is no aspect mismatch left to be short by.
  const ART_W = 1080, ART_H = 1920, MW = 1280, MH = 720;
  const layer = { imgFit: 'inset', imgInsetScale: 0.72, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH); // migrate
  const r = photoLayerFromRect(
    { left: 0, top: 0, width: ART_W, height: ART_H, angle: 0 },
    layer, ART_W, ART_H, MW, MH,
  );
  Object.assign(layer, r);
  const settled = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  assert.ok(settled.height >= ART_H - 1e-6, `height ${settled.height} still short of ${ART_H}`);
  assert.ok(settled.width >= ART_W - 1e-6, `width ${settled.width} still short of ${ART_W}`);
});

// ── crop (Stage C step 4) ───────────────────────────────────────────────
// Side handles resize the MASK and hold the media still, which is what makes it
// a crop rather than a scale. Corners scale the mask uniformly and leave the
// crop intact for free, because content.scale is measured in multiples of
// "covering the frame" and so means the same thing at any frame size.

test('a side drag crops: the media does not move on screen', () => {
  const ART_W = 1080, ART_H = 1920, MW = 1200, MH = 1200;
  const layer = { imgFit: 'inset', imgInsetScale: 0.72, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  const before = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  const drawnBefore = drawRectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);

  // Drag the right edge inward by 200px.
  const cropped = cropPhotoFrameFromRect(
    { left: before.left, top: before.top, width: before.width - 200, height: before.height, angle: 0 },
    layer, ART_W, ART_H, MW, MH,
  );
  Object.assign(layer, cropped);
  const drawnAfter = drawRectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);

  for (const k of ['left', 'top', 'width', 'height']) {
    assert.ok(Math.abs(drawnAfter[k] - drawnBefore[k]) < 1e-6,
      `media moved: ${k} ${drawnBefore[k]} -> ${drawnAfter[k]}`);
  }
  const frameAfter = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  assert.ok(Math.abs(frameAfter.width - (before.width - 200)) < 1e-6, 'the mask did not take the drag');
});

test('a crop that would expose the frame grows the media instead', () => {
  const ART_W = 1080, ART_H = 1920, MW = 1200, MH = 1200;
  const layer = { imgFit: 'inset', imgInsetScale: 0.4, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  const before = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  // Drag the bottom edge far down — well past what the media covers.
  const out = cropPhotoFrameFromRect(
    { left: before.left, top: before.top, width: before.width, height: before.height * 4, angle: 0 },
    layer, ART_W, ART_H, MW, MH,
  );
  Object.assign(layer, out);
  const f = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  const d = drawRectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  assert.ok(d.width >= f.width - 1e-6 && d.height >= f.height - 1e-6, 'a gap opened inside the mask');
});

test('a corner scale preserves the crop', () => {
  const ART_W = 1080, ART_H = 1920, MW = 1600, MH = 900;
  const layer = { imgFit: 'inset', imgInsetScale: 0.72, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  // Crop first, so there is a crop to preserve.
  const f0 = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  Object.assign(layer, cropPhotoFrameFromRect(
    { left: f0.left, top: f0.top, width: f0.width * 0.6, height: f0.height, angle: 0 },
    layer, ART_W, ART_H, MW, MH));
  const croppedContent = { ...layer.content };

  // Now a uniform corner scale, which goes through the ordinary path.
  const f1 = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  Object.assign(layer, photoLayerFromRect(
    { left: f1.left, top: f1.top, width: f1.width * 1.5, height: f1.height * 1.5, angle: 0 },
    layer, ART_W, ART_H, MW, MH));

  assert.ok(Math.abs(layer.content.scale - croppedContent.scale) < 1e-9, 'corner scaling changed the crop');
  assert.ok(Math.abs(layer.content.offsetX - croppedContent.offsetX) < 1e-9);
  const f2 = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  assert.ok(Math.abs(f2.width / f1.width - 1.5) < 1e-6, 'the mask did not scale');
});

test('a side handle crops a FULL-BLEED layer, dislodging it from the artboard', () => {
  // Reported as "it's like it's locked to fill artboard". The crop path was
  // gated on the frame not already being full, so a side drag on a background
  // fell through to the pan path — and panning is driven by the box's left
  // edge, which an mr drag does not move, so nothing happened at all.
  const ART_W = 1080, ART_H = 1920, MW = 1920, MH = 1080;
  const layer = { imgFit: 'cover', imgCoverZoom: 1, imgFocusX: 0.5, imgFocusY: 0.5, rotation: 0 };
  const box = rectFromPhotoLayer(layer, ART_W, ART_H, MW, MH);
  assert.equal(box.width, ART_W, 'precondition: starts full-bleed');

  // Drag the RIGHT edge inward: left edge unmoved, width reduced.
  const out = cropPhotoFrameFromRect(
    { left: box.left, top: box.top, width: box.width - 300, height: box.height, angle: 0 },
    layer, ART_W, ART_H, MW, MH,
  );
  assert.ok(out.frame, 'a side drag must write a frame');
  assert.ok(Math.abs(out.frame.w - (ART_W - 300) / ART_W) < 1e-9, 'the mask did not take the drag');
  assert.ok(Math.abs(out.frame.h - 1) < 1e-9, 'the other axis must be untouched');
  assert.ok(out.frame.w < 1, 'the layer is no longer full-bleed');
});
