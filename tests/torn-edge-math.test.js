import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  seededRand,
  buildTornEdgePoints,
  TORN_EDGE_FLUTTER_FPS_DEFAULT,
  TORN_EDGE_SPEED_MAX,
} from '../public/torn-edge-math.js';

test('seededRand is deterministic for a given seed', () => {
  const a = seededRand(12345);
  const b = seededRand(12345);
  const seqA = [a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b()];
  assert.deepEqual(seqA, seqB);
});

test('seededRand stays in [0, 1) and different seeds diverge', () => {
  const r = seededRand(999);
  for (let i = 0; i < 200; i++) {
    const v = r();
    assert.ok(v >= 0 && v < 1, `out of range: ${v}`);
  }
  assert.notEqual(seededRand(1)(), seededRand(2)());
});

test('buildTornEdgePoints returns 4 edges x 29 points', () => {
  assert.equal(buildTornEdgePoints(0, 0, 400, 300).length, 4 * 29);
});

test('the torn shape is stable for the same size + frame seed', () => {
  assert.deepEqual(
    buildTornEdgePoints(10, 20, 400, 300, 3),
    buildTornEdgePoints(10, 20, 400, 300, 3),
  );
});

test('a new frame seed produces a different shape', () => {
  assert.notDeepEqual(
    buildTornEdgePoints(0, 0, 400, 300, 0),
    buildTornEdgePoints(0, 0, 400, 300, 1),
  );
});

test('every point stays within the jitter bound of the box', () => {
  const x = 100, y = 50, w = 420, h = 260;
  const jitter = Math.min(w, h) * 0.028;
  for (const [px, py] of buildTornEdgePoints(x, y, w, h, 7)) {
    assert.ok(px >= x - jitter && px <= x + w + jitter, `x escaped: ${px}`);
    assert.ok(py >= y - jitter && py <= y + h + jitter, `y escaped: ${py}`);
  }
});

test('translating the box translates every point by the same offset', () => {
  const base = buildTornEdgePoints(0, 0, 400, 300, 2);
  const moved = buildTornEdgePoints(30, -15, 400, 300, 2);
  for (let i = 0; i < base.length; i++) {
    assert.ok(Math.abs((moved[i][0] - base[i][0]) - 30) < 1e-9);
    assert.ok(Math.abs((moved[i][1] - base[i][1]) - -15) < 1e-9);
  }
});

test('tuning constants keep their documented values', () => {
  assert.equal(TORN_EDGE_FLUTTER_FPS_DEFAULT, 6);
  assert.equal(TORN_EDGE_SPEED_MAX, 20);
});
