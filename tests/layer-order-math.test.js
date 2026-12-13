import { test } from 'node:test';
import assert from 'node:assert/strict';
import { photoInsertIndex } from '../public/layer-order-math.js';

// layerOrder[0] is topmost. These pin the fix for "added a streaming icon and
// nothing happened": new photo layers were spliced in just above the primary
// 'photo' id, i.e. below every other photo layer, so on any scene with a
// full-bleed background the new layer was both invisible and unclickable.

const isPhoto = id => id === 'photo' || id.startsWith('photo_');

test('a new photo layer goes above every existing photo layer', () => {
  const order = ['logo', 'wave', 'text_1', 'photo_a', 'photo_b', 'photo'];
  const i = photoInsertIndex(order, isPhoto);
  assert.equal(i, 3);
  order.splice(i, 0, 'photo_new');
  assert.deepEqual(order, ['logo', 'wave', 'text_1', 'photo_new', 'photo_a', 'photo_b', 'photo']);
});

test('it stays below text, wave and logo', () => {
  // Those are where scenes already expect them; only the photo group moves.
  const order = ['logo', 'wave', 'text_1', 'text_2', 'photo'];
  assert.equal(photoInsertIndex(order, isPhoto), 4);
});

test('with the primary photo alone, the new layer lands on top of it', () => {
  // The reported case: one full-bleed Pexels video, add an icon.
  const order = ['wave', 'photo'];
  const i = photoInsertIndex(order, isPhoto);
  assert.equal(i, 1);
  order.splice(i, 0, 'photo_icon');
  assert.ok(order.indexOf('photo_icon') < order.indexOf('photo'));
});

test('with no photo layers at all, it appends', () => {
  assert.equal(photoInsertIndex(['logo', 'wave', 'text_1'], isPhoto), 3);
});

test('an empty or missing order does not throw', () => {
  assert.equal(photoInsertIndex([], isPhoto), 0);
  assert.equal(photoInsertIndex(null, isPhoto), 0);
  assert.equal(photoInsertIndex(undefined, isPhoto), 0);
});
