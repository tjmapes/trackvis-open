import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tick, EXTRA_STYLE_BASE, CENTRED_EXTRA_STYLES } from '../public/wave-extra.js';

// The decay clock is the part that can silently break exports: a trail that
// fades per FRAME falls at a different rate whenever render rate differs from
// playback, so the same scene exports differently every run.

test('the first frame has no elapsed time and resets', () => {
  const st = {};
  assert.deepEqual(tick(st, 10), { dt: 0, reset: true });
});

test('elapsed seconds come from the clock, not the frame count', () => {
  const st = {};
  tick(st, 10);
  assert.deepEqual(tick(st, 10.033), { dt: 10.033 - 10, reset: false });
  assert.deepEqual(tick(st, 10.1), { dt: 10.1 - 10.033, reset: false });
});

// A loop, a seek, or an export starting over.
test('a backwards jump resets rather than integrating a negative step', () => {
  const st = {};
  tick(st, 5);
  const r = tick(st, 0);
  assert.equal(r.reset, true);
  assert.equal(r.dt, 0);
});

// The editor renders on demand, so while paused the gap between frames is
// routinely much longer than a frame. Treating that as a reset wiped the
// history every time and Scan drew a single column — the reported bug.
test('a long gap clamps the step instead of resetting', () => {
  const st = {};
  tick(st, 1);
  const r = tick(st, 3);
  assert.equal(r.reset, false, 'a stall must not discard the trail');
  assert.equal(r.dt, 0.25, 'but it must not integrate two whole seconds either');
  const st2 = {};
  tick(st2, 1);
  assert.ok(Math.abs(tick(st2, 1.2).dt - 0.2) < 1e-9, 'a normal gap passes through');
});

test('state is per-style, so two styles cannot share a clock', () => {
  const a = {}, b = {};
  tick(a, 4); tick(b, 9);
  assert.equal(a._t, 4);
  assert.equal(b._t, 9);
});

test('every style declares a bar-count weight', () => {
  for (const k of ['peakhold', 'areapeak', 'comet', 'ghost', 'halo']) {
    assert.ok(EXTRA_STYLE_BASE[k] > 0, `${k} has no base`);
  }
});

// Anchoring a ring like a bar chart pushes it off centre.
test('halo is centred on its anchor, the rest sit above it', () => {
  assert.ok(CENTRED_EXTRA_STYLES.has('halo'));
  assert.ok(!CENTRED_EXTRA_STYLES.has('peakhold'));
});

