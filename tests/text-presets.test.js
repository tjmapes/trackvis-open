import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TEXT_PRESETS, PRESET_BANDS, presetsInBand, presetById,
  presetStyle, presetText, centeredPlacement,
} from '../public/text-presets.js';
import { FONT_FAMILIES } from '../public/fonts.js';

// The fields a preset is allowed to carry. Anything outside this list is either
// a colour (deliberately excluded — see the module header) or a position, which
// centeredPlacement owns. A typo'd key would otherwise sit in the data silently
// doing nothing.
const ALLOWED = new Set([
  'family', 'size', 'bold', 'italic', 'textTransform', 'rotation', 'wrapWidth',
  'loopEffect', 'shakeIntensity', 'glowIntensity', 'marqueeSpeed', 'breatheSpeed',
  'introAnimStyle',
]);

test('every preset has a unique id', () => {
  const ids = TEXT_PRESETS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every preset belongs to a declared band', () => {
  const bands = new Set(PRESET_BANDS.map((b) => b.id));
  for (const p of TEXT_PRESETS) assert.ok(bands.has(p.band), `${p.id} band ${p.band}`);
});

test('every band has presets', () => {
  for (const b of PRESET_BANDS) assert.ok(presetsInBand(b.id).length > 0, b.id);
});

test('presets carry only styling fields', () => {
  for (const p of TEXT_PRESETS) {
    for (const k of Object.keys(p.style)) {
      assert.ok(ALLOWED.has(k), `${p.id} has disallowed field ${k}`);
    }
  }
});

// The whole argument for excluding colour is that a baked colour lands
// unreadable on a user's photo as often as not. That must stay true in the data.
test('no preset carries a colour', () => {
  for (const p of TEXT_PRESETS) {
    assert.equal(p.style.color, undefined, p.id);
    assert.equal(p.style.x, undefined, p.id);
    assert.equal(p.style.y, undefined, p.id);
  }
});

test('every preset names a family and a positive size', () => {
  for (const p of TEXT_PRESETS) {
    assert.equal(typeof p.style.family, 'string', p.id);
    assert.ok(p.style.size > 0, p.id);
  }
});

// Bands are a size hierarchy, not decoration: display must actually be bigger
// than title, and title bigger than body, or the panel teaches the wrong thing.
test('bands are ordered by size with no overlap', () => {
  const range = (band) => {
    const sizes = presetsInBand(band).map((p) => p.style.size);
    return { min: Math.min(...sizes), max: Math.max(...sizes) };
  };
  const display = range('display');
  const title = range('title');
  const body = range('body');
  assert.ok(display.min > title.max, `display ${display.min} vs title ${title.max}`);
  assert.ok(title.min > body.max, `title ${title.min} vs body ${body.max}`);
});

// layerFontCss falls back to the default family for an unknown key, so a
// misspelled font here would not throw — it would just quietly render every
// preset in the wrong typeface, which is exactly the bug nobody notices.
test('every preset font is registered in FONT_FAMILIES', () => {
  for (const p of TEXT_PRESETS) {
    assert.ok(FONT_FAMILIES[p.style.family], `${p.id} names unregistered font ${p.style.family}`);
  }
});

test('presetById finds and misses cleanly', () => {
  assert.equal(presetById('pixel').label, 'Pixel');
  assert.equal(presetById('nope'), null);
});

test('presetStyle returns a fresh object each call', () => {
  const p = presetById('pixel');
  const a = presetStyle(p);
  const b = presetStyle(p);
  assert.notEqual(a, b);
  a.size = 1;
  assert.equal(presetStyle(p).size, 178, 'library was mutated by an edit to a copy');
  assert.equal(p.style.size, 178);
});

test('presetStyle handles junk', () => {
  assert.equal(presetStyle(null), null);
  assert.equal(presetStyle({}), null);
});

test('presetText falls back for an unknown band', () => {
  assert.equal(typeof presetText(presetById('anton-caps')), 'string');
  assert.ok(presetText({ band: 'nonsense' }).length > 0);
});

// --- placement ---

test('centeredPlacement pairs x with align', () => {
  const p = centeredPlacement({ canvasH: 1920, blockH: 200 });
  assert.equal(p.x, 0.5);
  assert.equal(p.align, 'center');
});

test('centeredPlacement offsets y by half the block height', () => {
  const p = centeredPlacement({ canvasH: 1000, blockH: 200 });
  // top at 0.4 puts a 200px block's centre on the 500px midline
  assert.equal(p.y, 0.4);
});

test('centeredPlacement degrades to the midline without a measurement', () => {
  assert.equal(centeredPlacement().y, 0.5);
  assert.equal(centeredPlacement({ canvasH: 1920 }).y, 0.5);
  assert.equal(centeredPlacement({ blockH: 100 }).y, 0.5);
  assert.equal(centeredPlacement({ canvasH: 0, blockH: 100 }).y, 0.5);
});

test('centeredPlacement never returns NaN or an off-canvas y', () => {
  const cases = [
    { canvasH: 1920, blockH: 5000 },   // block taller than the artboard
    { canvasH: 1920, blockH: -10 },
    { canvasH: -100, blockH: 100 },
    { canvasH: 1920, blockH: NaN },
  ];
  for (const c of cases) {
    const { y } = centeredPlacement(c);
    assert.ok(Number.isFinite(y), JSON.stringify(c));
    assert.ok(y >= 0.02 && y <= 0.98, `${JSON.stringify(c)} -> ${y}`);
  }
});
