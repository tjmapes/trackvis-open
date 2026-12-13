import { test } from 'node:test';
import assert from 'node:assert/strict';
import { declaredTextLayerIds } from '../public/legacy-layer-ids.js';

const LEGACY = { tagline: 'text1', artist: 'text2', title: 'text3' };

test('an explicit layerIds list wins', () => {
  const s = { layerIds: ['text1', 'text_9'], textLayers: { text1: {}, text2: {}, text_9: {} } };
  assert.deepEqual(declaredTextLayerIds(s, LEGACY), ['text1', 'text_9']);
});

// The bug: lighthouse/space/lofi/jazz ship textLayers and no layerIds, so the
// previous scene's text layers survived the apply.
test('without layerIds, the textLayers keys are the list', () => {
  const s = { textLayers: { text1: {}, text_1785890547773: {} } };
  assert.deepEqual(declaredTextLayerIds(s, LEGACY), ['text1', 'text_1785890547773']);
});

test('legacy ids resolve to their current names', () => {
  const s = { textLayers: { tagline: {}, artist: {}, title: {} } };
  assert.deepEqual(declaredTextLayerIds(s, LEGACY), ['text1', 'text2', 'text3']);
});

test('a record carrying both the legacy and current id yields it once', () => {
  const s = { textLayers: { artist: {}, text2: {} } };
  assert.deepEqual(declaredTextLayerIds(s, LEGACY), ['text2']);
});

// Distinguishing "declares none" from "declares nothing" matters: the first
// should clear the text layers, the second must leave them alone.
test('a record declaring nothing returns null, not an empty list', () => {
  assert.equal(declaredTextLayerIds({}, LEGACY), null);
  assert.equal(declaredTextLayerIds(undefined, LEGACY), null);
  assert.equal(declaredTextLayerIds({ textLayers: null }, LEGACY), null);
});

test('an explicitly empty layerIds means no text layers', () => {
  assert.deepEqual(declaredTextLayerIds({ layerIds: [] }, LEGACY), []);
});

test('an empty textLayers object means no text layers', () => {
  assert.deepEqual(declaredTextLayerIds({ textLayers: {} }, LEGACY), []);
});

test('non-string entries in layerIds are dropped', () => {
  assert.deepEqual(declaredTextLayerIds({ layerIds: ['text1', null, 7] }, LEGACY), ['text1']);
});

test('order follows the record, and works without a legacy map', () => {
  const s = { textLayers: { z: {}, a: {}, m: {} } };
  assert.deepEqual(declaredTextLayerIds(s), ['z', 'a', 'm']);
});
