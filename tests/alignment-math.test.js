import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAlignedRects, computeDistributedRects } from '../public/alignment-math.js';

// Two overlapping-ish rects of different size/position, so "aligned to the
// group's own extent" and "aligned to one member" would disagree if the
// implementation picked the wrong reference.
const TWO = [
  { left: 10, top: 20, width: 100, height: 50 },
  { left: 200, top: 300, width: 40, height: 200 },
];

test('align-left moves every rect to the group\'s minimum left edge', () => {
  const out = computeAlignedRects(TWO, 'align-left');
  assert.equal(out[0].left, 10);
  assert.equal(out[1].left, 10);
  // Vertical position untouched by a horizontal align.
  assert.equal(out[0].top, 20);
  assert.equal(out[1].top, 300);
});

test('align-right moves every rect flush to the group\'s maximum right edge', () => {
  const out = computeAlignedRects(TWO, 'align-right');
  const maxRight = 240; // rect 1: 200 + 40
  assert.equal(out[0].left, maxRight - 100);
  assert.equal(out[1].left, maxRight - 40);
});

test('align-h-center centres every rect on the group\'s horizontal midline', () => {
  const out = computeAlignedRects(TWO, 'align-h-center');
  const hCentre = (10 + 240) / 2; // (minLeft + maxRight) / 2
  assert.equal(out[0].left, hCentre - 100 / 2);
  assert.equal(out[1].left, hCentre - 40 / 2);
});

test('align-top moves every rect to the group\'s minimum top edge', () => {
  const out = computeAlignedRects(TWO, 'align-top');
  assert.equal(out[0].top, 20);
  assert.equal(out[1].top, 20);
});

test('align-bottom moves every rect flush to the group\'s maximum bottom edge', () => {
  const out = computeAlignedRects(TWO, 'align-bottom');
  const maxBottom = 500; // rect 1: 300 + 200
  assert.equal(out[0].top, maxBottom - 50);
  assert.equal(out[1].top, maxBottom - 200);
});

test('align-v-center centres every rect on the group\'s vertical midline', () => {
  const out = computeAlignedRects(TWO, 'align-v-center');
  const vCentre = (20 + 500) / 2; // (minTop + maxBottom) / 2
  assert.equal(out[0].top, vCentre - 50 / 2);
  assert.equal(out[1].top, vCentre - 200 / 2);
});

test('empty selection aligns to nothing, not an error', () => {
  assert.deepEqual(computeAlignedRects([], 'align-left'), []);
});

test('distribute-h leaves the first and last rects in place', () => {
  const three = [
    { left: 0, top: 0, width: 20, height: 10 },
    { left: 40, top: 0, width: 20, height: 10 },
    { left: 100, top: 0, width: 20, height: 10 },
  ];
  const out = computeDistributedRects(three, 'h');
  assert.equal(out[0].left, 0);
  assert.equal(out[2].left, 100);
});

test('distribute-h spaces middle rects for equal gaps, not equal centres', () => {
  // First: left 0, width 20 -> right edge 20. Last: left 100, width 20 -> left edge 100.
  // Edge-to-edge span between them is 100 - 20 = 80. Middle rect is width 10,
  // so the two gaps must split (80 - 10) = 70, i.e. 35 each. Its starting
  // position (50) only needs to sort as spatially between the two ends —
  // distribute sorts by current position, not input order — the exact value
  // is otherwise irrelevant since it gets fully recomputed.
  const three = [
    { left: 0, top: 5, width: 20, height: 10 },
    { left: 50, top: 5, width: 10, height: 10 },
    { left: 100, top: 5, width: 20, height: 10 },
  ];
  const out = computeDistributedRects(three, 'h');
  assert.equal(out[1].left, 20 + 35);
  // Vertical position untouched by a horizontal distribute.
  assert.equal(out[1].top, 5);
});

test('distribute-v mirrors distribute-h on the vertical axis', () => {
  const three = [
    { left: 5, top: 0, width: 10, height: 20 },
    { left: 5, top: 50, width: 10, height: 10 },
    { left: 5, top: 100, width: 10, height: 20 },
  ];
  const out = computeDistributedRects(three, 'v');
  assert.equal(out[1].top, 20 + 35);
  assert.equal(out[1].left, 5);
});

test('distribute with fewer than 3 rects leaves positions unchanged', () => {
  const two = [
    { left: 10, top: 20, width: 5, height: 5 },
    { left: 50, top: 60, width: 5, height: 5 },
  ];
  const out = computeDistributedRects(two, 'h');
  assert.equal(out[0].left, 10);
  assert.equal(out[0].top, 20);
  assert.equal(out[1].left, 50);
  assert.equal(out[1].top, 60);
});

test('distribute is order-independent — result keyed by position, not input index', () => {
  // Same three rects as the equal-gaps test but shuffled input order.
  const shuffled = [
    { left: 100, top: 5, width: 20, height: 10 }, // was last
    { left: 0, top: 5, width: 20, height: 10 },   // was first
    { left: 50, top: 5, width: 10, height: 10 },  // was middle
  ];
  const out = computeDistributedRects(shuffled, 'h');
  assert.equal(out[1].left, 0);   // first-by-position keeps its spot
  assert.equal(out[0].left, 100); // last-by-position keeps its spot
  assert.equal(out[2].left, 20 + 35); // middle gets the same computed gap
});
