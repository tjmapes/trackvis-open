// Feedback for publishing a template to the public library.
//
// This used to be a `#hint` text node that auto-cleared after 5 seconds — the
// only trace of a failed publish. "Chicago gig" failed the client-side
// pre-flight check (a visible layer had no image) and the only record was
// that hint, gone five seconds later; nothing reached Sentry because the
// error never left the try/catch it was thrown inside. A toast that stays
// until dismissed, plus an explicit capture, replaces both problems with one
// change.

import { showToast } from './toast.js';

export function reportPublishSuccess(name) {
  // A success — plain info toast, NOT the red one. This module used to run its
  // own toast() that toggled text-bg-dark/text-bg-danger, which could not
  // clear the shared tv-toast-error class an earlier error toast left on the
  // element, so "published" rendered red with a warning icon.
  showToast(name ? `"${name}" published` : 'Template published');
}

/**
 * @param {Error} err
 * @param {string[]} [missingLayers] - layer ids the pre-flight check named,
 *   shown as a second line so the failure says what to fix, not just that
 *   something broke.
 */
export function reportPublishFailure(err, missingLayers = []) {
  console.error('[template] publish failed:', err);
  const message = String(err?.message || err).replace(/\.?$/, '.');
  const detail = missingLayers.length ? ` Missing: ${missingLayers.join(', ')}.` : '';
  showToast(`Publish failed: ${message}${detail}`, { severity: 'error', reason: 'publish-failed' });
  // Client-thrown (the pre-flight check throws before any request goes out),
  // so window.onerror never sees it — capture explicitly. error-reporting.js
  // buffers until Sentry's DSN arrives, same as a boot-time error.
  window.tvCaptureError?.(err, { route: 'publish-template', missingLayers });
}
