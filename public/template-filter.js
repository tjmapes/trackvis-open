// Search and ratio filtering for the templates panel.
//
// Pure: list in, list out. No DOM, no fetch. The panel decides what to show;
// this decides what qualifies, which is the part with rules worth pinning.
//
// The ratio rule is the one with a real decision in it. Polotno's answer to
// "this template is a different size than your design" is a default-ON toggle
// — "Show templates with the same size" — so a mismatch is something you opt
// into rather than something that silently rewrites your scene. That is the
// behaviour modelled here.

/**
 * Ratio a template will impose, or null when it does not say.
 *
 * The catalog index did not carry this at all until the server was taught to
 * surface it; older DB rows still may not. `null` therefore means UNKNOWN, not
 * "no ratio", and unknown is deliberately treated as "cannot prove a mismatch"
 * — see filterTemplates.
 */
export function templateRatio(tpl) {
  return tpl?.ratio ?? tpl?.settings?.currentRatio ?? null;
}

function matchesQuery(tpl, needle) {
  if (!needle) return true;
  const hay = `${tpl?.name ?? ''} ${tpl?.description ?? ''}`.toLowerCase();
  return hay.includes(needle);
}

/**
 * @param {Array<object>} templates
 * @param {object} opts
 * @param {string} [opts.query]          - free text over name + description
 * @param {string} [opts.currentRatio]   - the scene's ratio, e.g. 'story'
 * @param {boolean} [opts.sameSizeOnly]  - the toggle; default ON at the caller
 * @returns {Array<object>} filtered, original order preserved
 */
export function filterTemplates(templates, { query = '', currentRatio = null, sameSizeOnly = false } = {}) {
  const needle = String(query ?? '').trim().toLowerCase();
  const list = Array.isArray(templates) ? templates : [];

  // The search is the user's own instruction and is never second-guessed.
  const byQuery = list.filter((tpl) => matchesQuery(tpl, needle));
  if (!sameSizeOnly || !currentRatio) return byQuery;

  const sameSize = byQuery.filter((tpl) => {
    const r = templateRatio(tpl);
    // Unknown ratio stays VISIBLE. Hiding it would empty the panel for every
    // template published before the server surfaced ratio — a filter that
    // hides most of the library is read as a broken panel, not as a filter.
    // A wrong-ratio apply is recoverable (undo, and the ratio is restored with
    // the rest of the scene); a library that looks empty is not actionable.
    if (r == null) return true;
    return r === currentRatio;
  });

  // The filter YIELDS rather than showing nothing.
  //
  // Shipped bug, reported by a real user on 2026-08-14: all 25 published
  // templates are `story` and a new scene defaults to `square`, so every
  // first-time visitor who opened Templates saw "No templates match." with the
  // entire library hidden behind a checkbox they had no reason to suspect. One
  // user worked it out; everyone else sees an empty library and concludes the
  // product is broken.
  //
  // Guarding against a mismatch is worth doing when same-size templates exist.
  // When none do, the filter has no useful work left and only destroys
  // discovery — so it steps aside. The panel says so (ratioFilterBypassed), and
  // a wrong-size apply remains undoable, which an empty panel never was.
  return sameSize.length ? sameSize : byQuery;
}

/**
 * Is the panel showing other sizes because nothing matched the scene's ratio?
 *
 * Exists so the UI can say that plainly. Silently ignoring a ticked checkbox
 * would trade one confusing state for another.
 */
export function ratioFilterBypassed(templates, { query = '', currentRatio = null, sameSizeOnly = false } = {}) {
  if (!sameSizeOnly || !currentRatio) return false;
  const needle = String(query ?? '').trim().toLowerCase();
  const list = Array.isArray(templates) ? templates : [];
  const byQuery = list.filter((tpl) => matchesQuery(tpl, needle));
  if (!byQuery.length) return false;      // an empty library is empty, not bypassed
  return !byQuery.some((tpl) => {
    const r = templateRatio(tpl);
    return r == null || r === currentRatio;
  });
}

/**
 * How many templates the toggle is currently hiding.
 *
 * The panel needs this to say "3 more in other sizes" rather than leaving the
 * user to wonder whether the library is small or the filter is on. A filter
 * with no visible cost is a filter people forget is enabled.
 */
export function hiddenByRatioCount(templates, { query = '', currentRatio = null } = {}) {
  const all = filterTemplates(templates, { query, currentRatio, sameSizeOnly: false });
  const same = filterTemplates(templates, { query, currentRatio, sameSizeOnly: true });
  return all.length - same.length;
}

/**
 * Human name for a ratio key.
 *
 * The keys are internal words ("story"), but what a user recognises is the
 * shape — and the one moment this matters is being told their canvas size just
 * changed, where "story" explains nothing.
 */
const RATIO_LABELS = { square: '1:1', portrait: '4:5', story: '9:16' };

export function ratioLabel(key) {
  return RATIO_LABELS[key] || key || null;
}
