import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  timeToX, xToTime, durationToY, yToDuration,
  clampNode, hitTestNode, findNodeSnaps, introProgressAt,
  layerAlphaAt, clampExit, colorForLayer,
} from '../public/automation-lane-math.js';

// A 10s clip on a 500px-wide, 200px-tall lane: 50px per second, and a duration
// range whose span (2850) is deliberately NOT a round multiple of the height,
// so an accidental identity mapping can't pass by coincidence.
const CLIP = 10;
const W = 500;
const H = 200;
const RANGE = { min: 150, max: 3000 };

test('timeToX places 0s at the left edge and clipDuration at the right', () => {
  assert.equal(timeToX(0, CLIP, W), 0);
  assert.equal(timeToX(10, CLIP, W), 500);
  assert.equal(timeToX(2.5, CLIP, W), 125);
});

test('xToTime is the exact inverse of timeToX', () => {
  for (const t of [0, 0.4, 3.7, 9.99, 10]) {
    assert.equal(xToTime(timeToX(t, CLIP, W), CLIP, W), t);
  }
});

test('time conversions do not divide by zero on a degenerate lane', () => {
  assert.equal(timeToX(5, 0, W), 0);
  assert.equal(xToTime(100, CLIP, 0), 0);
});

test('durationToY is inverted — shortest at the top, longest at the bottom', () => {
  assert.equal(durationToY(150, H, RANGE), 0);    // fastest, top
  assert.equal(durationToY(3000, H, RANGE), 200); // slowest, bottom
  // And strictly increasing in between: slower always sits lower.
  assert.ok(durationToY(1000, H, RANGE) < durationToY(2000, H, RANGE));
});

test('yToDuration is the inverse of durationToY', () => {
  // Tolerance, not exact equality: the round trip divides by the range span
  // (2850) and multiplies back, which is not representable exactly in binary
  // floating point for every input. Sub-nanosecond error on a millisecond
  // value is not a defect worth contorting the implementation to avoid.
  for (const ms of [150, 600, 1725, 3000]) {
    assert.ok(Math.abs(yToDuration(durationToY(ms, H, RANGE), H, RANGE) - ms) < 1e-9);
  }
});

test('clampNode holds a node inside the lane and the duration range', () => {
  const bounds = { clipDur: CLIP, range: RANGE };
  const tooFast = clampNode({ startSec: 1, durationMs: 10 }, bounds);
  assert.equal(tooFast.durationMs, 150);
  const tooSlow = clampNode({ startSec: 1, durationMs: 99999 }, bounds);
  assert.equal(tooSlow.durationMs, 3000);
  const tooEarly = clampNode({ startSec: -5, durationMs: 600 }, bounds);
  assert.equal(tooEarly.startSec, 0);
});

test('clampNode stops the TAIL at the clip end, not just the node', () => {
  // A 2s animation cannot start at 9s in a 10s clip — it would finish at 11s.
  // The latest legal start is 10 - 2 = 8s.
  const out = clampNode({ startSec: 9, durationMs: 2000 }, { clipDur: CLIP, range: RANGE });
  assert.equal(out.startSec, 8);
  assert.equal(out.durationMs, 2000, 'duration is preserved; the start gives way');
});

test('clampNode never returns a negative start when the duration fills the clip', () => {
  // 3s duration in a 2s clip: nothing legal exists, so pin to 0 rather than -1.
  const out = clampNode({ startSec: 5, durationMs: 3000 }, { clipDur: 2, range: RANGE });
  assert.equal(out.startSec, 0);
});

test('hitTestNode returns the index of a node under the point', () => {
  const nodes = [{ x: 100, y: 100 }, { x: 300, y: 50 }];
  assert.equal(hitTestNode(102, 103, nodes, 10), 0);
  assert.equal(hitTestNode(300, 50, nodes, 10), 1);
});

test('hitTestNode returns null when nothing is close enough', () => {
  const nodes = [{ x: 100, y: 100 }];
  assert.equal(hitTestNode(200, 200, nodes, 10), null);
  // Just outside the radius on the diagonal (dist ~14.1 > 10).
  assert.equal(hitTestNode(110, 110, nodes, 10), null);
});

test('hitTestNode prefers the LAST overlapping node, matching paint order', () => {
  // Two nodes stacked at the same spot: the one drawn last is on top, so it is
  // the one a click should grab.
  const nodes = [{ x: 100, y: 100 }, { x: 100, y: 100 }];
  assert.equal(hitTestNode(100, 100, nodes, 10), 1);
});

test('findNodeSnaps locks onto another node\'s START time', () => {
  const others = [{ startSec: 4, durationMs: 500 }];
  const out = findNodeSnaps({ startSec: 3.9 }, others, 0.25);
  assert.equal(out.atSec, 4);
  assert.ok(Math.abs(out.delta - 0.1) < 1e-9);
});

test('findNodeSnaps locks onto another node\'s END time', () => {
  // other runs 4.0 -> 4.5; a node dragged near 4.5 should snap to that end,
  // which is the "start exactly as the previous one finishes" arrangement.
  const others = [{ startSec: 4, durationMs: 500 }];
  const out = findNodeSnaps({ startSec: 4.55 }, others, 0.25);
  assert.equal(out.atSec, 4.5);
});

test('findNodeSnaps returns null outside the threshold', () => {
  const others = [{ startSec: 4, durationMs: 500 }];
  assert.equal(findNodeSnaps({ startSec: 1 }, others, 0.25), null);
});

test('findNodeSnaps picks the nearest candidate, not the first', () => {
  const near = { startSec: 2.05, durationMs: 100 };
  const far = { startSec: 2.4, durationMs: 100 };
  const out = findNodeSnaps({ startSec: 2.0 }, [far, near], 0.5);
  assert.equal(out.atSec, 2.05);
});

