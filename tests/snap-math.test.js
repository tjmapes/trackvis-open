import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findSnapTargets, constrainToAxis } from '../public/snap-math.js';

// Deliberately large so its three lines (left/centre/right, same for top/
// centre/bottom) are far apart — 100, 350, 600 — and a moving rect crafted
// to be close to exactly one of them can't accidentally also land close to
// one of the other two. findSnapTargets compares ALL of the moving rect's
// three lines against ALL of the other rect's three lines (on purpose — an
// edge snapping flush against another edge, not just matching-type-to-
// matching-type, is a real and useful case, see the "closest of several"
// test below), so fixtures need real separation to test one case in isolation.
const OTHER = { left: 100, top: 100, width: 500, height: 500 };

test('snaps left edge to another rect\'s left edge within threshold', () => {
  const moving = { left: 96, top: 5000, width: 30, height: 30 };
  const out = findSnapTargets(moving, [OTHER], 8);
  assert.equal(out.x.guideAt, 100);
  assert.equal(out.x.delta, 4); // 96 + 4 = 100
  assert.equal(out.y, null, 'far away vertically, nothing to snap to');
});

test('snaps right edge to another rect\'s right edge', () => {
  const moving = { left: 572, top: 5000, width: 30, height: 30 }; // right edge 602
  const out = findSnapTargets(moving, [OTHER], 8);
  assert.equal(out.x.guideAt, 600);
  assert.equal(out.x.delta, -2); // 602 - 2 = 600
});

test('snaps centre to another rect\'s centre', () => {
  const moving = { left: 333, top: 5000, width: 30, height: 30 }; // centre 348
  const out = findSnapTargets(moving, [OTHER], 8);
  assert.equal(out.x.guideAt, 350);
  assert.equal(out.x.delta, 2); // centre 348 + 2 = 350
});

test('does not snap when nothing is within threshold', () => {
  const moving = { left: 5000, top: 5000, width: 30, height: 30 };
  const out = findSnapTargets(moving, [OTHER], 8);
  assert.equal(out.x, null);
  assert.equal(out.y, null);
});

test('x and y snap independently', () => {
  // Far on x, close on y (top edge near OTHER's top edge).
  const moving = { left: 5000, top: 97, width: 30, height: 30 };
  const out = findSnapTargets(moving, [OTHER], 8);
  assert.equal(out.x, null);
  assert.equal(out.y.guideAt, 100);
  assert.equal(out.y.delta, 3);
});

test('picks the closest of several candidates, not the first', () => {
  const near = { left: 60, top: 300, width: 20, height: 20 }; // right edge 80
  const far = { left: 100, top: 300, width: 50, height: 50 }; // left edge 100
  // moving left edge at 82: distance to `near`'s right edge (80) is 2,
  // distance to `far`'s left edge (100) is 18 (outside an 8px threshold) —
  // and no other pairing among the two candidates' three lines beats 2.
  const moving = { left: 82, top: 300, width: 30, height: 30 };
  const out = findSnapTargets(moving, [near, far], 8);
  assert.equal(out.x.guideAt, 80);
});

test('returns null on both axes with no other rects', () => {
  const moving = { left: 100, top: 100, width: 30, height: 30 };
  const out = findSnapTargets(moving, [], 8);
  assert.equal(out.x, null);
  assert.equal(out.y, null);
});

test('constrainToAxis locks top to start when the drag is more horizontal', () => {
  const start = { left: 100, top: 100 };
  const current = { left: 140, top: 110 }; // dx=40, dy=10
  const out = constrainToAxis(start, current);
  assert.equal(out.left, 140);
  assert.equal(out.top, 100);
});

test('constrainToAxis locks left to start when the drag is more vertical', () => {
  const start = { left: 100, top: 100 };
  const current = { left: 110, top: 140 }; // dx=10, dy=40
  const out = constrainToAxis(start, current);
  assert.equal(out.left, 100);
  assert.equal(out.top, 140);
});

test('constrainToAxis ties toward horizontal (dx === dy)', () => {
  const start = { left: 100, top: 100 };
  const current = { left: 125, top: 125 };
  const out = constrainToAxis(start, current);
  assert.equal(out.left, 125);
  assert.equal(out.top, 100);
});

test('constrainToAxis with no movement returns the start position on both axes', () => {
  const start = { left: 50, top: 50 };
  const out = constrainToAxis(start, { left: 50, top: 50 });
  assert.equal(out.left, 50);
  assert.equal(out.top, 50);
});
