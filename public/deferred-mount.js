// Build layer panels AFTER the apply, not during it.
//
// Applying a template mounted a settings pane for every layer synchronously.
// Those panes are hidden — exactly one is visible at a time, and during a
// template apply the user is looking at the Templates panel, so usually none
// is. Measured: switching templates moved ~25,000 nodes and cost 300-450ms
// building UI nobody could see.
//
// The panes still get built, just off the critical path: the apply returns as
// soon as the canvas is right, and the panes fill in during idle time. Nothing
// becomes conditional, so no caller has to learn that a card might be absent —
// except the one that reveals a pane, which flushes first (see flush()).
//
// Ordering matters and is preserved: `queue` is drained front to back, so the
// panes appear in layer order rather than whichever finished first.
//
// The scheduler is injected rather than reaching for requestIdleCallback
// directly — Safari did not ship it until 2022, and injection is also what
// makes the queue testable without a browser.

/**
 * A queue that drains during idle time and can be forced to finish.
 *
 * @param {object} [io]
 * @param {(cb: Function) => any} [io.schedule] - Defers work; defaults to
 *   requestIdleCallback, falling back to setTimeout where it is missing.
 * @param {(handle: any) => void} [io.cancel] - Cancels a scheduled callback.
 * @param {number} [io.batchSize=3] - Tasks per idle slice. Small enough that a
 *   slice cannot blow a frame budget, large enough to avoid a wake-up per card.
 */
export function createDeferredQueue({ schedule, cancel, batchSize = 3 } = {}) {
  const defer = schedule
    || (typeof requestIdleCallback === 'function'
      ? (cb) => requestIdleCallback(cb, { timeout: 500 })
      : (cb) => setTimeout(cb, 0));
  const unDefer = cancel
    || (typeof cancelIdleCallback === 'function' ? cancelIdleCallback : clearTimeout);

  let queue = [];
  let handle = null;

  const stop = () => {
    if (handle !== null) { try { unDefer(handle); } catch (_) { /* already fired */ } }
    handle = null;
  };

  const drain = () => {
    handle = null;
    for (let i = 0; i < batchSize && queue.length; i++) run(queue.shift());
    if (queue.length) handle = defer(drain);
  };

  // A task that throws must not strand the rest of the queue: a single layer
  // whose panel cannot build should cost that layer its panel, not every layer
  // behind it in the queue.
  const run = (task) => {
    try { task(); } catch (err) { console.warn('[deferred-mount] task failed:', err); }
  };

  return {
    /** Replaces any pending work — a newer apply supersedes an older one. */
    replace(tasks) {
      stop();
      queue = Array.isArray(tasks) ? tasks.filter((t) => typeof t === 'function') : [];
      if (queue.length) handle = defer(drain);
    },
    /** Appends one task, starting the drain if it is idle. */
    add(task) {
      if (typeof task !== 'function') return;
      queue.push(task);
      if (handle === null) handle = defer(drain);
    },
    /** Runs everything still queued, right now. */
    flush() {
      stop();
      const rest = queue;
      queue = [];
      rest.forEach(run);
    },
    /** Drops pending work without running it. */
    clear() { stop(); queue = []; },
    size: () => queue.length,
  };
}
