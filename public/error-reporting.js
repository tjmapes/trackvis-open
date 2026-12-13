// Frontend error reporting.
//
// Optional: does nothing unless the server sets SENTRY_DSN_PUBLIC.
//
// Loaded from index.html as its own module rather than imported by main.js, for
// two reasons: main.js is at its line budget, and more importantly this must
// start listening BEFORE main.js runs, so that an error thrown during app boot —
// the exact class of failure that leaves a dead page — is the one thing it
// definitely catches.
//
// The DSN comes from /api/config rather than a build-time variable so the same
// bundle works in every environment, and so a missing DSN degrades to silence
// rather than to a build failure.

import { isForeignStack, isForeignFrameList } from './foreign-stack.js';

const buffered = [];
let sentry = null;

// Listeners attach synchronously, before the DSN arrives. Anything thrown in
// that window is held and replayed once Sentry is up; without this, boot errors
// would be missed and boot errors are the ones that matter most.
const onError = (e) => hold(e.error || new Error(e.message || 'window.onerror'));
const onRejection = (e) => {
  // A rejection thrown by a browser extension's injected script is not our bug.
  // Wrapping it in a new Error here REPLACES its stack with ours, so by the time
  // beforeSend runs the only frame left is error-reporting.js and the
  // extension-origin filter can no longer see what it came from (confirmed
  // live: TRACKVIS-S and TRACKVIS-T are one rejection, reported twice, one of
  // them unfilterable for exactly this reason). Check the original first.
  if (isForeignStack(e.reason?.stack)) return;
  hold(e.reason instanceof Error ? e.reason : new Error(`Unhandled rejection: ${e.reason}`));
};

function hold(err) {
  if (sentry) { sentry.captureException(err); return; }
  if (buffered.length < 20) buffered.push(err);   // a boot loop must not eat memory
}

addEventListener('error', onError);
addEventListener('unhandledrejection', onRejection);

// Bridge for errors that are caught rather than thrown to window — a
// try/catch swallows an Error before window.onerror ever sees it, which is
// exactly what made caught failures invisible to Sentry. Same
// buffer-until-ready behavior as a real uncaught error.
window.tvCaptureError = (err, context) => {
  const e = err instanceof Error ? err : new Error(String(err));
  if (sentry && context) sentry.setContext('captured', context);
  hold(e);
};

(async () => {
  let dsn = null;
  try {
    const res = await fetch('/api/config');
    dsn = (await res.json())?.sentryDsn || null;
  } catch (_) { /* offline or misconfigured: stay silent, keep the app working */ }
  if (!dsn) return;

  let Sentry;
  try { Sentry = await import('@sentry/browser'); }
  catch (_) { return; }   // never let error reporting break the app it reports on

  Sentry.init({
    dsn,
    environment: location.hostname === 'localhost' ? 'development' : 'production',
    // Session replay and tracing are deliberately off. This exists to answer
    // "what broke on a device I do not own", and both carry payload and privacy
    // cost that should be a separate, deliberate decision.
    tracesSampleRate: 0,
    // Extension noise and cross-origin script errors are not our bugs and would
    // bury the ones that are.
    ignoreErrors: ['ResizeObserver loop', 'Script error.', 'Non-Error promise rejection'],
    beforeSend(event) {
      // Uploaded media, artwork and audio must never leave the browser this way.
      if (event.request?.url) event.request.url = event.request.url.split('?')[0];
      // ignoreErrors only matches message text, which doesn't catch a browser
      // extension's own injected script throwing on our page (confirmed live:
      // TRACKVIS-J, "undefined" is not valid JSON, stack rooted entirely in a
      // chrome-extension:// userscript, nothing of ours in the trace). Drop
      // anything whose stack never touches our own origin — extension code,
      // not our bug, and would bury real ones under noise from devices we
      // don't control.
      const frames = event.exception?.values?.flatMap((v) => v.stacktrace?.frames || []) || [];
      if (isForeignFrameList(frames)) return null;
      return event;
    },
  });

  // Device context, which is the whole point: a stack trace without knowing it
  // came from iOS 16 Safari on a small viewport is half a report.
  Sentry.setContext('device', {
    viewport: `${innerWidth}x${innerHeight}`,
    dpr: devicePixelRatio,
    touch: navigator.maxTouchPoints > 0,
    webcodecs: typeof VideoEncoder !== 'undefined',
    mediaRecorder: typeof MediaRecorder !== 'undefined',
  });

  sentry = Sentry;
  removeEventListener('error', onError);
  removeEventListener('unhandledrejection', onRejection);
  buffered.splice(0).forEach((err) => Sentry.captureException(err));
})();
