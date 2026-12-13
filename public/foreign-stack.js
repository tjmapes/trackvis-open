// Whose bug is this?
//
// A browser extension's injected script runs on our page, throws on our page,
// and its unhandled rejections arrive at our handlers looking exactly like our
// own. They are not ours, we cannot fix them, and they bury the ones we can:
// three of the last four Sentry issues were one Safari extension.
//
// Two spellings of "not our code":
//   chrome-extension:// , moz-extension:// , safari-extension:// , edge-extension://
//   webkit-masked-url://hidden/  — how Safari reports a stack whose source it
//     masks (Safari Web Extensions, injected and blob-sourced scripts). It
//     carries no filename we could attribute, which is the point.
//
// Pure: a stack string in, a verdict out. Unit-tested in
// tests/foreign-stack.test.js, because the cost of getting it wrong is silently
// dropping real errors — the failure mode that hides itself.

const FOREIGN_FRAME = /^(chrome|moz|safari|edge)-extension:\/\/|^webkit-masked-url:/;

/**
 * True when the stack has recognisable sources and NONE of them are ours.
 *
 * Deliberately conservative: an empty or unparseable stack returns false. A
 * stack that mixes extension frames with our own also returns false — the
 * extension may have called into our code, and a real bug of ours reached
 * through an extension is still ours.
 *
 * @param {string|undefined} stack  an Error's `stack`
 * @returns {boolean}
 */
export function isForeignStack(stack) {
  if (typeof stack !== 'string' || !stack.trim()) return false;
  const urls = stack.match(/(?:https?|chrome-extension|moz-extension|safari-extension|edge-extension|webkit-masked-url):[^\s)]+/g);
  return !!urls?.length && urls.every((u) => FOREIGN_FRAME.test(u));
}

/**
 * Frames that name no source, so they say nothing about whose code this is.
 *
 * `[native code]` is the one that mattered: a Safari extension's rejection
 * carries 11 masked frames and one `[native code]` (the Promise internals), and
 * requiring EVERY frame to look foreign let that single neutral frame keep the
 * whole event. Both filters — Sentry's beforeSend and PostHog's before_send —
 * were therefore doing nothing, silently, for two days.
 */
const NEUTRAL_FRAME = /^\s*$|^\[native code\]$|^<anonymous>$|^native$|^\[arguments not available\]$/;

/**
 * The same question for a parsed frame list (Sentry's `exception.values[].
 * stacktrace.frames`, PostHog's `$exception_list[].stacktrace.frames`).
 *
 * Frames that name no source are ignored rather than counted either way. The
 * verdict rests on the frames that DO name one: if there is at least one and
 * every one of them is foreign, this is not our bug.
 */
export function isForeignFrameList(frames) {
  if (!Array.isArray(frames) || frames.length === 0) return false;
  const attributable = frames
    .map((f) => (f?.filename || f?.source || '').trim())
    .filter((name) => !NEUTRAL_FRAME.test(name));
  return attributable.length > 0 && attributable.every((name) => FOREIGN_FRAME.test(name));
}
