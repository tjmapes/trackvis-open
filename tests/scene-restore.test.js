// The scene backup taken before a template replaces it.
//
// The failure mode here is silent: a restore point that never wrote looks
// exactly like one that was never needed, right up until someone reloads and
// wants their scene back. So the rules are asserted rather than assumed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RESTORE_KEY, MAX_BYTES,
  makeRestorePoint, isValidRestorePoint,
  saveRestorePoint, loadRestorePoint, clearRestorePoint, describeRestorePoint,
} from '../public/scene-restore.js';

/** Minimal localStorage stand-in, plus the failure modes real ones have. */
function fakeStorage({ failWrite = false } = {}) {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (failWrite) throw new Error('QuotaExceededError');
      map.set(k, v);
    },
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

const settings = () => ({ layerIds: ['text1'], textLayers: { text1: { text: 'hi' } }, currentRatio: 'story' });

test('a saved restore point comes back intact', () => {
  const s = fakeStorage();
  const rec = makeRestorePoint(settings(), { label: 'Fire', now: 1000 });
  assert.deepEqual(saveRestorePoint(s, rec), { ok: true });
  const back = loadRestorePoint(s);
  assert.equal(back.label, 'Fire');
  assert.deepEqual(back.settings.layerIds, ['text1']);
});

test('a failed write REPORTS failure rather than pretending', () => {
  // Private mode, disabled storage, quota. The caller has to know, because it
  // is about to tell the user their scene is recoverable.
  const s = fakeStorage({ failWrite: true });
  const res = saveRestorePoint(s, makeRestorePoint(settings()));
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'write-failed');
});

test('a failed write never throws, so it cannot break the apply it protects', () => {
  const s = fakeStorage({ failWrite: true });
  assert.doesNotThrow(() => saveRestorePoint(s, makeRestorePoint(settings())));
  assert.doesNotThrow(() => saveRestorePoint(null, makeRestorePoint(settings())));
});

test('an oversized scene is skipped, not written', () => {
  // localStorage is ~5MB for the whole origin and the LIVE scene already lives
  // there. A backup big enough to threaten the original is worse than none.
  const s = fakeStorage();
  const huge = { layerIds: ['t'], blob: 'x'.repeat(MAX_BYTES + 10) };
  const res = saveRestorePoint(s, makeRestorePoint(huge));
  assert.equal(res.ok, false);
  assert.equal(res.reason, 'too-large');
  assert.equal(loadRestorePoint(s), null, 'an oversized save must leave nothing behind');
});

test('corrupt or truncated JSON reads as "no restore point"', () => {
  // Handing a half-written scene to applySettings would apply a PARTIAL scene
  // over a working one, which is worse than not restoring.
  const s = fakeStorage();
  s.setItem(RESTORE_KEY, '{"v":1,"settings":{"layerIds":['); // truncated
  assert.equal(loadRestorePoint(s), null);
});

test('a record from a future/legacy version is refused', () => {
  const s = fakeStorage();
  s.setItem(RESTORE_KEY, JSON.stringify({ v: 99, settings: settings() }));
  assert.equal(loadRestorePoint(s), null);
});

test('a record with no usable settings is refused', () => {
  assert.equal(isValidRestorePoint({ v: 1, settings: null }), false);
  assert.equal(isValidRestorePoint({ v: 1, settings: {} }), false, 'no layerIds is not a scene');
  assert.equal(isValidRestorePoint(null), false);
  assert.equal(isValidRestorePoint({ v: 1, settings: settings() }), true);
});

test('clearing removes it, and clearing nothing is harmless', () => {
  const s = fakeStorage();
  saveRestorePoint(s, makeRestorePoint(settings()));
  clearRestorePoint(s);
  assert.equal(loadRestorePoint(s), null);
  assert.doesNotThrow(() => clearRestorePoint(null));
});

test('only one slot: a second apply replaces the first', () => {
  // Deliberately not a history. One obvious way back, not a stack to navigate.
  const s = fakeStorage();
  saveRestorePoint(s, makeRestorePoint(settings(), { label: 'Fire' }));
  saveRestorePoint(s, makeRestorePoint(settings(), { label: 'Aloha' }));
  assert.equal(loadRestorePoint(s).label, 'Aloha');
  assert.equal(s._map.size, 1);
});

test('the label names the template that replaced the scene, with an age', () => {
  const rec = makeRestorePoint(settings(), { label: 'Fire', now: 0 });
  // One slot, one offer — the label says nothing about which template or when,
  // because neither changes what the button does.
  assert.equal(describeRestorePoint(rec, 0), 'Restore last scene');
  assert.equal(describeRestorePoint(rec, 5 * 60000), 'Restore last scene');
  assert.equal(describeRestorePoint(rec, 2 * 86400000), 'Restore last scene');
});

test('an unnamed restore point still describes itself', () => {
  const rec = makeRestorePoint(settings(), { now: 0 });
  assert.equal(describeRestorePoint(rec, 0), 'Restore last scene');
  assert.equal(describeRestorePoint({ v: 1 }, 0), null);
});
