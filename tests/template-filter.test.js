import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterTemplates, hiddenByRatioCount, templateRatio, ratioLabel, ratioFilterBypassed } from '../public/template-filter.js';

const LIB = [
  { id: 'blitz', name: 'Blitz', description: 'High energy', ratio: 'story' },
  { id: 'edm', name: 'EDM', description: 'Festival visuals', ratio: 'story' },
  { id: 'square', name: 'Square One', description: '', ratio: 'square' },
  { id: 'legacy', name: 'Legacy Poster', description: 'Older publish' }, // no ratio
];

test('search covers name and description, case and space insensitive', () => {
  assert.deepEqual(filterTemplates(LIB, { query: 'blitz' }).map((t) => t.id), ['blitz']);
  assert.deepEqual(filterTemplates(LIB, { query: '  FESTIVAL ' }).map((t) => t.id), ['edm']);
  assert.equal(filterTemplates(LIB, { query: '' }).length, 4);
});

test('an empty search is not a filter', () => {
  assert.equal(filterTemplates(LIB, { query: '   ' }).length, 4);
});

test('same-size ON hides templates of a different ratio', () => {
  const out = filterTemplates(LIB, { currentRatio: 'square', sameSizeOnly: true });
  assert.ok(!out.some((t) => t.id === 'blitz'), 'story template survived a square filter');
  assert.ok(out.some((t) => t.id === 'square'));
});

test('same-size OFF shows everything, which is the opt-in mismatch', () => {
  assert.equal(filterTemplates(LIB, { currentRatio: 'square', sameSizeOnly: false }).length, 4);
});

test('UNKNOWN ratio stays visible rather than being hidden', () => {
  // The catalog index carried no ratio at all until the server was taught to
  // surface it. Treating unknown as a mismatch would have emptied the panel
  // for the entire existing library — which reads as a broken panel, not as a
  // filter doing its job.
  const out = filterTemplates(LIB, { currentRatio: 'square', sameSizeOnly: true });
  assert.ok(out.some((t) => t.id === 'legacy'), 'unknown-ratio template was hidden');
});

test('same-size with no known scene ratio is a no-op, not an empty panel', () => {
  assert.equal(filterTemplates(LIB, { currentRatio: null, sameSizeOnly: true }).length, 4);
});

test('search and ratio compose', () => {
  const out = filterTemplates(LIB, { query: 'e', currentRatio: 'story', sameSizeOnly: true });
  assert.deepEqual(out.map((t) => t.id), ['blitz', 'edm', 'legacy']);
});

test('order is preserved, so featured-first survives filtering', () => {
  const out = filterTemplates(LIB, { currentRatio: 'story', sameSizeOnly: true });
  assert.deepEqual(out.map((t) => t.id), ['blitz', 'edm', 'legacy']);
});

test('hiddenByRatioCount reports what the toggle is costing', () => {
  // A filter with no visible cost is one people forget is on, then read the
  // small library as "there are barely any templates".
  assert.equal(hiddenByRatioCount(LIB, { currentRatio: 'square' }), 2);
  assert.equal(hiddenByRatioCount(LIB, { currentRatio: 'story' }), 1);
  assert.equal(hiddenByRatioCount(LIB, { currentRatio: null }), 0);
});

test('ratio is read from the index field or from nested settings', () => {
  assert.equal(templateRatio({ ratio: 'story' }), 'story');
  assert.equal(templateRatio({ settings: { currentRatio: 'square' } }), 'square');
  assert.equal(templateRatio({}), null);
  assert.equal(templateRatio(null), null);
});

test('bad input does not throw', () => {
  assert.deepEqual(filterTemplates(null, {}), []);
  assert.deepEqual(filterTemplates(undefined, { query: 'x' }), []);
  assert.equal(filterTemplates([null, { name: 'ok' }], { query: 'ok' }).length, 1);
});

