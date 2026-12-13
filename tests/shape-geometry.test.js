import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  polygonPoints, starPoints, roundRectRadius, lineArrowheadPoints,
  defaultShape, SHAPE_KINDS, DEFAULT_SHAPE_PARAMS,
} from '../public/shape-geometry.js';

// ── polygonPoints ────────────────────────────────────────────────────────────

test('polygon has exactly `sides` points', () => {
  assert.equal(polygonPoints(3, 100, 100).length, 3);
  assert.equal(polygonPoints(12, 100, 100).length, 12);
});

test('polygon sides below 3 clamp to a triangle, not degenerate to a line/point', () => {
  // A 2-gon or 1-gon is not a shape a fill/stroke can render meaningfully.
  assert.equal(polygonPoints(2, 100, 100).length, 3);
  assert.equal(polygonPoints(0, 100, 100).length, 3);
});

test('polygon fits the SMALLER half-dimension, never overflowing a non-square box', () => {
  const pts = polygonPoints(4, 200, 100);
  const maxX = Math.max(...pts.map(p => p.x));
  const maxY = Math.max(...pts.map(p => p.y));
  assert.ok(maxX <= 200 && maxY <= 100, 'points stay inside the box');
});

test('polygon is centered in the box', () => {
  const pts = polygonPoints(6, 100, 100);
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  assert.ok(Math.abs(cx - 50) < 1e-9);
  assert.ok(Math.abs(cy - 50) < 1e-9);
});

// ── starPoints ───────────────────────────────────────────────────────────────

test('star has 2×points vertices, alternating outer/inner', () => {
  const pts = starPoints(5, 0.5, 100, 100);
  assert.equal(pts.length, 10);
});

test('star innerRatio at 0 does not throw or produce NaN (collapses inner vertices to center)', () => {
  const pts = starPoints(5, 0, 100, 100);
  const inner = pts.filter((_, i) => i % 2 === 1);
  inner.forEach(p => {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.ok(Math.abs(p.x - 50) < 1e-9 && Math.abs(p.y - 50) < 1e-9);
  });
});

test('star innerRatio at 1 does not throw (inner == outer radius)', () => {
  const pts = starPoints(5, 1, 100, 100);
  assert.equal(pts.length, 10);
  pts.forEach(p => assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y)));
});

test('star innerRatio outside 0-1 is clamped, not passed through raw', () => {
  const over = starPoints(5, 5, 100, 100);
  const under = starPoints(5, -3, 100, 100);
  assert.deepEqual(over, starPoints(5, 1, 100, 100));
  assert.deepEqual(under, starPoints(5, 0, 100, 100));
});

// ── roundRectRadius ──────────────────────────────────────────────────────────

test('roundRectRadius never exceeds half the short side, so ctx.roundRect cannot throw', () => {
  // wave-styles.js's own roundRect() helper exists because an over-large or
  // negative radius throws — this is the same clamp, applied before the
  // value ever reaches canvas.
  assert.equal(roundRectRadius(100, 40, 200), 20); // short side 40 -> max 20
  assert.equal(roundRectRadius(50, 200, 40), 10);  // 50% of half-short (20) = 10
});

test('roundRectRadius clamps a negative or >100 percent input', () => {
  assert.equal(roundRectRadius(-20, 100, 100), 0);
  assert.equal(roundRectRadius(1000, 100, 100), 50);
});

// ── lineArrowheadPoints ──────────────────────────────────────────────────────

test('arrowhead is 3 points with the tip AT the line end', () => {
  const pts = lineArrowheadPoints(0, 0, 100, 0, 20);
  assert.equal(pts.length, 3);
  assert.deepEqual(pts[0], { x: 100, y: 0 });
});

test('arrowhead does not throw or produce NaN when start and end coincide', () => {
  const pts = lineArrowheadPoints(50, 50, 50, 50, 20);
  pts.forEach(p => assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y)));
});

// ── defaultShape ─────────────────────────────────────────────────────────────

test('every SHAPE_KINDS entry has a working default', () => {
  SHAPE_KINDS.forEach(kind => {
    const s = defaultShape(kind);
    assert.equal(s.kind, kind);
    assert.ok(s.aspect > 0);
    assert.equal(s.fill, '#000000');
  });
});

test('line has no fill concept, so it defaults to a visible stroke instead of the zero-width default every other kind gets', () => {
  const line = defaultShape('line');
  assert.notEqual(line.stroke, 'none');
  assert.ok(line.strokeWidth > 0);
});

test('every non-line kind defaults to no stroke', () => {
  SHAPE_KINDS.filter(k => k !== 'line').forEach(kind => {
    assert.equal(defaultShape(kind).stroke, 'none');
  });
});

test('defaultShape of an unknown kind returns null rather than a malformed object', () => {
  assert.equal(defaultShape('not-a-real-kind'), null);
});

test('DEFAULT_SHAPE_PARAMS has no entries outside SHAPE_KINDS (no orphaned config)', () => {
  assert.deepEqual(Object.keys(DEFAULT_SHAPE_PARAMS).sort(), [...SHAPE_KINDS].sort());
});
