import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  introStaggerMs,
  easedIntroProgress,
  layerIntroProgress,
  layerExitAlpha,
  introAnimTransform,
  ZOOM_INTRO_OVERSHOOT,
} from '../public/intro-timing-math.js';

test('introStaggerMs is a fifth of the intro duration', () => {
  assert.equal(introStaggerMs(1000), 200);
  assert.equal(introStaggerMs(600), 120);
});

test('easedIntroProgress: 0 before the window, 1 at/after the end', () => {
  assert.equal(easedIntroProgress(-100, 500), 0);
  assert.equal(easedIntroProgress(0, 500), 0);
  assert.equal(easedIntroProgress(500, 500), 1);
  assert.equal(easedIntroProgress(9999, 500), 1);
});

test('easedIntroProgress: monotonic and eased (front-loaded) in the middle', () => {
  const quarter = easedIntroProgress(125, 500);
  const half = easedIntroProgress(250, 500);
  const threeQ = easedIntroProgress(375, 500);
  assert.ok(quarter < half && half < threeQ, 'monotonic');
  assert.ok(half > 0.5, 'easeOutCubic is past halfway at the midpoint');
});

test('easedIntroProgress: a non-positive duration means "already done"', () => {
  assert.equal(easedIntroProgress(0, 0), 1);
  assert.equal(easedIntroProgress(10, undefined), 1);
});

test('layerIntroProgress: shared cascade staggers by slot', () => {
  const common = { nowMs: 1000, introStartMs: 1000, introDurationMs: 500 };
  // slot 0 starts now -> progress 0; slot 1 starts 100ms later -> still 0;
  // advance the clock past slot 1's start and it moves.
  assert.equal(layerIntroProgress({ ...common, staggerIndex: 0 }), 0);
  assert.equal(layerIntroProgress({ ...common, staggerIndex: 1 }), 0);
  assert.ok(
    layerIntroProgress({ ...common, nowMs: 1150, staggerIndex: 0 }) >
    layerIntroProgress({ ...common, nowMs: 1150, staggerIndex: 1 }),
    'a later slot is less far along at the same clock time',
  );
});

test('layerIntroProgress: lane-set startSec/duration ignores the stagger', () => {
  const p = layerIntroProgress({
    nowMs: 2000, introStartMs: 1000, introDurationMs: 500,
    staggerIndex: 9, layerStartSec: 0.5, layerDurationMs: 250,
  });
  // epoch 1000, +500ms start offset -> window opens at 1500, lasts 250,
  // clock 2000 is well past -> fully arrived.
  assert.equal(p, 1);
  assert.equal(
    layerIntroProgress({
      nowMs: 1500, introStartMs: 1000, introDurationMs: 500,
      staggerIndex: 9, layerStartSec: 0.5, layerDurationMs: 250,
    }),
    0,
    'exactly at its start offset -> 0',
  );
});

test('layerIntroProgress: an absolute late-loader start wins over the cascade', () => {
  const p = layerIntroProgress({
    nowMs: 5000, introStartMs: 1000, introDurationMs: 500,
    staggerIndex: 3, layerIntroStartMs: 4900,
  });
  assert.ok(p > 0 && p < 1, '100ms into a 500ms window');
});

test('layerExitAlpha: 1 until the exit, eased fall to 0', () => {
  assert.equal(layerExitAlpha(1.0, null), 1);
  assert.equal(layerExitAlpha(1.0, 2.0, 500), 1);
  assert.equal(layerExitAlpha(2.0, 2.0, 500), 1);
  assert.equal(layerExitAlpha(2.5, 2.0, 500), 0);
  const mid = layerExitAlpha(2.25, 2.0, 500);
  assert.ok(mid > 0 && mid < 1);
});

test('layerExitAlpha: zero-length exit is an instant cut', () => {
  assert.equal(layerExitAlpha(2.001, 2.0, 0), 0);
});

test('introAnimTransform: fade is identity, directions are signed, zoom overshoots', () => {
  assert.deepEqual(introAnimTransform(0.5, 'fade', 100, 70), { dx: 0, dy: 0, scale: 1 });
  assert.deepEqual(introAnimTransform(0, 'slide-left', 100, 70), { dx: 100, dy: 0, scale: 1 });
  assert.deepEqual(introAnimTransform(0, 'slide-right', 100, 70), { dx: -100, dy: 0, scale: 1 });
  assert.deepEqual(introAnimTransform(0, 'fade-up', 100, 70), { dx: 0, dy: 70, scale: 1 });
  assert.equal(introAnimTransform(0, 'zoom', 100, 70).scale, 1 + ZOOM_INTRO_OVERSHOOT);
  assert.deepEqual(introAnimTransform(1, 'slide-left', 100, 70), { dx: 0, dy: 0, scale: 1 });
});
