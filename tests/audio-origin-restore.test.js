import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySettingsObject, buildSettingsSnapshot } from '../public/settings-snapshot.js';

// `audioOrigin` records where the scene's audio came from — an uploaded file
// or a video layer. It is new, which makes the interesting cases the OLD ones:
// every save and template written before it existed has no such field and must
// keep behaving exactly as it did.
//
// These run against applySettingsObject with a stubbed ctx (the same approach
// as settings-restore-precedence.test.js) because the question is purely about
// what the restore does with a field, and a browser cannot answer that faster.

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
    C: {
      PHOTO_LAYER_DEFAULTS: { videoStart: 0, visible: true },
      LAYER_DEFAULTS: {}, IMAGE_LAYER_DEFAULTS: {},
      ratioMap: RATIO_MAP, GL_FX_OPTIONS: [],
    },
    photoLayers: {}, photoLayerIds: [], imageLayers: {}, imageLayerIds: [],
    textLayers: {}, layerIds: [], layerOrder: [], introOrder: [], ratioLayouts: {},
    logo: {}, bgImage: null, bgVideo: null, bgVideoUrl: null, bgVideoDisplayName: null,
    clipStart: 0, clipDuration: 10,
    audioOrigin: null,
    fns: new Proxy({}, { get: (t, k) => t[k] ?? (() => {}) }),
    ...initial,
  };
  return ctx;
}

// ── The compatibility guarantee ──────────────────────────────────────────────

test('a save with no audioOrigin leaves the field untouched', () => {
  // The load-bearing case: every template and every save written before this
  // feature. Writing a default here would be wrong in both directions —
  // inventing a source the scene never had, or clobbering one already set.
  const ctx = makeCtx({ audioOrigin: null });
  applySettingsObject({ clipStart: 3, clipDuration: 12 }, ctx);
  assert.equal(ctx.audioOrigin, null);
  assert.equal(ctx.clipStart, 3, 'the rest of the clip window still restores');
});

test('an old save does not disturb an audio source already in place', () => {
  const live = { kind: 'file', name: 'song.mp3' };
  const ctx = makeCtx({ audioOrigin: live });
  applySettingsObject({ clipStart: 1 }, ctx);
  assert.equal(ctx.audioOrigin, live, 'nothing in an old save should overwrite this');
});

test('a stored LAYER origin is restored', () => {
  const ctx = makeCtx();
  applySettingsObject({ audioOrigin: { kind: 'layer', layerId: 'photo_2', name: 'clip.mov' } }, ctx);
  assert.deepEqual(ctx.audioOrigin, { kind: 'layer', layerId: 'photo_2', name: 'clip.mov' });
});

test('a stored FILE origin is ignored on restore', () => {
  // File audio comes back through the session cache, which sets the origin
  // itself. Restoring it here would claim audio exists before it has been
  // decoded — and it is serialised as null anyway (see the snapshot test).
  const ctx = makeCtx({ audioOrigin: null });
  applySettingsObject({ audioOrigin: { kind: 'file', name: 'song.mp3' } }, ctx);
  assert.equal(ctx.audioOrigin, null);
});

test('a malformed origin is ignored rather than restored', () => {
  for (const bad of [{ kind: 'nonsense' }, {}, 'layer', 42, []]) {
    const ctx = makeCtx();
    applySettingsObject({ audioOrigin: bad }, ctx);
    assert.equal(ctx.audioOrigin, null, `restored junk: ${JSON.stringify(bad)}`);
  }
});

// ── What gets written ────────────────────────────────────────────────────────

const snapBase = {
  logo: {}, imageLayers: {}, photoLayers: {}, photoLayerIds: [], imageLayerIds: [],
  textLayers: {}, layerIds: [], layerOrder: [], introOrder: [], ratioLayouts: {},
};

test('only a layer origin is serialised; a file origin is dropped', () => {
  // A file's audio is already recoverable from the session cache, so storing
  // its name here would be a second source of truth that can go stale.
  const asLayer = buildSettingsSnapshot({ ...snapBase, audioOrigin: { kind: 'layer', layerId: 'photo_2', name: 'clip.mov' } });
  assert.deepEqual(asLayer.audioOrigin, { kind: 'layer', layerId: 'photo_2', name: 'clip.mov' });

  const asFile = buildSettingsSnapshot({ ...snapBase, audioOrigin: { kind: 'file', name: 'song.mp3' } });
  assert.equal(asFile.audioOrigin, null);

  const silent = buildSettingsSnapshot({ ...snapBase, audioOrigin: null });
  assert.equal(silent.audioOrigin, null);
});

test('a snapshot round-trips a layer origin back into a ctx', () => {
  const snap = buildSettingsSnapshot({ ...snapBase, audioOrigin: { kind: 'layer', layerId: 'photo_5', name: 'gig.mov' } });
  const ctx = makeCtx();
  applySettingsObject(JSON.parse(JSON.stringify(snap)), ctx);
  assert.deepEqual(ctx.audioOrigin, { kind: 'layer', layerId: 'photo_5', name: 'gig.mov' });
});
