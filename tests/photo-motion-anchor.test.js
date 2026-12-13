import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMotionToRect } from '../public/photo-rect-math.js';

// Reported: "Pulse and Bounce seem to bounce towards the top left of the photo
// or the artboard. I'd rather they do it to the center of the artboard."
//
// Both effects produce only a scale (see computePhotoMotion in
// visual-effects.js), so where they appear to zoom toward is decided entirely
// by the anchor applyMotionToRect scales about.

const ART_W = 1080;
const ART_H = 1920;
const still = { scale: 1, panX: 0, panY: 0 };
const pulse = s => ({ scale: s, panX: 0, panY: 0 });
const centre = r => ({ x: r.dx + r.dw / 2, y: r.dy + r.dh / 2 });

// The real numbers from the reported scene: a 3413x1920 cover photo on a
// 9:16 artboard at focusX 0.157, whose own centre sits at x≈1341 — well
// outside the 0..1080 the viewer can see.
function coverRect() {
  const dw = 3413.3333333333335;
  const dh = 1920;
  return { dx: (ART_W - dw) * 0.15665331642196728, dy: (ART_H - dh) * 0.5, dw, dh };
}

test('a scale of 1 is the identity, whichever anchor is used', () => {
  const r = coverRect();
  for (const args of [[], [ART_W / 2, ART_H / 2]]) {
    const out = applyMotionToRect(r, still, ...args);
    assert.equal(out.dx, r.dx);
    assert.equal(out.dy, r.dy);
    assert.equal(out.dw, r.dw);
    assert.equal(out.dh, r.dh);
  }
});

test('cover: scaling about the artboard centre holds the artboard centre still', () => {
  // The whole point. Whatever pixel is under the middle of the frame stays
  // under the middle of the frame, so a pulse breathes in place.
  const r = coverRect();
  for (const s of [1.035, 1.14, 0.97]) {
    const out = applyMotionToRect(r, pulse(s), ART_W / 2, ART_H / 2);
    // Where does the artboard-centre point land after the transform?
    const uAtCentre = (ART_W / 2 - r.dx) / r.dw;   // 0..1 across the photo
    const vAtCentre = (ART_H / 2 - r.dy) / r.dh;
    assert.ok(Math.abs(out.dx + uAtCentre * out.dw - ART_W / 2) < 1e-9);
    assert.ok(Math.abs(out.dy + vAtCentre * out.dh - ART_H / 2) < 1e-9);
  }
});

test('cover: the old rect-centre anchor visibly slid the image sideways', () => {
  // Pins the bug so it cannot come back. With the default anchor the photo's
  // own centre is what stays put, and on this scene that centre is ~800px
  // outside the artboard — so the visible image shifts.
  const r = coverRect();
  const out = applyMotionToRect(r, pulse(1.035));
  const uAtCentre = (ART_W / 2 - r.dx) / r.dw;
  const landed = out.dx + uAtCentre * out.dw;
  const drift = landed - ART_W / 2;
  assert.ok(Math.abs(drift) > 20, `expected visible drift, got ${drift}`);
  // and it drifts LEFT, because the rect centre is to the right of the frame
  assert.ok(drift < 0, `expected leftward drift, got ${drift}`);
  assert.ok(centre(r).x > ART_W, 'the rect centre really is outside the artboard');
});

test('inset: the default anchor keeps a framed photo pulsing in place', () => {
  // An inset photo IS the visible frame (getPhotoClipRect returns the rect
  // itself), so its own centre must not move — anchoring to the artboard
  // centre would slide the whole framed photo toward the middle.
  const r = { dx: 120, dy: 300, dw: 600, dh: 800 };
  const before = centre(r);
  for (const s of [1.07, 1.14]) {
    const after = centre(applyMotionToRect(r, pulse(s)));
    assert.ok(Math.abs(after.x - before.x) < 1e-9);
    assert.ok(Math.abs(after.y - before.y) < 1e-9);
  }
});

test('inset: anchoring an off-centre box to the artboard would move it — why we do not', () => {
  const r = { dx: 120, dy: 300, dw: 600, dh: 800 };
  const moved = centre(applyMotionToRect(r, pulse(1.14), ART_W / 2, ART_H / 2));
  assert.notEqual(moved.x, centre(r).x);
});

test('pan is applied on top of the scale, not scaled by it', () => {
  // Drift supplies panX/panY in artboard px; scaling them would make the
  // drift range depend on the pulse phase.
  const r = { dx: 0, dy: 0, dw: 1080, dh: 1920 };
  const out = applyMotionToRect(r, { scale: 2, panX: 50, panY: -30 }, 0, 0);
  assert.equal(out.dx, 50);
  assert.equal(out.dy, -30);
});

test('a centred cover photo behaves identically under both anchors', () => {
  // Sanity check that the change is a no-op for the symmetric case: when the
  // photo is centred, its centre already IS the artboard centre.
  const dw = 2000, dh = 3000;
  const r = { dx: (ART_W - dw) / 2, dy: (ART_H - dh) / 2, dw, dh };
  const a = applyMotionToRect(r, pulse(1.1));
  const b = applyMotionToRect(r, pulse(1.1), ART_W / 2, ART_H / 2);
  assert.ok(Math.abs(a.dx - b.dx) < 1e-9);
  assert.ok(Math.abs(a.dy - b.dy) < 1e-9);
});
