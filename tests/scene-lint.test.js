import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintScene, summarize } from '../public/scene-lint.js';

const codes = (findings) => findings.map(f => f.code).sort();
const only = (findings, code) => findings.filter(f => f.code === code);

test('an empty or absent scene has nothing to report', () => {
  assert.deepEqual(lintScene(null), []);
  assert.deepEqual(lintScene({}), []);
  assert.deepEqual(lintScene({ photoLayerIds: [], imageLayerIds: [] }), []);
});

// The exact shape of the reported "Beatles - Abbey Road" row: eight photo
// layers, an empty asset_urls, three carrying a storage URL and four naming
// nothing at all.
test('a layer naming no media at all is an error', () => {
  const settings = {
    photoLayerIds: ['photo_a', 'photo_b'],
    photoLayersData: {
      photo_a: { _imgName: 'album art.jpg', _templateAsset: 'https://cdn/u/t/photo' },
      photo_b: { _imgName: 'album art.jpg' },
    },
  };
  const found = only(lintScene(settings), 'layer-without-source');
  assert.equal(found.length, 1);
  assert.equal(found[0].layerId, 'photo_b');
  assert.match(found[0].detail, /album art\.jpg/);
});

test('an asset_urls entry covers a layer that names nothing itself', () => {
  const settings = { photoLayerIds: ['photo_b'], photoLayersData: { photo_b: { _imgName: 'x' } } };
  assert.deepEqual(lintScene(settings, { assetUrls: { photo_b: 'https://cdn/u/t/photo_b' } }), []);
});

test('an icon layer needs no bytes and is never flagged', () => {
  const settings = {
    photoLayerIds: ['photo_i'],
    photoLayersData: { photo_i: { _imgName: 'Apple Music', iconFile: 'apple-music-icon.svg' } },
  };
  assert.deepEqual(lintScene(settings), []);
});

test('a proxied stock video and a lottie overlay are both sources', () => {
  const settings = {
    photoLayerIds: ['photo_v'],
    photoLayersData: { photo_v: { bgVideoUrl: '/pexels/video?url=https%3A%2F%2Fx%2Fy.mp4' } },
    imageLayerIds: ['ov_l'],
    imageLayers: { ov_l: { isLottie: true } },
  };
  assert.deepEqual(only(lintScene(settings), 'layer-without-source'), []);
});

// A blob: in an image field is rot; a blob: bgVideoUrl is the known
// video-doesn't-travel limitation, graded separately below.
test('a persisted blob: url in an image field is an error', () => {
  const settings = {
    photoLayerIds: ['photo_a'],
    photoLayersData: { photo_a: { _imgName: 'art.png', _imgSourceUrl: 'blob:https://app/abc' } },
    imageLayerIds: ['ov_a'],
    imageLayers: { ov_a: { imgDisplayName: 'cover.webp', imgUrl: 'blob:https://app/def' } },
  };
  const found = only(lintScene(settings), 'blob-url-persisted');
  assert.equal(found.length, 2);
  assert.deepEqual(found.map(f => f.layerId).sort(), ['ov_a', 'photo_a']);
});

test('a doubled cache-buster is an error', () => {
  const settings = {
    photoLayerIds: ['photo_a'],
    photoLayersData: { photo_a: { _templateAsset: 'https://cdn/u/t/photo?v=2&v=2' } },
  };
  const found = only(lintScene(settings), 'stacked-cache-version');
  assert.equal(found.length, 1);
  assert.equal(found[0].layerId, 'photo_a');
});

test('a single v= is fine', () => {
  const settings = {
    photoLayerIds: ['photo_a'],
    photoLayersData: { photo_a: { _templateAsset: 'https://cdn/u/t/photo?v=2' } },
  };
  assert.deepEqual(only(lintScene(settings), 'stacked-cache-version'), []);
});

