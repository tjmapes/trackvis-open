import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySettingsObject } from '../public/settings-snapshot.js';

// Stage C step 1, slice 5: the SAVED LAYER is authoritative on restore, and the
// module globals are derived from it — the reverse of how it used to work.
//
// It used to be right for the globals to win: the renderer read them. The draw
// path now reads photoLayers.photo (slices 4a-4c), so letting globals override
// the saved layer restores a scene from data nothing consults — and spreads a
// failed-to-load global (imgIntroAnimate has no `??` fallback in applySettings)
// over a perfectly good saved value as `undefined`.
//
// The fallback still matters: older saves and templates carry the flat globals
// and no photoLayersData.photo at all.

const PHOTO_LAYER_DEFAULTS = {
  imgFit: 'cover', imgInsetScale: 0.72, imgCoverZoom: 1,
  imgFocusX: 0.5, imgFocusY: 0.5,
  imgMotion: 'off', imgDriftSpeed: 1.0, imgReactAudio: false, imgReactIntensity: 50,
  imgTexture: 'off', imgPixelBlock: 12, fx: null,
  exposure: 0, brightness: 100, contrast: 100, saturation: 100, warmth: 0,
  insetBgMode: 'color', insetBgOpacity: 0.42, insetBgBlur: 0,
  insetBgExposure: -18, insetBgContrast: 88, insetBgSaturation: 75, insetBgWarmth: 0,
  insetBgFocusX: 0.5, insetBgFocusY: 0.5,
  imgIntroAnimate: true, imgAnimStyle: 'fade',
  imgRotation: 0, visible: true, locked: false,
  bgVideoUrl: null, bgVideoDisplayName: null,
  opacity: 1.0, blendMode: 'normal',
  _introStartMs: null,
};

// applySettingsObject touches the DOM (ratio pills, panels) and swallows any
// throw into a console.warn, so a missing stub shows up as "the test asserts
// nothing happened" rather than an error. Stub broadly and assert on the ctx.
const noopEl = {
  style: {}, value: '', checked: false, textContent: '',
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
  appendChild() {}, remove() {}, setAttribute() {}, removeAttribute() {},
  addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
};
const el = () => ({ ...noopEl, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
globalThis.document = {
  // Elements are returned rather than null: the restore path assigns to
  // `.value`/`.checked` without null-guarding, and a null would abort the whole
  // function into its catch — showing up as "nothing happened" rather than an
  // error, since applySettingsObject swallows throws into a console.warn.
  querySelectorAll: () => [], querySelector: () => el(),
  getElementById: () => el(), createElement: () => el(),
  body: el(), documentElement: el(),
};
globalThis.window = globalThis;

const RATIO_MAP = {
  square: { cls: 'r-square', w: 1080, h: 1080 },
  portrait: { cls: 'r-portrait', w: 1080, h: 1350 },
  story: { cls: 'r-story', w: 1080, h: 1920 },
};

function makeCtx() {
  let globalsSyncedFromLayer = 0;
  const ctx = {
    C: { PHOTO_LAYER_DEFAULTS, LAYER_DEFAULTS: {}, IMAGE_LAYER_DEFAULTS: {}, ratioMap: RATIO_MAP, GL_FX_OPTIONS: [] },
    photoLayers: {}, photoLayerIds: [], imageLayers: {}, imageLayerIds: [],
    textLayers: {}, layerIds: [], layerOrder: [], introOrder: [], ratioLayouts: {},
    logo: {}, bgImage: null, bgVideo: null, bgVideoUrl: null, bgVideoDisplayName: null,
    fns: new Proxy({
      // The call under test: the layer is authoritative, so the globals are
      // pushed out FROM it rather than pulled in.
      syncPrimaryPhotoGlobalsFromLayer: () => { globalsSyncedFromLayer++; },
    }, { get: (t, k) => t[k] ?? (() => {}) }),
  };
  // every global the restore path touches, at its default
  Object.assign(ctx, PHOTO_LAYER_DEFAULTS);
  return { ctx, counts: () => ({ globalsSyncedFromLayer }) };
}

test('a saved primary layer wins over the flat globals', () => {
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    // flat globals say one thing…
    imgWarmth: 10, imgContrast: 110, imgFit: 'cover',
    // …the saved layer says another. The layer must win.
    photoLayersData: { photo: { imgWarmth: 42, imgContrast: 101, imgFit: 'inset', fx: { effect: 'sinewave' } } },
  }, ctx);

  const P = ctx.photoLayers.photo;
  // Canonical names: the save carries the legacy imgWarmth/imgContrast and the
  // restore migrates them (Stage C step 2). imgFit is deliberately NOT migrated
  // — step 3 deletes it — so it stays under its old name.
  assert.equal(P.warmth, 42);
  assert.equal(P.contrast, 101);
  assert.equal(P.imgFit, 'inset');
  // fx is the field whose loss was originally reported — it only exists on the
  // layer, so it must survive.
  assert.deepEqual(P.fx, { effect: 'sinewave' });
});

