import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldPrefetch, createPrefetchQueue } from '../public/prefetch-policy.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

// ── shouldPrefetch ─────────────────────────────────────────────────────────

test('saveData always wins, whatever the connection type says', () => {
  assert.equal(shouldPrefetch({ saveData: true, effectiveType: '4g' }), false);
  assert.equal(shouldPrefetch({ saveData: true }), false);
});

test('slow connections are skipped, fast ones are not', () => {
  for (const t of ['slow-2g', '2g', '3g']) {
    assert.equal(shouldPrefetch({ effectiveType: t }), false, t);
  }
  for (const t of ['4g', '5g', undefined]) {
    assert.equal(shouldPrefetch({ effectiveType: t }), true, String(t));
  }
});

// Safari and Firefox do not implement navigator.connection. Treating that as
// slow would disable prefetching for most non-Chrome users.
test('a missing Network Information API prefetches rather than opting out', () => {
  assert.equal(shouldPrefetch(undefined), true);
  assert.equal(shouldPrefetch(null), true);
});

test('saveData:false is not mistaken for a reason to skip', () => {
  assert.equal(shouldPrefetch({ saveData: false, effectiveType: '4g' }), true);
});

// ── createPrefetchQueue ────────────────────────────────────────────────────

test('never exceeds the concurrency limit', async () => {
  const q = createPrefetchQueue({ limit: 2 });
  let peak = 0, active = 0;
  const release = [];
  for (let i = 0; i < 6; i++) {
    q.prefetch(`k${i}`, () => {
      active += 1; peak = Math.max(peak, active);
      return new Promise((r) => release.push(() => { active -= 1; r(); }));
    });
  }
  await tick();
  assert.equal(peak, 2, 'only two tasks may run at once');
  assert.equal(q.inFlight(), 2);
  assert.equal(q.queued(), 4);
  while (release.length) { release.shift()(); await tick(); }
  assert.equal(q.inFlight(), 0);
});

// Dragging the pointer across the grid re-fires mouseenter on tiles already
// warmed. Those must not refetch.
test('the same key is only ever fetched once', async () => {
  const q = createPrefetchQueue({ limit: 4 });
  let runs = 0;
  for (let i = 0; i < 5; i++) q.prefetch('same', async () => { runs += 1; });
  await tick(); await tick();
  assert.equal(runs, 1);
});

test('a failed key is forgotten so the next hover can retry it', async () => {
  const q = createPrefetchQueue({ limit: 2 });
  let attempts = 0;
  const failing = async () => { attempts += 1; throw new Error('offline'); };
  q.prefetch('flaky', failing);
  await tick(); await tick();
  assert.equal(attempts, 1);
  q.prefetch('flaky', failing);            // hovered again
  await tick(); await tick();
  assert.equal(attempts, 2, 'a transient failure must not poison the key forever');
});

test('a rejecting task never surfaces as an unhandled rejection', async () => {
  let unhandled = null;
  const onUnhandled = (e) => { unhandled = e; };
  process.on('unhandledRejection', onUnhandled);
  const q = createPrefetchQueue({ limit: 1 });
  q.prefetch('boom', () => Promise.reject(new Error('nope')));
  q.prefetch('boom2', () => { throw new Error('sync throw'); });
  await tick(); await tick(); await tick();
  process.off('unhandledRejection', onUnhandled);
  assert.equal(unhandled, null);
});

test('queued work drains in order once slots free up', async () => {
  const q = createPrefetchQueue({ limit: 1 });
  const done = [];
  for (const k of ['a', 'b', 'c']) q.prefetch(k, async () => { done.push(k); });
  await tick(); await tick(); await tick(); await tick();
  assert.deepEqual(done, ['a', 'b', 'c']);
});