test('layers sharing one source are reported once, ignoring the cache-buster', () => {
  const settings = {
    photoLayerIds: ['a', 'b', 'c'],
    photoLayersData: {
      a: { _templateAsset: 'https://cdn/u/t/photo' },
      b: { _templateAsset: 'https://cdn/u/t/photo?v=2' },
      c: { _templateAsset: 'https://cdn/u/t/other' },
    },
  };
  const found = only(lintScene(settings), 'duplicate-source');
  assert.equal(found.length, 1);
  assert.match(found[0].detail, /2 layers share one source \(a, b\)/);
});

test('a record for an undeclared layer is a ghost', () => {
  const settings = {
    photoLayerIds: ['a'],
    photoLayersData: { a: { _templateAsset: 'https://cdn/a' }, ghost: { _templateAsset: 'https://cdn/g' } },
  };
  const found = only(lintScene(settings), 'ghost-layer-record');
  assert.equal(found.length, 1);
  assert.equal(found[0].layerId, 'ghost');
});

test("the primary 'photo' slot is permanent and never a ghost", () => {
  const settings = { photoLayerIds: [], photoLayersData: { photo: {} } };
  assert.deepEqual(only(lintScene(settings), 'ghost-layer-record'), []);
});

test('layerOrder must describe exactly the layers that exist', () => {
  const settings = {
    photoLayerIds: ['a', 'b'],
    photoLayersData: { a: { _templateAsset: 'https://cdn/a' }, b: { _templateAsset: 'https://cdn/b' } },
    layerOrder: ['a', 'wave', 'vanished'],
  };
  const found = lintScene(settings);
  assert.deepEqual(only(found, 'orphan-order-id').map(f => f.layerId), ['vanished']);
  assert.deepEqual(only(found, 'layer-outside-stack').map(f => f.layerId), ['b']);
});

test('a scene with no layerOrder at all is not reported as unstacked', () => {
  const settings = {
    photoLayerIds: ['a'],
    photoLayersData: { a: { _templateAsset: 'https://cdn/a' } },
  };
  assert.deepEqual(only(lintScene(settings), 'layer-outside-stack'), []);
});

test('an uploaded asset belonging to no layer is informational', () => {
  const settings = { photoLayerIds: ['a'], photoLayersData: { a: { _templateAsset: 'https://cdn/a' } } };
  const found = only(lintScene(settings, { assetUrls: { gone: 'https://cdn/gone' } }), 'unused-asset-url');
  assert.equal(found.length, 1);
  assert.equal(found[0].severity, 'info');
});

test('a declared layer with no record is an error', () => {
  const found = only(lintScene({ photoLayerIds: ['missing'], photoLayersData: {} }), 'layer-without-data');
  assert.equal(found.length, 1);
});

test('summarize counts by severity', () => {
  const settings = {
    photoLayerIds: ['a', 'b'],
    photoLayersData: { a: {}, b: { _imgName: 'x.png', imgUrl: 'blob:https://app/x' } },
  };
  const s = summarize(lintScene(settings));
  assert.equal(s.error, 2); // b names a file, has no source, and stored a blob url
  assert.equal(s.warn, 1);  // a is an empty slot
});

test('a clean scene reports nothing', () => {
  const settings = {
    photoLayerIds: ['photo_a', 'photo_v'],
    photoLayersData: {
      photo_a: { _imgName: 'art', _templateAsset: 'https://cdn/u/t/a?v=2' },
      photo_v: { bgVideoUrl: '/pexels/video?url=https%3A%2F%2Fx%2Fy.mp4' },
    },
    imageLayerIds: ['ov'],
    imageLayers: { ov: { imgDisplayName: 'logo', imgUrl: 'https://cdn/logo.png' } },
    layerOrder: ['photo_a', 'photo_v', 'ov', 'wave'],
  };
  assert.deepEqual(codes(lintScene(settings)), []);
});

