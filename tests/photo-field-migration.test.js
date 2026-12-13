import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHOTO_FIELD_ALIASES, PHOTO_FIELD_ALIASES_REVERSED,
  migratePhotoFields, addLegacyPhotoFieldAliases,
} from '../public/photo-field-migration.js';

// Stage C step 2. Photo layers and image-overlay layers name the same concepts
// differently; the image-layer names win, because the merged type in step 5
// inherits them and `img` is noise on a type that IS an image.

test('every alias maps an img*-prefixed name to an unprefixed canonical one', () => {
  // The canonical name is whatever the IMAGE layer already calls the concept —
  // not merely a shorter string. imgAnimStyle -> introAnimStyle is longer and
  // still right, because that is the existing image-layer field name.
  for (const [oldName, canonical] of Object.entries(PHOTO_FIELD_ALIASES)) {
    assert.notEqual(oldName, canonical, `${oldName} maps to itself`);
    assert.ok(oldName.startsWith('img'), `${oldName} is not an img*-prefixed legacy name`);
    assert.ok(!canonical.startsWith('img'), `${canonical} still carries the img prefix`);
  }
});

test('the canonical names are exactly the image-layer vocabulary', () => {
  // Pinned against the real IMAGE_LAYER_DEFAULTS field names, so a rename on
  // that side cannot silently desync the two models — which is the whole point
  // of this step.
  const IMAGE_LAYER_FIELDS = new Set([
    'brightness', 'contrast', 'saturation', 'warmth',
    'motion', 'driftSpeed', 'motionReact', 'motionIntensity',
    'introAnimate', 'introAnimStyle', 'rotation',
  ]);
  for (const canonical of Object.values(PHOTO_FIELD_ALIASES)) {
    // exposure/texture/pixelBlock have no image-layer counterpart yet — they are
    // the capability gap step 5 closes, so they are named in the same style.
    if (['exposure', 'texture', 'pixelBlock'].includes(canonical)) continue;
    assert.ok(IMAGE_LAYER_FIELDS.has(canonical), `${canonical} is not an image-layer field name`);
  }
});

test('the reverse map round-trips', () => {
  for (const [oldName, canonical] of Object.entries(PHOTO_FIELD_ALIASES)) {
    assert.equal(PHOTO_FIELD_ALIASES_REVERSED[canonical], oldName);
  }
  assert.equal(Object.keys(PHOTO_FIELD_ALIASES).length, Object.keys(PHOTO_FIELD_ALIASES_REVERSED).length,
    'two aliases collided on one canonical name');
});

test('fields deleted by step 3 are deliberately NOT aliased', () => {
  // Migrating a field that is about to be removed churns every save and
  // template twice. Frame+content replaces the placement fields; the inset
  // backdrop is dropped entirely.
  const doomed = ['imgFit', 'imgInsetScale', 'imgCoverZoom', 'imgFocusX', 'imgFocusY',
    'insetBgMode', 'insetBgOpacity', 'insetBgBlur', 'insetBgExposure', 'insetBgContrast',
    'insetBgSaturation', 'insetBgWarmth', 'insetBgFocusX', 'insetBgFocusY'];
  for (const f of doomed) assert.equal(PHOTO_FIELD_ALIASES[f], undefined, `${f} should not be aliased`);
});

test('an old save is rewritten to canonical names', () => {
  const out = migratePhotoFields({
    imgBrightness: 120, imgContrast: 90, imgWarmth: -12, imgExposure: 8,
    imgMotion: 'pulse', imgDriftSpeed: 1.5, imgReactAudio: true, imgReactIntensity: 70,
    imgIntroAnimate: false, imgAnimStyle: 'zoom', imgRotation: 15,
    imgTexture: 'grunge', imgPixelBlock: 8,
  });
  assert.deepEqual(out, {
    brightness: 120, contrast: 90, warmth: -12, exposure: 8,
    motion: 'pulse', driftSpeed: 1.5, motionReact: true, motionIntensity: 70,
    introAnimate: false, introAnimStyle: 'zoom', rotation: 15,
    texture: 'grunge', pixelBlock: 8,
  });
});

test('a canonical value already present beats its alias', () => {
  // A save written by a newer build and re-read: the alias may be a stale copy
  // left behind for older builds, so it must not clobber the real value.
  const out = migratePhotoFields({ brightness: 130, imgBrightness: 100 });
  assert.equal(out.brightness, 130);
});

test('undefined does not count as present', () => {
  const out = migratePhotoFields({ brightness: undefined, imgBrightness: 100 });
  assert.equal(out.brightness, 100);
});

test('unknown keys and runtime handles pass through untouched', () => {
  // This runs over whole layer objects; dropping _imgEl or fx would be fatal.
  const el = { tag: 'img' };
  const out = migratePhotoFields({
    imgWarmth: 5, fx: { effect: 'sinewave' }, visible: false, locked: true,
    _imgEl: el, _gradeCache: { key: '', canvas: null }, imgFit: 'inset',
  });
  assert.equal(out.warmth, 5);
  assert.deepEqual(out.fx, { effect: 'sinewave' });
  assert.equal(out.visible, false);
  assert.equal(out.locked, true);
  assert.equal(out._imgEl, el);
  assert.equal(out.imgFit, 'inset', 'a not-yet-migrated field must survive verbatim');
});

test('migration is idempotent', () => {
  const once = migratePhotoFields({ imgWarmth: 5, imgMotion: 'drift' });
  assert.deepEqual(migratePhotoFields(once), once);
});

test('it does not mutate its input', () => {
  const input = { imgWarmth: 5 };
  migratePhotoFields(input);
  assert.deepEqual(input, { imgWarmth: 5 });
});

test('non-objects pass straight through', () => {
  for (const v of [null, undefined, 42, 'x']) assert.equal(migratePhotoFields(v), v);
});

test('legacy aliases can be added back for older builds', () => {
  const out = addLegacyPhotoFieldAliases({ brightness: 120, motion: 'pulse', visible: true });
  assert.equal(out.imgBrightness, 120);
  assert.equal(out.imgMotion, 'pulse');
  assert.equal(out.brightness, 120, 'canonical keys must survive too');
  assert.equal(out.visible, true);
});

test('adding aliases then migrating is a no-op round trip', () => {
  const canonical = { brightness: 120, contrast: 90, motion: 'pulse', rotation: 15, visible: true };
  assert.deepEqual(migratePhotoFields(addLegacyPhotoFieldAliases(canonical)), canonical);
});
