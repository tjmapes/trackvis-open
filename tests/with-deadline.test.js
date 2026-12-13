import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withDeadline, DeadlineError } from '../public/with-deadline.js';

// A fake clock, so these run instantly and deterministically rather than
// waiting out real deadlines.
// Closure state, not `this`: withDeadline destructures these off the options
// object, so a method relying on `this` would lose its binding — which is
// exactly what the first run of these tests caught.
function fakeTimers() {
  let nextId = 1;
  const pending = new Map();
  const cleared = [];
  return {
    cleared,
    setTimer: (fn, ms) => { const id = nextId++; pending.set(id, { fn, ms }); return id; },
    clearTimer: (id) => { cleared.push(id); pending.delete(id); },
    fire: () => { for (const { fn } of [...pending.values()]) fn(); },
    get pendingCount() { return pending.size; },
  };
}

test('resolves with the promise value when it settles first', async () => {
  const t = fakeTimers();
  const out = await withDeadline(Promise.resolve('done'), 1000, t);
  assert.equal(out, 'done');
});

test('rejects with the original error, not a deadline error', async () => {
  const t = fakeTimers();
  const boom = new Error('apply failed');
  await assert.rejects(() => withDeadline(Promise.reject(boom), 1000, t), (e) => e === boom);
});

// The whole point: an apply that never settles must become a rejection, so the
// caller's `finally` runs and the `applying` guard is released.
test('rejects with DeadlineError when the promise never settles', async () => {
  const t = fakeTimers();
  const hang = new Promise(() => {});          // never resolves, never rejects
  const p = withDeadline(hang, 5000, t);
  t.fire();
  await assert.rejects(() => p, (e) => e instanceof DeadlineError && e.timeoutMs === 5000);
});

test('clears the timer on every path, so nothing fires later', async () => {
  for (const make of [
    () => Promise.resolve('ok'),
    () => Promise.reject(new Error('no')),
  ]) {
    const t = fakeTimers();
    await withDeadline(make(), 1000, t).catch(() => {});
    assert.equal(t.pendingCount, 0, 'a timer was left pending');
    assert.equal(t.cleared.length, 1);
  }
});

test('clears the timer after a deadline fires too', async () => {
  const t = fakeTimers();
  const p = withDeadline(new Promise(() => {}), 100, t);
  t.fire();
  await p.catch(() => {});
  assert.equal(t.pendingCount, 0);
});

// A caller should be able to switch the deadline off without branching.
test('no deadline when ms is absent, zero, negative or not finite', async () => {
  for (const ms of [0, -1, undefined, null, NaN, Infinity]) {
    const t = fakeTimers();
    const out = await withDeadline(Promise.resolve('through'), ms, t);
    assert.equal(out, 'through', `ms=${ms}`);
    assert.equal(t.pendingCount, 0, `ms=${ms} armed a timer`);
  }
});

test('accepts a plain value, not just a promise', async () => {
  const t = fakeTimers();
  assert.equal(await withDeadline('plain', 1000, t), 'plain');
});

test('a late-settling promise cannot un-reject a fired deadline', async () => {
  const t = fakeTimers();
  let settle;
  const slow = new Promise((res) => { settle = res; });
  const p = withDeadline(slow, 100, t);
  t.fire();
  settle('too late');
  await assert.rejects(() => p, (e) => e instanceof DeadlineError);
});
