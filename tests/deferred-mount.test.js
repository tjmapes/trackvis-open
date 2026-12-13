import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDeferredQueue } from '../public/deferred-mount.js';

// A controllable scheduler: nothing runs until step() is called.
function fakeScheduler() {
  let pending = [];
  let id = 0;
  return {
    schedule: (cb) => { pending.push({ id: ++id, cb }); return id; },
    cancel: (h) => { pending = pending.filter((p) => p.id !== h); },
    step() { const next = pending.shift(); if (next) next.cb(); return !!next; },
    drainAll() { let n = 0; while (this.step() && n++ < 100); },
    pendingCount: () => pending.length,
  };
}

test('nothing runs until the scheduler fires', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 2 });
  q.replace([() => done.push('a'), () => done.push('b'), () => done.push('c')]);
  assert.deepEqual(done, [], 'queueing must not do the work');
  assert.equal(q.size(), 3);
});

test('drains in order, batchSize at a time', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 2 });
  q.replace(['a', 'b', 'c', 'd', 'e'].map((k) => () => done.push(k)));
  s.step();
  assert.deepEqual(done, ['a', 'b']);
  s.step();
  assert.deepEqual(done, ['a', 'b', 'c', 'd']);
  s.drainAll();
  assert.deepEqual(done, ['a', 'b', 'c', 'd', 'e'], 'order must be preserved');
});

// The pane being revealed has to exist NOW, not next idle tick.
test('flush runs everything immediately', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace(['a', 'b', 'c'].map((k) => () => done.push(k)));
  q.flush();
  assert.deepEqual(done, ['a', 'b', 'c']);
  assert.equal(q.size(), 0);
});

test('flush after a partial drain runs only what is left, once', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace(['a', 'b', 'c'].map((k) => () => done.push(k)));
  s.step();
  q.flush();
  assert.deepEqual(done, ['a', 'b', 'c'], 'no task may run twice');
});

// Applying a second template while the first is still filling in must not
// mount panels for layers that no longer exist.
test('replace supersedes pending work from an earlier apply', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace(['old1', 'old2', 'old3'].map((k) => () => done.push(k)));
  q.replace(['new1', 'new2'].map((k) => () => done.push(k)));
  s.drainAll();
  assert.deepEqual(done, ['new1', 'new2'], 'stale tasks must never run');
});

test('clear drops pending work without running it', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace(['a', 'b'].map((k) => () => done.push(k)));
  q.clear();
  s.drainAll();
  assert.deepEqual(done, []);
  assert.equal(q.size(), 0);
});

// One layer whose panel cannot build must not cost every layer behind it.
test('a throwing task does not strand the queue', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace([
    () => { throw new Error('bad layer'); },
    () => done.push('b'),
    () => done.push('c'),
  ]);
  s.drainAll();
  assert.deepEqual(done, ['b', 'c']);
});

test('a throwing task does not strand a flush either', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.replace([() => { throw new Error('bad'); }, () => done.push('b')]);
  q.flush();
  assert.deepEqual(done, ['b']);
});

test('non-functions are ignored rather than throwing at drain time', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 5 });
  q.replace([null, () => done.push('a'), undefined, 'nope']);
  s.drainAll();
  assert.deepEqual(done, ['a']);
});

test('an empty queue schedules nothing', () => {
  const s = fakeScheduler();
  const q = createDeferredQueue({ ...s });
  q.replace([]);
  assert.equal(s.pendingCount(), 0);
  q.flush();
  assert.equal(q.size(), 0);
});

test('add appends and starts a drain when idle', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 2 });
  q.add(() => done.push('a'));
  q.add(() => done.push('b'));
  assert.deepEqual(done, [], 'still deferred');
  s.drainAll();
  assert.deepEqual(done, ['a', 'b']);
});

test('add during an in-flight drain does not double-schedule', () => {
  const s = fakeScheduler();
  const done = [];
  const q = createDeferredQueue({ ...s, batchSize: 1 });
  q.add(() => { done.push('a'); q.add(() => done.push('c')); });
  q.add(() => done.push('b'));
  s.drainAll();
  assert.deepEqual(done, ['a', 'b', 'c']);
});

test('add ignores non-functions', () => {
  const s = fakeScheduler();
  const q = createDeferredQueue({ ...s });
  q.add(null); q.add('nope');
  assert.equal(q.size(), 0);
});