test('the globals are derived from the layer, not the reverse', () => {
  const { ctx, counts } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    photoLayersData: { photo: { imgWarmth: 42 } },
  }, ctx);
  assert.equal(counts().globalsSyncedFromLayer, 1);
});

test('a legacy-vocabulary save is migrated to canonical names', () => {
  // The whole point of step 2: an old save names grading imgWarmth/imgContrast,
  // and the layer must come back with warmth/contrast so one vocabulary reaches
  // the renderer.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    photoLayersData: { photo: { imgWarmth: 42, imgContrast: 101, imgExposure: -7 } },
  }, ctx);
  const P = ctx.photoLayers.photo;
  assert.equal(P.warmth, 42);
  assert.equal(P.contrast, 101);
  assert.equal(P.exposure, -7);
  assert.equal(P.imgWarmth, undefined, 'the legacy key must not survive on the layer');
});

test('a legacy save with no photoLayersData still restores from the globals', () => {
  // Older saves and templates describe the scene ONLY in flat fields. Dropping
  // the fallback would restore them as blank defaults.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    imgWarmth: 33, imgContrast: 120, imgFit: 'inset', imgInsetScale: 0.5,
    // no photoLayersData at all
  }, ctx);

  const P = ctx.photoLayers.photo;
  // Canonical: the flat legacy fields are migrated on the way in, exactly like
  // photoLayersData is. Before that, they landed on the layer under their old
  // names and the renderer's canonical fields stayed at defaults — so a
  // template's grading silently did nothing.
  assert.equal(P.warmth, 33);
  assert.equal(P.contrast, 120);
  assert.equal(P.imgWarmth, undefined, 'legacy key must not survive on the layer');
  // imgFit/imgInsetScale are NOT migrated — step 3 deletes them.
  assert.equal(P.imgFit, 'inset');
  assert.equal(P.imgInsetScale, 0.5);
});

test('an empty photoLayersData.photo is treated as absent', () => {
  // `{}` carries no description of the scene, so the globals are still the only
  // source — otherwise the layer would come back as bare defaults.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    imgWarmth: 33, imgFit: 'inset',
    photoLayersData: { photo: {} },
  }, ctx);
  assert.equal(ctx.photoLayers.photo.warmth, 33);
  assert.equal(ctx.photoLayers.photo.imgFit, 'inset');
});

test('runtime handles never come from persisted data', () => {
  // A stale _imgEl/_gradeCache from a save would point at a released object.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    photoLayersData: { photo: { imgWarmth: 42, _imgEl: 'STALE', _gradeCache: 'STALE', _videoFrameCanvas: 'STALE' } },
  }, ctx);
  const P = ctx.photoLayers.photo;
  assert.notEqual(P._imgEl, 'STALE');
  assert.notEqual(P._gradeCache, 'STALE');
  assert.notEqual(P._videoFrameCanvas, 'STALE');
  assert.deepEqual(P._gradeCache, { key: '', canvas: null });
});

test('a secondary photo layer never restores a stale _introStartMs', () => {
  // _introStartMs is a performance.now()-relative timestamp (see
  // getLayerIntroProgress in main.js) — meaningless the instant the page
  // reloads, since that clock's epoch resets to 0. The primary layer's own
  // restore already strips every `_`-prefixed field; this is the same bug
  // for secondary photo/video layers, found live: a saved secondary layer
  // carrying an old _introStartMs made its intro progress permanently
  // negative-elapsed (clamped to 0) for an entire play session — invisible
  // the whole clip, only reappearing once playback stopped and the idle
  // "always full opacity" path took over.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo', 'photo_1'],
    photoLayersData: {
      photo: {},
      photo_1: { imgWarmth: 10, _introStartMs: 121864, _gradeCache: 'STALE' },
    },
  }, ctx);
  const P1 = ctx.photoLayers.photo_1;
  assert.equal(P1._introStartMs, null);
  assert.notEqual(P1._gradeCache, 'STALE');
});

test('a saved hidden primary layer stays hidden', () => {
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo'],
    photoLayersData: { photo: { visible: false } },
  }, ctx);
  assert.equal(ctx.photoLayers.photo.visible, false);
});

test('defaults fill anything neither source mentions', () => {
  const { ctx } = makeCtx();
  applySettingsObject({ photoLayerIds: ['photo'], photoLayersData: { photo: { imgWarmth: 42 } } }, ctx);
  assert.equal(ctx.photoLayers.photo.imgPixelBlock, PHOTO_LAYER_DEFAULTS.imgPixelBlock);
  assert.equal(ctx.photoLayers.photo.blendMode, 'normal');
});

// ── layer order: the logo's two cases ───────────────────────────────────
import { normalizeLayerOrder } from '../public/settings-snapshot.js';

const IDS = { layerIds: ['text1', 'text2'], imageLayerIds: [], photoLayerIds: ['photo'] };

