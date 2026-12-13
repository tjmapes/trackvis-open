// Fluent Emoji catalogue — grouping, ordering and search. Pure: no DOM, no
// fetch. The assets are Microsoft's Fluent Emoji (MIT), Flat style, default
// skin tone only, in public/emoji/ with a manifest.json carrying each one's
// name, group and keywords.
//
// Flat rather than Color (3D): the Color set's SVGs are far heavier —
// nested gradients and filters per file — and at 1,595 tiles that is the
// difference between a picker that opens instantly and one that stalls.
// Default tone only for the same reason: the six-tone variants would take
// the library past 3,000 files for a choice this picker does not offer.

/** Unicode's own ordering — the sequence every emoji keyboard uses, so it is
 *  the one users can navigate without reading the labels. */
const GROUP_ORDER = [
  'Smileys & Emotion',
  'People & Body',
  'Animals & Nature',
  'Food & Drink',
  'Activities',
  'Travel & Places',
  'Objects',
  'Symbols',
  'Flags',
];

/** Shorter tab labels — the full Unicode group names do not fit a tab strip. */
const GROUP_LABELS = {
  'Smileys & Emotion': 'Smileys',
  'People & Body': 'People',
  'Animals & Nature': 'Nature',
  'Food & Drink': 'Food',
  'Travel & Places': 'Travel',
};

export function emojiGroupLabel(group) {
  return GROUP_LABELS[group] || group;
}

/** Group a manifest into { group: [entries...] }, preserving manifest order
 *  (already alphabetical by slug) within each group. */
export function buildEmojiCatalog(manifest) {
  const byGroup = {};
  for (const e of manifest || []) {
    if (!e?.slug) continue;
    (byGroup[e.group || 'Other'] ||= []).push(e);
  }
  return byGroup;
}

/** Groups present, in Unicode order; anything unrecognised sorts after, A-Z. */
export function orderedEmojiGroups(byGroup) {
  const rank = g => {
    const i = GROUP_ORDER.indexOf(g);
    return i === -1 ? GROUP_ORDER.length : i;
  };
  return Object.keys(byGroup || {}).sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/**
 * Search by name and keywords.
 *
 * Ranked, not just filtered: a name that STARTS with the query beats one
 * that merely contains it, which beats a keyword-only match. Searching
 * "car" should lead with "car", not "caterpillar" — plain substring
 * filtering buries the obvious answer among incidental matches.
 */
export function searchEmoji(manifest, query, limit = 200) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return [];
  const scored = [];
  for (const e of manifest || []) {
    const name = (e.name || '').toLowerCase();
    let score = -1;
    if (name === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.includes(q)) score = 2;
    else if ((e.keywords || []).some(k => String(k).toLowerCase().includes(q))) score = 3;
    if (score >= 0) scored.push({ entry: e, score });
  }
  scored.sort((a, b) => a.score - b.score || a.entry.name.localeCompare(b.entry.name));
  return scored.slice(0, limit).map(s => s.entry);
}
