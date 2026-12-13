import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layersMissingAssets } from '../public/template-publish-check.js';

// Eleven published templates shipped visible layers with no image, because the
// publish skipped anything it could not serialise and succeeded anyway.
test('a visible declared layer with no asset is reported', () => {
  const s = { photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: { photo: { _templateAsset: 'x' }, photo_2: {} } };
  assert.deepEqual(layersMissingAssets(s, {}), ['photo_2']);
});

test('an asset in this publish covers the layer', () => {
  const s = { photoLayerIds: ['photo_2'], photoLayersData: { photo_2: {} } };
  assert.deepEqual(layersMissingAssets(s, { photo_2: 'data:image/webp;base64,AA' }), []);
});

test('an asset from a previous publish covers the layer', () => {
  const s = { photoLayerIds: ['photo_2'], photoLayersData: { photo_2: { _templateAsset: 'https://x' } } };
  assert.deepEqual(layersMissingAssets(s, {}), []);
});

// A hidden layer draws nothing, so it needs nothing.
test('hidden layers are not reported', () => {
  const s = { photoLayerIds: ['a'], photoLayersData: { a: { visible: false } } };
  assert.deepEqual(layersMissingAssets(s, {}), []);
});

// Video layers carry their source in settings rather than as an upload.
test('a video layer is not reported', () => {
  const s = { photoLayerIds: ['a'], photoLayersData: { a: { bgVideoUrl: 'https://v.mp4' } } };
  assert.deepEqual(layersMissingAssets(s, {}), []);
});

test('undeclared records are ignored — they are not applied anyway', () => {
  const s = { photoLayerIds: ['a'], photoLayersData: { a: { _templateAsset: 'x' }, ghost: {} } };
  assert.deepEqual(layersMissingAssets(s, {}), []);
});

test('without photoLayerIds every record counts', () => {
  const s = { photoLayersData: { a: {}, b: { _templateAsset: 'x' } } };
  assert.deepEqual(layersMissingAssets(s, {}), ['a']);
});

test('malformed input never throws', () => {
  for (const bad of [undefined, null, {}, { photoLayersData: null }]) {
    assert.deepEqual(layersMissingAssets(bad, {}), []);
  }
});

// The real shapes, from the rows that shipped broken.
test('reproduces the Tie Dye and Fire failures', () => {
  const tieDye = { photoLayerIds: ['photo', 'photo_1785795321484', 'photo_1785797910840', 'd', 'e', 'f'],
    photoLayersData: { photo: { visible: true }, photo_1785795321484: { visible: true },
      photo_1785797910840: { visible: true }, d: { _templateAsset: 'x' },
      e: { _templateAsset: 'y' }, f: { _templateAsset: 'z' } } };
  assert.deepEqual(layersMissingAssets(tieDye, {}),
    ['photo', 'photo_1785795321484', 'photo_1785797910840']);
});
