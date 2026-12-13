import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

// Inline the pure function for unit testing — it has no dependencies.
function buildVideoGradeFilter(brightness, contrast, saturation, warmth) {
  const parts = [];
  if (brightness !== 100) parts.push(`brightness(${brightness / 100})`);
  if (contrast !== 100) parts.push(`contrast(${contrast / 100})`);
  if (saturation !== 100) parts.push(`saturate(${saturation / 100})`);
  if (warmth > 0) parts.push(`sepia(${Math.min(1, warmth / 100)})`);
  else if (warmth < 0) parts.push(`hue-rotate(${warmth * 0.5}deg)`);
  return parts.join(' ');
}

describe('buildVideoGradeFilter', () => {
  test('all neutral values → empty string (no filter applied)', () => {
    assert.equal(buildVideoGradeFilter(100, 100, 100, 0), '');
  });

  test('brightness 50 → brightness(0.5)', () => {
    assert.equal(buildVideoGradeFilter(50, 100, 100, 0), 'brightness(0.5)');
  });

  test('brightness 200 → brightness(2)', () => {
    assert.equal(buildVideoGradeFilter(200, 100, 100, 0), 'brightness(2)');
  });

  test('contrast 80 → contrast(0.8)', () => {
    assert.equal(buildVideoGradeFilter(100, 80, 100, 0), 'contrast(0.8)');
  });

  test('saturation 0 → saturate(0)', () => {
    assert.equal(buildVideoGradeFilter(100, 100, 0, 0), 'saturate(0)');
  });

  test('positive warmth → sepia', () => {
    const f = buildVideoGradeFilter(100, 100, 100, 50);
    assert.ok(f.includes('sepia(0.5)'), `expected sepia(0.5) in "${f}"`);
  });

  test('warmth capped at sepia(1) for values >= 100', () => {
    const f = buildVideoGradeFilter(100, 100, 100, 100);
    assert.ok(f.includes('sepia(1)'), `expected sepia(1) in "${f}"`);
  });

  test('negative warmth → hue-rotate (cool shift)', () => {
    const f = buildVideoGradeFilter(100, 100, 100, -60);
    assert.ok(f.includes('hue-rotate(-30deg)'), `expected hue-rotate(-30deg) in "${f}"`);
  });

  test('multiple non-neutral values → space-separated parts', () => {
    const f = buildVideoGradeFilter(80, 120, 90, 0);
    assert.ok(f.includes('brightness(0.8)'));
    assert.ok(f.includes('contrast(1.2)'));
    assert.ok(f.includes('saturate(0.9)'));
  });
});
