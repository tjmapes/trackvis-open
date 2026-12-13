// The app's one notification surface.
//
// Severity sets the visual weight AND how long it stays. The old showToast
// had a single style (dark, 2.5s, no wrap) and errors were split between it
// and `hint` — the near-invisible status line top-left. A "that video is
// 406 MB" reject landing in `hint` for 2.5s is how a hard block goes
// unnoticed. Now every roadblock comes through here as `error`: it does not
// auto-dismiss, it wraps, and it is red.
//
//   info  — a confirmation ("copied to clipboard"). 2.5s, dark, no wrap.
//   warn  — accepted but worth knowing ("large video, may be slow"). 5s.
//   error — nothing happened and the user must act. Stays until dismissed.
//
// `reason` (warn/error only) fires the analytics event. The message text is
// never sent — it can carry a filename or a song title.

const DELAY = { info: 2500, warn: 5000, error: 8000 };

/**
 * @param {string} message
 * @param {{severity?: 'info'|'warn'|'error', reason?: string, extra?: object,
 *          persist?: boolean} | string} [opts]  a bare string is the legacy
 *          `reason` argument (showToast(msg, 'reason', extra))
 */
export function showToast(message, opts = {}) {
  if (typeof opts === 'string') opts = { reason: opts, extra: arguments[2] };
  const severity = opts.severity || (opts.reason ? 'warn' : 'info');

  const el = document.getElementById('tvToast');
  const body = document.getElementById('tvToastBody');
  if (!el || !body) return;

  body.textContent = message;
  el.classList.remove('tv-toast-info', 'tv-toast-warn', 'tv-toast-error');
  el.classList.add(`tv-toast-${severity}`);

  const persist = opts.persist ?? (severity === 'error');
  // Bootstrap caches the instance with its FIRST config, so autohide/delay
  // set on a later call are ignored unless the instance is recreated.
  try { bootstrap.Toast.getInstance(el)?.dispose(); } catch (_) {}
  new bootstrap.Toast(el, { autohide: !persist, delay: DELAY[severity] || 2500 }).show();

  if (opts.reason) {
    window.tvCapture?.('warning_shown', { reason: opts.reason, severity, ...(opts.extra || {}) });
  }
}
