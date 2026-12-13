import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySettingsObject } from '../public/settings-snapshot.js';

// Undo/redo restores through the same applySettingsObject a cold page load
// and a template switch use — but those are rare, one-time events, and undo
// can fire every second of active editing. Without `preserveMedia`, every
// restore nulls out image/video elements and re-fetches them from
// IndexedDB/network, which is what made undo visibly flash and take the
// better part of a second. These tests pin the opt-in fix: reuse the
// already-decoded element when its identifying URL is unchanged, for the two
// layer types that actually have a stable URL to compare.

const IMAGE_LAYER_DEFAULTS = {
  x: 0.5, y: 0.5, scale: 0.7, opacity: 1.0, visible: true, imgUrl: null,
  isVideo: false, isLottie: false, blendMode: 'normal', rotation: 0, locked: false,
};
const PHOTO_LAYER_DEFAULTS = {
  imgFit: 'cover', bgVideoUrl: null, bgVideoDisplayName: null,
  visible: true, locked: false, opacity: 1.0, blendMode: 'normal',
};

const noopEl = {
  style: {}, value: '', checked: false, textContent: '',
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  appendChild() {}, remove() {}, setAttribute() {}, removeAttribute() {},
  addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
};
const el = () => ({ ...noopEl, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
globalThis.document = {
  querySelectorAll: () => [], querySelector: () => el(),
  getElementById: () => el(), createElement: () => el(),
  body: el(), documentElement: el(),
};
globalThis.window = globalThis;

const RATIO_MAP = { story: { cls: 'r-story', w: 1080, h: 1920 } };

function makeCtx(initial = {}) {
  const ctx = {
    C: { PHOTO_LAYER_DEFAULTS, LAYER_DEFAULTS: {}, IMAGE_LAYER_DEFAULTS, ratioMap: RATIO_MAP, GL_FX_OPTIONS: [] },
    photoLayers: {}, photoLayerIds: [], imageLayers: {}, imageLayerIds: [],
    textLayers: {}, layerIds: [], layerOrder: [], introOrder: [], ratioLayouts: {},
    logo: {}, bgImage: null, bgVideo: null, bgVideoUrl: null, bgVideoDisplayName: null,
    fns: new Proxy({}, { get: (t, k) => t[k] ?? (() => {}) }),
    ...initial,
  };
  Object.assign(ctx, PHOTO_LAYER_DEFAULTS);
  return ctx;
}

test('preserveMedia reuses an image-overlay element when the URL is unchanged', () => {
  const ctx = makeCtx({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { ...IMAGE_LAYER_DEFAULTS, imgUrl: 'https://cdn.example/skull.png', imgEl: { tag: 'live-element' } } },
  });
  applySettingsObject({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { imgUrl: 'https://cdn.example/skull.png' } },
  }, ctx, { preserveMedia: true });

  assert.equal(ctx.imageLayers.img1.imgEl, ctx.imageLayers.img1.imgEl, 'sanity');
  assert.deepEqual(ctx.imageLayers.img1.imgEl, { tag: 'live-element' }, 'the live element must be reused, not nulled');
});

test('preserveMedia does NOT reuse when the URL actually changed', () => {
  const ctx = makeCtx({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { ...IMAGE_LAYER_DEFAULTS, imgUrl: 'https://cdn.example/old.png', imgEl: { tag: 'stale-element' } } },
  });
  applySettingsObject({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { imgUrl: 'https://cdn.example/new.png' } },
  }, ctx, { preserveMedia: true });

  assert.equal(ctx.imageLayers.img1.imgEl, null, 'a real media swap must still go through the reload path');
});

test('without preserveMedia, the element is nulled even with an unchanged URL (existing cold-load behavior)', () => {
  const ctx = makeCtx({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { ...IMAGE_LAYER_DEFAULTS, imgUrl: 'https://cdn.example/skull.png', imgEl: { tag: 'live-element' } } },
  });
  applySettingsObject({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { imgUrl: 'https://cdn.example/skull.png' } },
  }, ctx); // no opts — cold-load/template-switch path, unchanged

  assert.equal(ctx.imageLayers.img1.imgEl, null, 'default behavior must be untouched');
});

