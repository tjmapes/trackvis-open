import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSettings } from '../public/settings-diff.js';

test('identical snapshots produce zero change', () => {
  const s = { waveColor: '#fff', bgColor: '#000', textLayers: { text1: { text: 'a' } } };
  const out = diffSettings(s, { ...s });
  assert.equal(out.changedKeys.length, 0);
  assert.equal(out.pctChanged, 0);
  assert.deepEqual(Object.values(out.categoriesChanged).every((v) => v === false), true);
});

test('a changed wave field is attributed to the wave category only', () => {
  const before = { waveColor: '#fdd835', bgColor: '#000' };
  const after = { waveColor: '#ff0000', bgColor: '#000' };
  const out = diffSettings(before, after);
  assert.deepEqual(out.changedKeys, ['waveColor']);
  assert.equal(out.categoriesChanged.wave, true);
  assert.equal(out.categoriesChanged.photo, false);
});

test('text and photo can both change independently', () => {
  const before = { textLayers: { text1: { text: 'old' } }, imgBrightness: 100 };
  const after = { textLayers: { text1: { text: 'new' } }, imgBrightness: 130 };
  const out = diffSettings(before, after);
  assert.equal(out.categoriesChanged.text, true);
  assert.equal(out.categoriesChanged.photo, true);
  assert.equal(out.categoriesChanged.wave, false);
});

test('an unrecognised key still counts, filed under other', () => {
  const before = { someNewFieldNobodyCategorisedYet: 1 };
  const after = { someNewFieldNobodyCategorisedYet: 2 };
  const out = diffSettings(before, after);
  assert.deepEqual(out.changedKeys, ['someNewFieldNobodyCategorisedYet']);
  assert.equal(out.categoriesChanged.other, true);
});

test('key order inside a nested object does not count as a change', () => {
  const before = { photoLayersData: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } } };
  // Same content, keys reordered both at the layer level and within a layer.
  const after = { photoLayersData: { b: { y: 4, x: 3 }, a: { y: 2, x: 1 } } };
  const out = diffSettings(before, after);
  assert.equal(out.changedKeys.length, 0);
});

test('a field present only on one side counts as changed', () => {
  const before = { logoAsset: null };
  const after = { logoAsset: 'https://example.com/logo.png' };
  const out = diffSettings(before, after);
  assert.deepEqual(out.changedKeys, ['logoAsset']);
  assert.equal(out.categoriesChanged.logo, true);
});

test('pctChanged is a whole-number percentage of keys, not values', () => {
  const before = { a: 1, b: 1, c: 1, d: 1 };
  const after = { a: 2, b: 1, c: 1, d: 1 };
  assert.equal(diffSettings(before, after).pctChanged, 25);
});

test('null before means "no template applied" — returns null, not a fake 0%', () => {
  assert.equal(diffSettings(null, { waveColor: '#fff' }), null);
  assert.equal(diffSettings(undefined, { waveColor: '#fff' }), null);
});

test('non-object inputs are rejected rather than throwing', () => {
  assert.equal(diffSettings('not an object', {}), null);
  assert.equal(diffSettings({}, null), null);
  assert.equal(diffSettings({}, 42), null);
});

test('a fully rewritten scene shows 100% changed', () => {
  const before = { waveColor: '#fff', bgColor: '#000' };
  const after = { waveColor: '#000', bgColor: '#fff' };
  assert.equal(diffSettings(before, after).pctChanged, 100);
});

// The scenario that motivated this: someone applies a template and changes
// almost nothing. That should read as "kept the template", not get lost in a
// pile of undifferentiated key-count noise.
test('a near-untouched export reads as low pctChanged with no categories flagged', () => {
  const before = {
    waveStyle: 'bars', waveColor: '#fdd835', bgColor: '#111',
    textLayers: { text1: { text: 'New release' } }, clipStart: 0, clipDuration: 15,
  };
  const after = { ...before, clipStart: 3 };   // only trimmed the clip
  const out = diffSettings(before, after);
  assert.deepEqual(out.changedKeys, ['clipStart']);
  assert.equal(out.categoriesChanged.layout, true);
  assert.equal(out.categoriesChanged.text, false);
  assert.equal(out.categoriesChanged.wave, false);
  assert.ok(out.pctChanged < 50);
});
