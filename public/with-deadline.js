// Put a deadline on a promise that must not be allowed to hang forever.
//
// Written for one concrete failure: templates-panel.js guards applies with a
// module-level `applying` flag, released in a `finally`. A rejected apply is
// fine — `finally` still runs. A HUNG apply is not: the finally never runs, the
// flag latches true, and from that moment every template click returns early at
// `if (!tile || applying) return`. No event, no error, no feedback. The panel
// looks alive and is permanently dead, and the only way out is a reload.
//
// That is worse than a visible failure in every way, because the user has no
// signal that anything is wrong. A deadline converts an unbounded hang into an
// ordinary rejection, which the existing `finally` already knows how to clean
// up after.
//
// Timers are injected so this can be tested in milliseconds instead of waiting
// out a real deadline.

export class DeadlineError extends Error {
  constructor(ms) {
    super(`timed out after ${ms}ms`);
    this.name = 'DeadlineError';
    this.timeoutMs = ms;
  }
}

/**
 * Resolve/reject with `promise`, or reject with DeadlineError after `ms`.
 *
 * The timer is always cleared, including on the success and rejection paths —
 * a pending timer would keep the event loop alive and, in a browser, fire a
 * rejection long after the work it was guarding had finished.
 *
 * A non-positive or non-finite `ms` means "no deadline", so a caller can
 * disable it without branching at the call site.
 */
export function withDeadline(promise, ms, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  if (!(ms > 0) || !Number.isFinite(ms)) return Promise.resolve(promise);
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimer(() => reject(new DeadlineError(ms)), ms);
  });
  return Promise.race([Promise.resolve(promise), deadline])
    .finally(() => clearTimer(timer));
}
