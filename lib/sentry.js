const Sentry = require('@sentry/node');

const SENTRY_DSN = process.env.SENTRY_DSN || '';

function initSentry() {
  if (!SENTRY_DSN) return false;

  Sentry.init({
    dsn: SENTRY_DSN,
    environment: process.env.NODE_ENV || 'development',
    tracesSampleRate: 0.1,
  });

  return true;
}

function captureError(error, context = {}) {
  if (!SENTRY_DSN) return;
  Sentry.withScope((scope) => {
    Object.entries(context).forEach(([key, value]) => scope.setExtra(key, value));
    Sentry.captureException(error);
  });
}

// For expected, policy-driven export blocks (quota exceeded, rate limited, invalid
// recording) — not bugs, so captured as an 'info' message with a distinct category
// tag rather than an exception. The admin dashboard's Sentry query filters to
// level:error, so these never show up as "errors" there; they're fully visible in
// the dashboard's Exports table instead (see lib/quota.js logExportEvent).
function captureBlockedExport(message, context = {}) {
  if (!SENTRY_DSN) return;
  Sentry.withScope((scope) => {
    scope.setLevel('info');
    scope.setTag('category', 'export_blocked');
    if (context.reason) scope.setTag('block_reason', context.reason);
    Object.entries(context).forEach(([key, value]) => scope.setExtra(key, value));
    Sentry.captureMessage(message);
  });
}

// Client-reported export outcomes (which path ran, whether WebCodecs fell back
// to MediaRecorder, per-layer video readyState, browser/OS).
//
// EVERY export logs one structured line to the server log — the channel that
// still lands when a content blocker or dead network eats the client's own
// error reporting, and it is enough for aggregate export health.
//
// Sentry only hears about the interesting cases — a failure, or a WebCodecs
// path that fell back to MediaRecorder. A `captureMessage` per successful
// export creates a Sentry issue and trips the new-issue alert email; that is
// pure noise for the ~99% happy path.
function captureExportTelemetry(context = {}) {
  const line = JSON.stringify({ evt: 'export_telemetry', ...context });
  console.log(line.length > 4000 ? line.slice(0, 4000) : line);
  if (!SENTRY_DSN) return;
  const noteworthy = context.outcome === 'failed' || context.muxerFallback === true;
  if (!noteworthy) return;
  Sentry.withScope((scope) => {
    scope.setLevel(context.outcome === 'failed' ? 'warning' : 'info');
    scope.setTag('category', 'export_telemetry');
    if (context.path) scope.setTag('export_path', context.path);
    if (context.outcome) scope.setTag('export_outcome', context.outcome);
    if (context.muxerFallback) scope.setTag('muxer_fallback', 'yes');
    Object.entries(context).forEach(([key, value]) => scope.setExtra(key, value));
    Sentry.captureMessage(`export ${context.outcome || 'unknown'} via ${context.path || 'unknown'}`);
  });
}

module.exports = {
  Sentry,
  initSentry,
  captureError,
  captureBlockedExport,
  captureExportTelemetry,
  isSentryEnabled: () => Boolean(SENTRY_DSN),
};
