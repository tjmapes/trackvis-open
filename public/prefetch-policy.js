// Should we spend the user's bandwidth speculatively, and how much at once?
//
// Hovering a template tile is a good predictor of clicking it, so warming that
// template's JSON and images turns most of the apply wait into work already
// done. Measured: the twelve tiles visible when the panel opens carry 34 assets
// and 2.7MB between them, averaging 234KB per template and peaking at 640KB.
//
// Which is exactly why this is hover-scoped rather than eager. Fetching all
// twelve up front spends 2.7MB to save one click, on a connection that is
// simultaneously decoding audio and rendering a canvas. Hover spends ~234KB and
// only on templates the user has shown interest in.
//
// Pure: no DOM, no fetch. Callers supply the connection info and the work.

/** Connection types where speculative loading costs more than it saves. */
const SLOW_TYPES = new Set(['slow-2g', '2g', '3g']);

/**
 * Whether speculative fetching is appropriate on this connection.
 *
 * Defaults to TRUE when the Network Information API is missing (Safari and
 * Firefox do not implement it). Treating unknown as slow would disable
 * prefetching for most non-Chrome users, which is the opposite of the goal —
 * and an unnecessary prefetch is a wasted request, not a broken page.
 *
 * @param {{saveData?: boolean, effectiveType?: string}|undefined} connection
 *   Typically `navigator.connection`.
 * @returns {boolean}
 */
export function shouldPrefetch(connection) {
  if (!connection) return true;
  // Explicit user request to conserve data. Nothing overrides this.
  if (connection.saveData === true) return false;
  return !SLOW_TYPES.has(connection.effectiveType);
}

/**
 * A concurrency-capped, de-duplicating queue for speculative work.
 *
 * Two properties matter, both learned from what goes wrong without them:
 *
 * - **Capped.** Dragging the pointer across the grid fires mouseenter on every
 *   tile it crosses. Uncapped, that queues a fetch per tile and the one the
 *   user actually lands on competes with a dozen it does not want.
 * - **De-duplicated by key.** Hovering the same tile repeatedly, or leaving and
 *   returning, must not refetch. A key is only forgotten if its task throws, so
 *   a transient failure can be retried on the next hover.
 *
 * Rejections are swallowed: a prefetch that fails costs nothing, because the
 * real load will run normally and surface its own error.
 *
 * @param {object} opts
 * @param {number} [opts.limit=2] - Maximum tasks in flight.
 * @returns {{prefetch: (key: string, task: () => Promise<any>) => void, inFlight: () => number, queued: () => number}}
 */
export function createPrefetchQueue({ limit = 2 } = {}) {
  const seen = new Set();
  const waiting = [];
  let active = 0;

  const pump = () => {
    while (active < limit && waiting.length) {
      const { key, task } = waiting.shift();
      active += 1;
      Promise.resolve()
        .then(task)
        .catch(() => { seen.delete(key); })   // let a failed key be retried
        .finally(() => { active -= 1; pump(); });
    }
  };

  return {
    prefetch(key, task) {
      if (seen.has(key)) return;
      seen.add(key);
      waiting.push({ key, task });
      pump();
    },
    inFlight: () => active,
    queued: () => waiting.length,
  };
}
