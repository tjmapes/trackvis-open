import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateIntroTiming } from '../public/intro-timing-migration.js';

// The one property that actually matters: a freshly migrated layer animates
// at exactly the time it already did. The formula here has to match the
// runtime's own (main.js:3534-3536, :3933-3944) exactly, or every existing
// scene and template visibly shifts the moment this ships.

test('the first layer in introOrder starts at 0', () => {
  const globals = { introOrder: ['text1', 'text2', 'text3'], introDurationMs: 2500 };
  const out = migrateIntroTiming({ text: 'hi' }, 'text1', globals);
  assert.equal(out.startSec, 0);
  assert.equal(out.durationMs, 2500);
});

test('matches the runtime formula: index * introDurationMs * 0.2, in seconds', () => {
  const globals = { introOrder: ['text1', 'text2', 'text3'], introDurationMs: 2500 };
  const out = migrateIntroTiming({}, 'text2', globals);
  // index 1 * 2500ms * 0.2 = 500ms = 0.5s
  assert.equal(out.startSec, 0.5);
  const out2 = migrateIntroTiming({}, 'text3', globals);
  // index 2 * 2500ms * 0.2 = 1000ms = 1.0s
  assert.equal(out2.startSec, 1.0);
});

test('a layer not present in introOrder defaults to index 0, matching getIntroStaggerIndex', () => {
  // main.js's own call sites do Math.max(0, getIntroStaggerIndex(id)), so an
  // id absent from the sequence (indexOf === -1) already behaves as index 0
  // today. The migration has to reproduce that, not invent a different
  // fallback that would move the layer on first load.
  const globals = { introOrder: ['text1', 'text3'], introDurationMs: 2500 };
  const out = migrateIntroTiming({}, 'text2', globals);
  assert.equal(out.startSec, 0);
});

test('is idempotent — a layer that already has startSec is returned unchanged', () => {
  const layer = { startSec: 3.7, durationMs: 900, text: 'already migrated' };
  const globals = { introOrder: ['text1'], introDurationMs: 2500 };
  const out = migrateIntroTiming(layer, 'text1', globals);
  assert.equal(out, layer, 'same reference — not even a shallow copy on the no-op path');
});

test('preserves every other field on the layer untouched', () => {
  const layer = { text: 'ARTIST', color: '#fff', size: 120, align: 'center' };
  const out = migrateIntroTiming(layer, 'text2', { introOrder: ['text1', 'text2'], introDurationMs: 2500 });
  assert.equal(out.text, 'ARTIST');
  assert.equal(out.color, '#fff');
  assert.equal(out.size, 120);
  assert.equal(out.align, 'center');
});

test('does not mutate the input layer', () => {
  const layer = { text: 'x' };
  migrateIntroTiming(layer, 'text1', { introOrder: ['text1'], introDurationMs: 2500 });
  assert.equal('startSec' in layer, false);
});

test('an EMPTY introOrder leaves the layer untouched rather than stamping index 0', () => {
  // Real bug, caught live: applySettingsObject can run this migration before
  // introOrder has been populated from layerOrder in the same restore pass
  // (a boot-timing race, not a "this layer has no stagger position" case).
  // Because the result is idempotent, treating an empty order as "index 0"
  // here would PERMANENTLY lock every layer to startSec 0 the instant this
  // ships — confirmed via a real save that had exactly that: every layer's
  // startSec stuck at 0 in localStorage after a boot race, immune to ever
  // self-correcting on a later, fully-formed call.
  const out = migrateIntroTiming({ text: 'hi' }, 'text1', { introOrder: [], introDurationMs: 2500 });
  assert.equal('startSec' in out, false);
  assert.equal(out.text, 'hi');
});

test('missing globals fall back sanely rather than throwing', () => {
  // No introOrder at all (undefined, not just empty) hits the same guard.
  const out = migrateIntroTiming({}, 'text1', {});
  assert.equal('startSec' in out, false);
});

test('handles a null/undefined layer without throwing', () => {
  assert.equal(migrateIntroTiming(null, 'text1', {}), null);
  assert.equal(migrateIntroTiming(undefined, 'text1', {}), undefined);
});

test('a longer introOrder from a many-layer template still lines up', () => {
  const globals = {
    introOrder: ['text1', 'text2', 'text3', 'text_a', 'text_b'],
    introDurationMs: 1200,
  };
  const out = migrateIntroTiming({}, 'text_b', globals);
  // index 4 * 1200ms * 0.2 = 960ms = 0.96s
  assert.equal(out.startSec, 0.96);
});
