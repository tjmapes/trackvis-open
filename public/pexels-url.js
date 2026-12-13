// Route stock-media file URLs through the same-origin proxy.
//
// Pexels' (and Vimeo's) CDN CORS response is intermittent: a <video
// crossorigin="anonymous"> or a fetch() against videos.pexels.com works most
// of the time and then, for one export on one network, doesn't — the video
// plays fine in the editor but is missing from the download, because the
// export's per-frame draw silently skips a <video> that never reached
// readyState 2. Every real "elements didn't come through" report has been
// this.
//
// The server already exposes /pexels/video (host-allowlisted, streaming,
// Range-forwarding). A URL rewritten to point at it is same-origin, so there
// is no CORS check to fail — ever. This function is the single normaliser;
// applyLoadedVideo() runs every incoming URL through it, which covers the
// picker, scene restore, template apply and layer duplication in one place.
//
// Pure: no DOM, runnable under node --test.

const PROXY_HOSTS = new Set(['videos.pexels.com', 'player.vimeo.com']);

/**
 * @param {string} url - a media URL (absolute http(s), a blob:, a data:, or an
 *   already-proxied /pexels/video path).
 * @returns {string} the proxied path for a known stock host, else `url` untouched.
 */
export function proxiedMediaUrl(url) {
  if (!url || typeof url !== 'string') return url;
  if (url.startsWith('/pexels/video')) return url; // already proxied — idempotent
  let host;
  try { host = new URL(url).hostname; } catch { return url; } // relative / blob: / data:
  return PROXY_HOSTS.has(host) ? `/pexels/video?url=${encodeURIComponent(url)}` : url;
}