// Every published template tripped these two before the `known` set learned
// about them, which is the failure mode that makes a linter worthless.
test('text layers declared only by textLayers keys are not orphans', () => {
  const settings = {
    textLayers: { text1: { text: 'a' }, text2: { text: 'b' } },
    layerOrder: ['text1', 'text2', 'wave', 'photo'],
  };
  assert.deepEqual(only(lintScene(settings), 'orphan-order-id'), []);
});

test('photo, wave and the legacy logo are permanent slots', () => {
  const settings = { layerOrder: ['photo', 'wave', 'logo'] };
  assert.deepEqual(only(lintScene(settings), 'orphan-order-id'), []);
});

test('a scene with no ids array treats the lookup as the list', () => {
  const settings = {
    photoLayersData: { photo: { _templateAsset: 'https://cdn/p' } },
    imageLayers: { logo: { imgUrl: 'https://cdn/logo.png' } },
  };
  assert.deepEqual(only(lintScene(settings), 'ghost-layer-record'), []);
});

test('but a declared list still makes undeclared records ghosts', () => {
  const settings = {
    imageLayerIds: ['ov'],
    imageLayers: { ov: { imgUrl: 'https://cdn/a.png' }, stale: { imgUrl: 'https://cdn/b.png' } },
  };
  assert.deepEqual(only(lintScene(settings), 'ghost-layer-record').map(f => f.layerId), ['stale']);
});

// The severity split that keeps the report readable: a filename is the
// evidence that media was once on this layer.
test('a named layer with no source is lost work; an unnamed one is an empty slot', () => {
  const settings = {
    photoLayerIds: ['named', 'blank'],
    photoLayersData: { named: { _imgName: 'album art.jpg' }, blank: {} },
  };
  const found = lintScene(settings);
  assert.deepEqual(only(found, 'layer-without-source').map(f => f.layerId), ['named']);
  assert.deepEqual(only(found, 'empty-layer').map(f => f.layerId), ['blank']);
  assert.equal(only(found, 'empty-layer')[0].severity, 'warn');
});

test('an overlay named by imgDisplayName counts as named', () => {
  const settings = { imageLayerIds: ['ov'], imageLayers: { ov: { imgDisplayName: 'cover.webp' } } };
  assert.deepEqual(only(lintScene(settings), 'layer-without-source').map(f => f.layerId), ['ov']);
});

// Pinning the recipe the Pexels backfill reads (scripts/repair-pexels-layers.mjs).
// A stock layer is named for its photo id, so a broken one can be refetched
// without the user having anything left on their device.
test('a pexels layer name still identifies its photo when the media is gone', () => {
  const settings = {
    photoLayerIds: ['p'],
    photoLayersData: { p: { _imgName: 'Pexels · 285437' } },
  };
  const found = only(lintScene(settings), 'layer-without-source');
  assert.equal(found.length, 1);
  assert.match(found[0].detail, /Pexels · 285437/);
});

// This one guards a regression I nearly shipped: gating saves on lint errors
// would have blocked every scene with a locally-uploaded video background,
// which the app supports and warns about on its own.
test('a locally-uploaded video is a warning, not lost media', () => {
  const settings = {
    photoLayerIds: ['photo'],
    photoLayersData: { photo: { _imgName: 'clip.mp4', bgVideoUrl: 'blob:https://app/abc' } },
  };
  const found = lintScene(settings);
  assert.deepEqual(only(found, 'layer-without-source'), []);
  assert.deepEqual(only(found, 'blob-url-persisted'), []);
  assert.equal(only(found, 'video-local-only').length, 1);
  assert.equal(only(found, 'video-local-only')[0].severity, 'warn');
});

test('a blob url in an IMAGE field is still an error', () => {
  const settings = {
    imageLayerIds: ['ov'],
    imageLayers: { ov: { imgDisplayName: 'cover.webp', imgUrl: 'blob:https://app/abc' } },
  };
  assert.equal(only(lintScene(settings), 'blob-url-persisted').length, 1);
});
