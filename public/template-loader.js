export async function fetchManifest() {
  const res = await fetch('/templates/index.json', { cache: 'no-store' });
  if (!res.ok) throw new Error('Could not load template catalog');
  return res.json();
}

// Speculatively-fetched template JSON, keyed by id.
//
// `fetchTemplate` deliberately sends `cache: 'no-store'` — the admin editor
// publishes to these URLs and applying a stale template is the kind of bug that
// takes a day to find. That also means an HTTP-level prefetch would be thrown
// away and the click would refetch, so warming has to be held here instead.
//
// Two rules keep it from becoming a staleness bug in its own right:
//
//   - Entries are SINGLE USE. `fetchTemplate` deletes on read, so a warmed
//     response can only ever satisfy the click it was warmed for.
//   - Entries EXPIRE. A hover the user never followed up on is stale within a
//     minute, well inside "went to lunch and came back" territory.
//
// Anything outside that window takes the normal no-store path.
const warmed = new Map();
const WARM_TTL_MS = 60_000;

/**
 * Fetches a template into the warm cache without consuming it.
 *
 * Safe to call repeatedly: an id already warming returns the in-flight promise
 * rather than issuing a second request.
 *
 * @param {string} id
 * @returns {Promise<object>} The template, also left in the warm cache.
 */
export function warmTemplate(id) {
  const hit = warmed.get(id);
  if (hit && Date.now() - hit.at < WARM_TTL_MS) return hit.promise;
  const promise = fetchTemplateFresh(id);
  warmed.set(id, { at: Date.now(), promise });
  // A prefetch that fails must not poison the id or surface as an unhandled
  // rejection — drop it and let the real fetch report the problem.
  promise.catch(() => warmed.delete(id));
  return promise;
}

/** Discards warmed entries — call after a template is saved or published. */
export function clearWarmedTemplates() {
  warmed.clear();
}

async function fetchTemplateFresh(id) {
  const res = await fetch(`/templates/${id}.json`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Template not found: ${id}`);
  return res.json();
}

export async function fetchTemplate(id) {
  const hit = warmed.get(id);
  warmed.delete(id);                                   // single use, always
  if (hit && Date.now() - hit.at < WARM_TTL_MS) {
    try { return await hit.promise; } catch (_) { /* fall through to a fresh fetch */ }
  }
  return fetchTemplateFresh(id);
}

export const TrackVisTemplates = { fetchManifest, fetchTemplate, warmTemplate, clearWarmedTemplates };

// Bridge shim for classic consumers. Remove in Phase C.
window.TrackVisTemplates = TrackVisTemplates;
