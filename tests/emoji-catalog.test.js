import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildEmojiCatalog, orderedEmojiGroups, emojiGroupLabel, searchEmoji,
} from '../public/emoji-catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EMOJI_DIR = path.join(ROOT, 'public/emoji');

const SAMPLE = [
  { slug: 'car', name: 'car', group: 'Travel & Places', keywords: ['vehicle'] },
  { slug: 'caterpillar', name: 'caterpillar', group: 'Animals & Nature', keywords: ['bug'] },
  { slug: 'racing-car', name: 'racing car', group: 'Travel & Places', keywords: ['speed'] },
  { slug: 'scarf', name: 'scarf', group: 'Objects', keywords: ['neck'] },
  { slug: 'taxi', name: 'taxi', group: 'Travel & Places', keywords: ['car', 'cab'] },
  { slug: 'grinning-face', name: 'grinning face', group: 'Smileys & Emotion', keywords: ['smile'] },
];

test('the catalog groups by Unicode group', () => {
  const cat = buildEmojiCatalog(SAMPLE);
  assert.deepEqual(cat['Travel & Places'].map(e => e.slug), ['car', 'racing-car', 'taxi']);
  assert.deepEqual(cat['Animals & Nature'].map(e => e.slug), ['caterpillar']);
});

test('an empty or missing manifest yields an empty catalog', () => {
  assert.deepEqual(buildEmojiCatalog([]), {});
  assert.deepEqual(buildEmojiCatalog(null), {});
});

test('groups come back in Unicode keyboard order, not alphabetical', () => {
  const cat = buildEmojiCatalog(SAMPLE);
  assert.deepEqual(orderedEmojiGroups(cat), ['Smileys & Emotion', 'Animals & Nature', 'Travel & Places', 'Objects']);
});

test('an unrecognised group sorts last rather than being dropped', () => {
  const cat = buildEmojiCatalog([...SAMPLE, { slug: 'x', name: 'x', group: 'Zebras' }]);
  assert.equal(orderedEmojiGroups(cat).at(-1), 'Zebras');
});

test('long Unicode group names get a short tab label', () => {
  assert.equal(emojiGroupLabel('Smileys & Emotion'), 'Smileys');
  assert.equal(emojiGroupLabel('Objects'), 'Objects');
});

test('search ranks an exact/prefix name match above an incidental one', () => {
  // The reason search is ranked and not just filtered: "car" must lead with
  // "car" itself, not with "scarf" or "racing car", which merely contain it.
  const hits = searchEmoji(SAMPLE, 'car').map(e => e.slug);
  assert.equal(hits[0], 'car');
  assert.ok(hits.indexOf('car') < hits.indexOf('scarf'), 'exact match beats a mid-word match');
  assert.ok(hits.indexOf('racing-car') < hits.indexOf('taxi'), 'name match beats keyword-only match');
});

test('search matches keywords too, so "cab" finds the taxi', () => {
  assert.deepEqual(searchEmoji(SAMPLE, 'cab').map(e => e.slug), ['taxi']);
});

test('search is case-insensitive and ignores surrounding whitespace', () => {
  assert.deepEqual(searchEmoji(SAMPLE, '  GRINNING ').map(e => e.slug), ['grinning-face']);
});

test('an empty query returns nothing rather than everything', () => {
  // The grid shows a category when nothing is typed; returning all 1,595
  // here would render the entire library on the first keystroke's backspace.
  assert.deepEqual(searchEmoji(SAMPLE, ''), []);
  assert.deepEqual(searchEmoji(SAMPLE, '   '), []);
});

test('search respects its limit', () => {
  const many = Array.from({ length: 500 }, (_, i) => ({ slug: `s${i}`, name: `smile ${i}`, group: 'Smileys & Emotion' }));
  assert.equal(searchEmoji(many, 'smile', 50).length, 50);
});

// ── The shipped assets ───────────────────────────────────────────────────────

test('every manifest entry has a matching SVG on disk', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EMOJI_DIR, 'manifest.json'), 'utf8'));
  assert.ok(manifest.length > 1000, `expected the full library, found ${manifest.length}`);
  const missing = manifest.filter(e => !fs.existsSync(path.join(EMOJI_DIR, `${e.slug}.svg`)));
  assert.deepEqual(missing.map(e => e.slug), [], 'manifest entries without a file would render as broken tiles');
});

test('every shipped emoji is a bare SVG with no executable surface', () => {
  // Same rule as the Elements library: these render as-is, so the markup
  // itself is what reaches the DOM.
  const files = fs.readdirSync(EMOJI_DIR).filter(f => f.endsWith('.svg'));
  for (const f of files) {
    const svg = fs.readFileSync(path.join(EMOJI_DIR, f), 'utf8');
    assert.doesNotMatch(svg, /<script|foreignObject|onload=|onerror=/i, `${f} has an executable surface`);
  }
});

test('every manifest entry carries the fields the picker renders', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EMOJI_DIR, 'manifest.json'), 'utf8'));
  for (const e of manifest) {
    assert.ok(e.slug && e.name && e.group, `incomplete entry: ${JSON.stringify(e)}`);
  }
});