test('ratio keys get a name a user recognises', () => {
  // "story" is an internal word. The one moment this shows up is telling
  // someone their canvas just changed size, where it explains nothing.
  assert.equal(ratioLabel('story'), '9:16');
  assert.equal(ratioLabel('square'), '1:1');
  assert.equal(ratioLabel('portrait'), '4:5');
  assert.equal(ratioLabel('unknown-key'), 'unknown-key', 'unknown keys pass through, not blank');
  assert.equal(ratioLabel(null), null);
});

// ── the ratio filter must never empty the panel ─────────────────────────────
//
// Shipped bug, found by a real user (2026-08-14): every published template is
// `story` (9:16) and a new scene defaults to `square` (1:1), so a brand-new
// user opening Templates for the first time saw "No templates match." — 100%
// of the time, with the whole library sitting behind a checkbox they had no
// reason to suspect. One user worked it out on their own; the rest see an empty
// library and conclude the product is broken.
//
// The filter's job is "don't silently rewrite my canvas size", which is worth
// doing when same-size templates exist. When none exist it has no useful work
// to do and only destroys discovery, so it yields.

test('falls back to all sizes when the ratio filter would hide everything', () => {
  const all = [
    { id: 'a', ratio: 'story' },
    { id: 'b', ratio: 'story' },
  ];
  const shown = filterTemplates(all, { currentRatio: 'square', sameSizeOnly: true });
  assert.equal(shown.length, 2, 'an empty library is worse than a wrong-size one');
});

test('still filters normally when at least one template matches', () => {
  const all = [
    { id: 'a', ratio: 'story' },
    { id: 'b', ratio: 'square' },
  ];
  const shown = filterTemplates(all, { currentRatio: 'square', sameSizeOnly: true });
  assert.deepEqual(shown.map((t) => t.id), ['b'], 'the fallback must not weaken a working filter');
});

// The fallback is about RATIO only. A search with no hits is the user's own
// query and must still return nothing, or the panel would ignore what they typed.
test('the fallback never overrides the search box', () => {
  const all = [{ id: 'a', name: 'Blitz', ratio: 'story' }];
  assert.equal(filterTemplates(all, { query: 'zzz', currentRatio: 'square', sameSizeOnly: true }).length, 0);
});

test('the fallback applies within the search results, not the whole library', () => {
  const all = [
    { id: 'a', name: 'Blitz', ratio: 'story' },
    { id: 'b', name: 'Other', ratio: 'square' },
  ];
  const shown = filterTemplates(all, { query: 'blitz', currentRatio: 'square', sameSizeOnly: true });
  assert.deepEqual(shown.map((t) => t.id), ['a'], 'searching Blitz must not surface Other');
});

test('hiddenByRatioCount reports nothing hidden once the fallback engages', () => {
  const all = [{ id: 'a', ratio: 'story' }, { id: 'b', ratio: 'story' }];
  assert.equal(hiddenByRatioCount(all, { currentRatio: 'square' }), 0,
    'claiming "2 in other sizes" while showing all of them would be a lie');
});

test('ratioFilterBypassed says when the panel is showing other sizes', () => {
  const onlyStory = [{ id: 'a', ratio: 'story' }];
  const mixed = [{ id: 'a', ratio: 'story' }, { id: 'b', ratio: 'square' }];
  assert.equal(ratioFilterBypassed(onlyStory, { currentRatio: 'square', sameSizeOnly: true }), true);
  assert.equal(ratioFilterBypassed(mixed, { currentRatio: 'square', sameSizeOnly: true }), false);
  assert.equal(ratioFilterBypassed(onlyStory, { currentRatio: 'square', sameSizeOnly: false }), false);
  assert.equal(ratioFilterBypassed([], { currentRatio: 'square', sameSizeOnly: true }), false,
    'an empty library is empty, not bypassed');
});

// The real numbers, so a regression is stated in the terms the bug appeared in.
test('the shipped library is visible on a default new scene', () => {
  const library = Array.from({ length: 25 }, (_, i) => ({ id: `t${i}`, ratio: 'story' }));
  const shown = filterTemplates(library, { currentRatio: 'square', sameSizeOnly: true });
  assert.equal(shown.length, 25, 'a new user must never see an empty template library');
});