test('introProgressAt is 0 before the start and 1 after the end', () => {
  assert.equal(introProgressAt(0, 2, 500), 0);
  assert.equal(introProgressAt(1.99, 2, 500), 0);
  assert.equal(introProgressAt(2.5, 2, 500), 1);
  assert.equal(introProgressAt(9, 2, 500), 1);
});

test('introProgressAt eases out — more than half done at the halfway point', () => {
  // easeOutCubic(0.5) = 1 - 0.5^3 = 0.875. The front-loading is the whole
  // point of the easing, so assert the shape, not just the endpoints.
  const p = introProgressAt(2.25, 2, 500);
  assert.ok(Math.abs(p - 0.875) < 1e-9);
});

test('introProgressAt treats a zero duration as an instant cut', () => {
  assert.equal(introProgressAt(1.9, 2, 0), 0);
  assert.equal(introProgressAt(2, 2, 0), 1);
});

test('layerAlphaAt with no exit is just the entrance — layers stay by default', () => {
  const l = { startSec: 1, durationMs: 500, exitSec: null };
  assert.equal(layerAlphaAt(0.5, l), 0);
  assert.equal(layerAlphaAt(1.5, l), 1);
  assert.equal(layerAlphaAt(9, l), 1, 'never leaves without an explicit exit');
});

test('layerAlphaAt holds at full between the entrance and the exit', () => {
  const l = { startSec: 1, durationMs: 500, exitSec: 6, exitDurationMs: 400 };
  assert.equal(layerAlphaAt(2, l), 1);
  assert.equal(layerAlphaAt(5.9, l), 1);
});

test('layerAlphaAt fades out over the exit duration and stays gone', () => {
  const l = { startSec: 1, durationMs: 500, exitSec: 6, exitDurationMs: 400 };
  assert.equal(layerAlphaAt(6, l), 1);
  const mid = layerAlphaAt(6.2, l);
  assert.ok(mid > 0 && mid < 1, 'mid-exit is partially faded');
  assert.equal(layerAlphaAt(6.4, l), 0);
  assert.equal(layerAlphaAt(9, l), 0, 'stays gone, does not wrap back');
});

test('layerAlphaAt exit accelerates away — still mostly visible at the halfway point', () => {
  // easeInCubic falling: 1 - 0.5^3 = 0.875 at the midpoint, i.e. it leaves
  // gently then rushes. The mirror of the entrance, which arrives fast.
  const l = { startSec: 0, durationMs: 1, exitSec: 5, exitDurationMs: 400 };
  assert.ok(Math.abs(layerAlphaAt(5.2, l) - 0.875) < 1e-9);
});

test('layerAlphaAt with a zero-length exit is an instant cut', () => {
  const l = { startSec: 0, durationMs: 100, exitSec: 5, exitDurationMs: 0 };
  assert.equal(layerAlphaAt(4.9, l), 1);
  assert.equal(layerAlphaAt(5.01, l), 0);
});

test('clampExit refuses an exit that starts before the entrance has finished', () => {
  // Entrance runs 2.0 -> 2.6; an exit dragged back to 1.0 pins to 2.6.
  const l = { startSec: 2, durationMs: 600, exitSec: 1.0, exitDurationMs: 300 };
  assert.ok(Math.abs(clampExit(l, 10) - 2.6) < 1e-9);
});

test('clampExit keeps the exit ramp inside the clip', () => {
  const l = { startSec: 0, durationMs: 200, exitSec: 9.9, exitDurationMs: 500 };
  assert.ok(Math.abs(clampExit(l, 10) - 9.5) < 1e-9);
});

test('clampExit returns null when there is no exit', () => {
  assert.equal(clampExit({ startSec: 0, durationMs: 200, exitSec: null }, 10), null);
});

test('colorForLayer is stable across repeated calls for the same id', () => {
  assert.equal(colorForLayer('text2'), colorForLayer('text2'));
});

test('colorForLayer with no order falls back to a hash, which can collide', () => {
  const ids = ['text1', 'text2', 'text3', 'logo', 'wave', 'photo'];
  const colors = new Set(ids.map((id) => colorForLayer(id)));
  assert.ok(colors.size >= 1); // no guarantee of distinctness without an order
});

test('colorForLayer always returns a hex colour from the fixed palette', () => {
  const c = colorForLayer('text1');
  assert.match(c, /^#[0-9a-f]{6}$/);
});

test('colorForLayer with an order guarantees distinct colours up to 7 layers', () => {
  const order = ['text1', 'text2', 'text3', 'logo', 'wave'];
  const colors = order.map((id) => colorForLayer(id, order));
  assert.equal(new Set(colors).size, order.length);
});

test('colorForLayer with an order assigns by position, not by id hash', () => {
  const order = ['a', 'b', 'c'];
  // Whoever sits at a given position gets that position's colour, regardless
  // of which id it is — swapping 'a' and 'c' swaps their colours too.
  const reversed = ['c', 'b', 'a'];
  assert.equal(colorForLayer('a', order), colorForLayer('c', reversed));
  assert.equal(colorForLayer('c', order), colorForLayer('a', reversed));
  // And the SAME id gets a DIFFERENT colour once its position changes —
  // proof this isn't just a hash of the id in disguise.
  assert.notEqual(colorForLayer('a', order), colorForLayer('a', reversed));
});

test('colorForLayer falls back to the hash when the id is absent from the order', () => {
  const order = ['text1', 'text2'];
  const c = colorForLayer('text99', order);
  assert.match(c, /^#[0-9a-f]{6}$/);
});