test('preserveMedia reuses a secondary photo layer video when bgVideoUrl is unchanged', () => {
  const ctx = makeCtx({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayers: {
      photo: { ...PHOTO_LAYER_DEFAULTS },
      photo_2: { ...PHOTO_LAYER_DEFAULTS, bgVideoUrl: 'https://cdn.example/clip.mp4', _videoEl: { tag: 'live-video' } },
    },
  });
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: {
      photo_2: { bgVideoUrl: 'https://cdn.example/clip.mp4' },
    },
  }, ctx, { preserveMedia: true });

  assert.deepEqual(ctx.photoLayers.photo_2._videoEl, { tag: 'live-video' }, 'the live video element must be reused');
});

test('mediaToken reuses a static photo image with no URL to compare (the Pexels/upload case)', () => {
  // The case URL-comparison alone can never cover: a locally-uploaded or
  // Pexels-picked static photo has no stable identity field in the data
  // model at all, only an IndexedDB blob key. The token rides inside the
  // snapshot, so the pairing is part of the saved state itself.
  const ctx = makeCtx({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayers: {
      photo: { ...PHOTO_LAYER_DEFAULTS },
      photo_2: { ...PHOTO_LAYER_DEFAULTS, _imgEl: { tag: 'stale-ref-should-not-be-used' } },
    },
  });
  const liveImg = { tag: 'the-live-pexels-image' };
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: { photo_2: { mediaToken: 'm7' } },
  }, ctx, { preserveMedia: true, mediaByToken: new Map([['m7', { imgEl: liveImg, videoEl: null }]]) });

  assert.equal(ctx.photoLayers.photo_2._imgEl, liveImg, 'must resolve via the token, not by inference');
});

test('the token follows the SNAPSHOT, so undoing a media swap restores the old media', () => {
  // The bug this design replaced. Undo restored a snapshot taken before a
  // media swap, but paired it with whichever element happened to be live
  // when the capture ran — the NEW one. Result: layer data reverted while
  // the new image stayed on screen. Here the snapshot carries token m1 (the
  // pre-swap doodle) while the live layer holds the post-swap whirl, and the
  // restore must follow the snapshot.
  const doodle = { tag: 'doodle' };
  const whirl = { tag: 'whirl' };
  const ctx = makeCtx({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayers: {
      photo: { ...PHOTO_LAYER_DEFAULTS },
      photo_2: { ...PHOTO_LAYER_DEFAULTS, mediaToken: 'm2', _imgEl: whirl },
    },
  });
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: { photo_2: { mediaToken: 'm1' } }, // the pre-swap snapshot
  }, ctx, {
    preserveMedia: true,
    mediaByToken: new Map([['m1', { imgEl: doodle, videoEl: null }], ['m2', { imgEl: whirl, videoEl: null }]]),
  });

  assert.equal(ctx.photoLayers.photo_2._imgEl, doodle, 'undoing a swap must bring the OLD media back');
});

test('the token takes priority over prevLayer for image-overlay layers too', () => {
  const ctx = makeCtx({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { ...IMAGE_LAYER_DEFAULTS, imgUrl: 'https://cdn.example/a.png', imgEl: { tag: 'prev' } } },
  });
  const known = { tag: 'known-good' };
  applySettingsObject({
    imageLayerIds: ['img1'],
    imageLayers: { img1: { imgUrl: 'https://cdn.example/a.png', mediaToken: 'm3' } },
  }, ctx, { preserveMedia: true, mediaByToken: new Map([['m3', { imgEl: known, videoEl: null }]]) });

  assert.equal(ctx.imageLayers.img1.imgEl, known);
});

test('an unknown token (evicted, or a previous page load) falls back to reloading', () => {
  const ctx = makeCtx({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayers: {
      photo: { ...PHOTO_LAYER_DEFAULTS },
      photo_2: { ...PHOTO_LAYER_DEFAULTS, _imgEl: { tag: 'live' } },
    },
  });
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: { photo_2: { mediaToken: 'm-gone' } },
  }, ctx, { preserveMedia: true, mediaByToken: new Map() });

  assert.equal(ctx.photoLayers.photo_2._imgEl, null, 'safe fallback: reload rather than guess');
});

test('preserveMedia does not reuse a secondary photo video when the URL changed', () => {
  const ctx = makeCtx({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayers: {
      photo: { ...PHOTO_LAYER_DEFAULTS },
      photo_2: { ...PHOTO_LAYER_DEFAULTS, bgVideoUrl: 'https://cdn.example/old.mp4', _videoEl: { tag: 'stale-video' } },
    },
  });
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_2'],
    photoLayersData: {
      photo_2: { bgVideoUrl: 'https://cdn.example/new.mp4' },
    },
  }, ctx, { preserveMedia: true });

  assert.equal(ctx.photoLayers.photo_2._videoEl, null, 'a real video swap must still reload');
});
