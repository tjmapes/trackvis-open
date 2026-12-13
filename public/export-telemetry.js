// Server-side export-outcome beacon.
//
// The client already reports export outcomes to the optional window.tvCapture
// hook (reportExport) and failures to Sentry. A content blocker or a dead network drops all of that
// silently — which is exactly the situation we most need data for. A beacon to
// our OWN origin is the one channel that still lands often enough to keep
// browser + OS + which path ran attached to every export. That is the data we
// did not have for the recurring "video in preview, gone from the download"
// reports.
//
// Not pure (touches navigator / fetch), but deliberately kept out of
// export-pipeline.js: it is glue, not export logic, and the pipeline file is
// under a shrinking line budget.

const TELEMETRY_URL = '/telemetry/export';

/** Best-effort browser + OS strings, from UA-CH where available. */
function clientAgent() {
  const uad = typeof navigator !== 'undefined' ? navigator.userAgentData : null;
  return {
    browser: (uad?.brands?.map((b) => `${b.brand} ${b.version}`).join(', '))
      || (typeof navigator !== 'undefined' ? navigator.userAgent : '') || null,
    os: uad?.platform || (typeof navigator !== 'undefined' ? navigator.platform : '') || null,
  };
}

/**
 * Fire the beacon. Never throws.
 *
 * @param {object} fields   - path / outcome / muxerFallback / fallbackReason /
 *                            blobBytes / error — whatever the call site knows.
 * @param {object} context  - { ratio, durationSec, videoLayerReadyStates } from
 *                            the live app, gathered by the caller.
 */
export function sendExportTelemetry(fields = {}, context = {}) {
  try {
    const readyStates = Array.isArray(context.videoLayerReadyStates) ? context.videoLayerReadyStates : [];
    const payload = {
      ...clientAgent(),
      webcodecsSupported: typeof VideoEncoder !== 'undefined',
      ratio: context.ratio || null,
      durationSec: Number.isFinite(context.durationSec) ? Math.round(context.durationSec) : undefined,
      videoLayerCount: readyStates.length,
      videoLayerReadyStates: readyStates,
      ...fields,
    };
    const body = new Blob([JSON.stringify(payload)], { type: 'application/json' });
    if (!navigator.sendBeacon?.(TELEMETRY_URL, body)) {
      void fetch(TELEMETRY_URL, {
        method: 'POST', body, keepalive: true,
        headers: { 'Content-Type': 'application/json' },
      }).catch(() => {});
    }
  } catch (_) { /* telemetry must never break an export */ }
}
