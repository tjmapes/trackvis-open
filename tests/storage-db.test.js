import 'fake-indexeddb/auto';
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionPut, sessionGet, sessionDelete, myTplSave, myTplGetAll, myTplDelete } from '../public/storage-db.js';

describe('session store', () => {
  test('put/get roundtrip', async () => {
    await sessionPut('test-key', { hello: 'world' });
    assert.deepEqual(await sessionGet('test-key'), { hello: 'world' });
  });

  test('delete removes entry', async () => {
    await sessionPut('del-key', 'data');
    await sessionDelete('del-key');
    assert.equal(await sessionGet('del-key'), undefined);
  });

  test('get on missing key returns undefined', async () => {
    assert.equal(await sessionGet('nonexistent-9999'), undefined);
  });

  test('reopens transparently after the connection is force-closed', async () => {
    // Simulates the tab being evicted / another tab deleting the DB: the
    // cached connection dies and, before the fix, every later call threw
    // "The database connection is closing" until a full page reload.
    await sessionPut('fc-key', 'before');
    await new Promise((resolve, reject) => {
      const del = indexedDB.deleteDatabase('trackvis-session');
      del.onsuccess = resolve;
      del.onerror = () => reject(del.error);
      del.onblocked = () => {}; // the onversionchange handler should close + unblock
    });
    // Cached _db is now closed. These must not reject.
    assert.equal(await sessionGet('fc-key'), undefined); // fresh DB
    await sessionPut('fc-key', 'after');
    assert.equal(await sessionGet('fc-key'), 'after');
  });

  test('sessionDelete never rejects, even on a dead connection', async () => {
    await sessionPut('sd-key', 1);
    await new Promise((resolve) => {
      const del = indexedDB.deleteDatabase('trackvis-session');
      del.onsuccess = resolve;
      del.onerror = resolve;
      del.onblocked = () => {};
    });
    await assert.doesNotReject(sessionDelete('sd-key'));
  });
});

describe('my-templates store', () => {
  test('save and getAll roundtrip', async () => {
    await myTplSave('tpl-1', { name: 'My Template', waveStyle: 'bar' });
    const all = await myTplGetAll();
    assert.ok(all.some(t => t.name === 'My Template'));
  });

  test('delete removes template', async () => {
    await myTplSave('tpl-del', { name: 'Gone' });
    await myTplDelete('tpl-del');
    const all = await myTplGetAll();
    assert.ok(!all.some(t => t.name === 'Gone'));
  });
});
