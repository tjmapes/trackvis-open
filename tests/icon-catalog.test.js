import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIconFilename, buildIconCatalog, brandColorFor, DEFAULT_ICON_COLOR,
  recolorSvgMarkup, isValidCssColor, svgToDataUri,
} from '../public/icon-catalog.js';

// The catalogue IS the directory listing — naming carries the metadata, so
// dropping a file in adds an icon with no code change. These tests pin the
// naming contract, because a silent parse failure means an icon the owner added
// simply never appears and nothing says why.

test('parses platform and shape out of a filename', () => {
  assert.deepEqual(parseIconFilename('spotify-icon.svg'), {
    file: 'spotify-icon.svg', platform: 'spotify', name: 'Spotify',
    shape: 'icon', color: '#1ed760',
  });
  assert.equal(parseIconFilename('spotify-logo.svg').shape, 'logo');
});

test('multi-word platforms survive, since the shape anchors the parse', () => {
  // "apple-music-icon" must not be read as platform "apple".
  const e = parseIconFilename('apple-music-icon.svg');
  assert.equal(e.platform, 'apple-music');
  assert.equal(e.name, 'Apple Music');
  assert.equal(e.shape, 'icon');
});

test('unrecognised files are rejected, not guessed at', () => {
  // A README or a stray asset must not become a broken picker tile. The old
  // -mono/-white suffixes are gone with the one-file-per-shape rule, so a
  // leftover file named that way must not silently reappear as "Spotify Icon".
  for (const f of ['README.md', 'spotify.svg', 'notes.txt', 'icon.svg', '',
                   null, undefined, 'x-banner.svg', 'spotify-icon-mono.svg']) {
    assert.equal(parseIconFilename(f), null, `${f} should not parse`);
  }
});

test('display names are humanised, not raw slugs', () => {
  assert.equal(parseIconFilename('youtube-music-icon.svg').name, 'YouTube Music');
  assert.equal(parseIconFilename('soundcloud-icon.svg').name, 'SoundCloud');
  // A platform with no explicit mapping still title-cases sensibly.
  assert.equal(parseIconFilename('napster-icon.svg').name, 'Napster');
  assert.equal(parseIconFilename('some-new-thing-logo.svg').name, 'Some New Thing');
});

test('brand color is the starting color, with a fallback for unknowns', () => {
  // It is only a default — the layer's Adjust tab changes it to anything.
  assert.equal(brandColorFor('spotify'), '#1ed760');
  assert.equal(brandColorFor('napster'), DEFAULT_ICON_COLOR);
  assert.ok(isValidCssColor(brandColorFor('deezer')));
});

test('the catalogue splits into symbols and wordmarks', () => {
  const cat = buildIconCatalog([
    'spotify-icon.svg', 'spotify-logo.svg', 'bandcamp-icon.svg', 'README.md',
  ]);
  assert.deepEqual(cat.icon.map(e => e.platform), ['spotify', 'bandcamp']);
  assert.deepEqual(cat.logo.map(e => e.platform), ['spotify']);
});

test('platform order is curated, with unknowns after in alphabetical order', () => {
  // Spotify first because that is what people reach for; a platform nobody
  // listed still appears rather than being dropped.
  const cat = buildIconCatalog([
    'zzz-icon.svg', 'deezer-icon.svg', 'spotify-icon.svg', 'aaa-icon.svg',
  ]);
  assert.deepEqual(cat.icon.map(e => e.platform), ['spotify', 'deezer', 'aaa', 'zzz']);
});

test('an empty or missing listing yields empty tabs, not a crash', () => {
  for (const input of [[], null, undefined]) {
    assert.deepEqual(buildIconCatalog(input), { icon: [], logo: [] });
  }
});

test('the real filenames in the repo all parse', () => {
  // The set actually shipped. If someone renames a file to something the parser
  // rejects, this fails rather than the icon quietly vanishing from the picker.
  const real = [
    'apple-music-icon.svg',
    'bandcamp-icon.svg', 'bandcamp-logo.svg',
    'deezer-icon.svg',
    'soundcloud-icon.svg', 'soundcloud-logo.svg',
    'spotify-icon.svg', 'spotify-logo.svg',
    'tidal-icon.svg', 'tidal-logo.svg',
    'youtube-icon.svg', 'youtube-logo.svg',
    'youtube-music-icon.svg',
    'youtube-shorts-icon.svg',
  ];
  for (const f of real) assert.ok(parseIconFilename(f), `${f} failed to parse`);
  const cat = buildIconCatalog(real);
  assert.equal(cat.icon.length, 9, 'expected 9 symbols');
  assert.equal(cat.logo.length, 5, 'expected 5 wordmarks');
});

// ── Recoloring ───────────────────────────────────────────────────────────────

test('recoloring substitutes every currentColor', () => {
  const svg = '<svg><path fill="currentColor"/><path stroke="currentColor"/></svg>';
  assert.equal(recolorSvgMarkup(svg, '#ff0000'),
    '<svg><path fill="#ff0000"/><path stroke="#ff0000"/></svg>');
});

test('a non-hex color is refused rather than injected', () => {
  // The value lands inside markup loaded as an image, so an unvalidated string
  // is a markup-injection hole. Refusing leaves the mark in its authored state.
  const svg = '<svg><path fill="currentColor"/></svg>';
  for (const bad of ['"/><script>x</script>', 'red', '#fff', '#12345', 'rgb(0,0,0)', '', null, 42]) {
    assert.equal(recolorSvgMarkup(svg, bad), svg, `${bad} should be refused`);
  }
  assert.equal(recolorSvgMarkup(null, '#ffffff'), '');
});

test('hex validation accepts brand colors and shrugs off whitespace', () => {
  assert.ok(isValidCssColor('  #ABCDEF  '));
  assert.ok(isValidCssColor('#AbCdEf'));
  assert.ok(isValidCssColor(DEFAULT_ICON_COLOR));
});

test('data URI round-trips the markup exactly', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path fill="#693bff" d="M0 0h1v1z"/></svg>';
  const uri = svgToDataUri(svg);
  assert.ok(uri.startsWith('data:image/svg+xml;charset=utf-8,'));
  // The '#' in a hex fill would terminate the URI as a fragment if unencoded —
  // which silently yields a blank image rather than an error.
  assert.ok(!uri.slice(33).includes('#'));
  assert.equal(decodeURIComponent(uri.slice(33)), svg);
});