test('no saved order at all: every real layer is included, and no logo is invented', () => {
  // This function no longer ADDS 'logo' to an order that does not name it. A
  // template with a logo and no layerOrder now gets its wordmark from the
  // migration (decideLogoMigration's hasOwnArt branch), which mints a real image
  // layer — so synthesising a phantom 'logo' id here would only leave an id that
  // nothing in imageLayers answers to.
  const out = normalizeLayerOrder(undefined, IDS);
  assert.ok(!out.includes('logo'), 'a logo id nothing owns must not be invented');
  for (const id of ['photo', 'text1', 'text2', 'wave']) assert.ok(out.includes(id), `${id} missing`);
});

test('an explicit saved order that omits the logo keeps it omitted', () => {
  // This is the New Scene path: DEFAULT_LAYOUT supplies LEGACY_LAYER_ORDER,
  // which deliberately leaves the logo out. Re-adding it made the logo
  // reappear after New Scene on the next reload.
  const out = normalizeLayerOrder(['text2', 'text1', 'wave', 'photo'], IDS);
  assert.ok(!out.includes('logo'), 'logo came back after an explicit omission');
});

test('an explicit saved order that includes the logo keeps it', () => {
  const out = normalizeLayerOrder(['logo', 'text1', 'wave', 'photo'], IDS);
  assert.ok(out.includes('logo'));
  assert.equal(out[0], 'logo', 'saved position should be preserved');
});

test('unknown ids are dropped and missing ones appended', () => {
  const out = normalizeLayerOrder(['ghost', 'wave'], IDS);
  assert.ok(!out.includes('ghost'));
  assert.equal(out[0], 'wave', 'saved order leads');
  for (const id of ['photo', 'text1', 'text2']) assert.ok(out.includes(id));
});

test('the template path (LEGACY_LAYER_ORDER + logo) puts the logo in front', () => {
  // layerOrderWithIntroOrder builds this for any scene whose JSON has no
  // layerOrder — six shipped templates. It hands normalizeLayerOrder an
  // explicit array, so the "keep the logo only if it was saved" rule applies;
  // prepending 'logo' is what gets it in at all, and at the right end.
  const LEGACY_LAYER_ORDER = ['text3', 'text2', 'text1', 'wave', 'photo'];
  const out = normalizeLayerOrder(['logo', ...LEGACY_LAYER_ORDER], {
    layerIds: ['text1', 'text2', 'text3'], imageLayerIds: [], photoLayerIds: ['photo'],
  });
  assert.equal(out[0], 'logo', 'logo must be first — index 0 is the front');
  assert.ok(out.indexOf('logo') < out.indexOf('photo'),
    'logo behind the photo is invisible, which is the reported bug');
  // and the legacy stacking is otherwise preserved
  assert.deepEqual(out, ['logo', 'text3', 'text2', 'text1', 'wave', 'photo']);
});

test('a scene saved with the logo last keeps it there', () => {
  // Explicit orders stay authored — lighthouse ships exactly this. It also
  // means a scene saved while the bug was live needs the template re-applied;
  // the order is data, and nothing silently rewrites it.
  const out = normalizeLayerOrder(['text3', 'wave', 'photo', 'logo'], {
    layerIds: ['text3'], imageLayerIds: [], photoLayerIds: ['photo'],
  });
  assert.equal(out[out.length - 1], 'logo');
});

// ── template bleed: stale secondary photo layers ───────────────────────────

test('a secondary layer from a previous template does not bleed into the next', () => {
  // Reported live: loading a Taylor Swift template showed streaming icons that
  // belonged to a Sabrina Carpenter template. photoLayerIds was rebuilt clean
  // on each apply, but ctx.photoLayers (the map) was not — so the icon layer
  // OBJECT survived, and rehydrateIconLayers walked the map and redrew it.
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo', 'icon_1'],
    photoLayersData: {
      photo: {},
      icon_1: { iconFile: 'apple-music.svg', iconColor: '#fff', _imgName: 'Apple Music' },
    },
    layerOrder: ['icon_1', 'photo', 'wave'],
  }, ctx);
  assert.ok(ctx.photoLayers.icon_1, 'icon layer present after template A');

  applySettingsObject({
    photoLayerIds: ['photo'],
    photoLayersData: { photo: {} },
    layerOrder: ['photo', 'wave'],
  }, ctx);

  assert.equal(ctx.photoLayers.icon_1, undefined, 'stale layer object pruned from the map');
  assert.ok(!ctx.photoLayerIds.includes('icon_1'), 'stale id not in photoLayerIds');
  assert.ok(!ctx.layerOrder.includes('icon_1'), 'stale id not in layerOrder');
});

test('a secondary layer present in both templates survives re-apply', () => {
  const { ctx } = makeCtx();
  applySettingsObject({
    photoLayerIds: ['photo', 'p_1'],
    photoLayersData: { photo: {}, p_1: { imgWarmth: 5 } },
  }, ctx);
  applySettingsObject({
    photoLayerIds: ['photo', 'p_1'],
    photoLayersData: { photo: {}, p_1: { imgWarmth: 9 } },
  }, ctx);
  assert.ok(ctx.photoLayers.p_1, 'layer kept');
  assert.equal(ctx.photoLayers.p_1.warmth, 9, 'and updated to the new template');
});
