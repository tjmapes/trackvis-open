import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeStroke, normalizeTextBg, strokeWidthPx, strokeStampOffsets,
  bgPadding, bgCornerRadius, textBgRects, hexToRgba,
  STROKE_DEFAULTS, TEXT_BG_DEFAULTS,
} from '../public/text-decoration-math.js';

// Stroke and background box for text layers. Written before any of it was
// wired up, per the pure-module rule — the arithmetic is the half that can be
// checked without a browser, and it is where the bugs live.

// ── Normalisation ────────────────────────────────────────────────────────────

test('missing or junk settings fall back to the defaults', () => {
  // A layer saved before this feature existed has no stroke/bg fields at all,
  // and must render exactly as it did before.
  for (const v of [undefined, null, 'nope', 42, []]) {
    assert.deepEqual(normalizeStroke(v), { ...STROKE_DEFAULTS });
  }
  assert.deepEqual(normalizeTextBg(undefined), { ...TEXT_BG_DEFAULTS });
  assert.equal(normalizeStroke({}).width, 0, 'default stroke must be off');
  assert.equal(normalizeTextBg({}).enabled, false, 'default background must be off');
});

test('out-of-range values are clamped, not trusted', () => {
  assert.equal(normalizeStroke({ width: 400 }).width, 100);
  assert.equal(normalizeStroke({ width: -20 }).width, 0);
  assert.equal(normalizeTextBg({ roundness: 999, spread: -5, opacity: 250 }).roundness, 100);
  assert.equal(normalizeTextBg({ roundness: 999, spread: -5, opacity: 250 }).spread, 0);
  assert.equal(normalizeTextBg({ roundness: 999, spread: -5, opacity: 250 }).opacity, 100);
});

test('a non-hex color is refused rather than passed to the canvas', () => {
  assert.equal(normalizeStroke({ color: 'red' }).color, '#000000');
  assert.equal(normalizeStroke({ color: '#ABCDEF' }).color, '#ABCDEF');
  assert.equal(normalizeTextBg({ color: '#fff' }).color, '#000000');
});

test('opacity defaults to fully opaque when absent', () => {
  // Not 0 — a background that defaults to invisible reads as "the control is
  // broken" the first time someone turns it on.
  assert.equal(normalizeTextBg({ enabled: true }).opacity, 100);
});

// ── Stroke ───────────────────────────────────────────────────────────────────

test('stroke width scales with font size, so it survives a size change', () => {
  // An absolute px width would look right at one size and wrong at every
  // other, and font sizes are the one thing an aspect switch does not rescale.
  assert.equal(strokeWidthPx(100, 100), 16);
  assert.equal(strokeWidthPx(50, 100), 8);
  assert.equal(strokeWidthPx(100, 200), 32);
  assert.equal(strokeWidthPx(0, 100), 0);
});

test('a zero-width stroke produces no stamps at all', () => {
  // The renderer skips the whole pass on an empty array, so "off" costs
  // nothing per frame.
  assert.deepEqual(strokeStampOffsets(0), []);
  assert.deepEqual(strokeStampOffsets(-5), []);
  assert.deepEqual(strokeStampOffsets(NaN), []);
});

test('stamps form concentric rings, not one ring', () => {
  // A single ring at the full radius leaves a notch where a sharp convex
  // corner falls between two angular samples — confirmed visually at 40px.
  // Inner rings fill the dilation at every radius, which is the actual fix.
  const offsets = strokeStampOffsets(20);
  const radii = new Set(offsets.map(o => Math.hypot(o.x, o.y).toFixed(3)));
  assert.equal(radii.size, 4, 'expected four distinct ring radii');
  const sorted = [...radii].map(Number).sort((a, b) => a - b);
  assert.ok(Math.abs(sorted[3] - 20) < 1e-9, 'outermost ring must reach the full radius');
  assert.ok(Math.abs(sorted[0] - 5) < 1e-9, 'innermost ring at a quarter of it');
});

test('no stamp ever exceeds the requested radius', () => {
  // Overshoot would make the stroke wider than the control says, and would
  // spill outside whatever bounds the caller reserved for it.
  for (const r of [1, 7, 20, 64]) {
    for (const o of strokeStampOffsets(r)) {
      assert.ok(Math.hypot(o.x, o.y) <= r + 1e-9, `stamp outside radius ${r}`);
    }
  }
});

test('sample count grows with radius but stays bounded at small ones', () => {
  // This runs per line per frame: a 2px stroke does not need 90 stamps.
  const small = strokeStampOffsets(2).length;
  const large = strokeStampOffsets(40).length;
  assert.ok(small < large, 'more samples for a wider stroke');
  assert.ok(small <= 60, `a 2px stroke should stay cheap, got ${small}`);
});

// ── Background box ───────────────────────────────────────────────────────────

test('padding scales with font size and is wider than it is tall', () => {
  // Matches how a caption chip actually looks — generous side padding, tight
  // above and below.
  const p = bgPadding(100, 100);
  assert.equal(p.x, 50);
  assert.equal(p.y, 35);
  assert.deepEqual(bgPadding(0, 100), { x: 0, y: 0 });
});

test('roundness 100 is exactly a pill, not an arbitrary px cap', () => {
  // Half the box height is the largest radius that still means anything; a
  // fixed px cap would look different at every font size.
  assert.equal(bgCornerRadius(100, 80), 40);
  assert.equal(bgCornerRadius(50, 80), 20);
  assert.equal(bgCornerRadius(0, 80), 0);
});

test('one rect per line, positioned for the layer alignment', () => {
  // The renderer draws with textAlign set and the anchor at x = 0, so these
  // rects use the same convention and need no translation at the call site.
  // ascentTop/descentTop are 'top'-baseline-relative ink extents: the box
  // sits from `i*lineH - ascentTop - padY` and is `ascentTop+descentTop+2padY`
  // tall, so padY lands equally above and below the glyph ink.
  const args = { lineWidths: [100, 60], lineH: 50, ascentTop: 8, descentTop: 32, padX: 5, padY: 2 };
  const left = textBgRects({ ...args, align: 'left' });
  assert.equal(left.length, 2);
  // y = 0 - 8 - 2 = -10; h = 8 + 32 + 4 = 44.
  assert.deepEqual(left[0], { x: -5, y: -10, w: 110, h: 44 });
  // y = 50 - 8 - 2 = 40.
  assert.deepEqual(left[1], { x: -5, y: 40, w: 70, h: 44 });

  const center = textBgRects({ ...args, align: 'center' });
  assert.equal(center[0].x, -55);
  assert.equal(center[1].x, -35);

  const right = textBgRects({ ...args, align: 'right' });
  assert.equal(right[0].x, -105);
  assert.equal(right[1].x, -65);
});

test('padY lands equally above and below the ink', () => {
  // The whole point of the fix: measured from the same 'top' baseline the
  // glyphs draw at, the box's top gap and bottom gap are both exactly padY.
  const [r] = textBgRects({ lineWidths: [100], lineH: 50, ascentTop: 10, descentTop: 90, padY: 14 });
  const inkTop = 0 - 10;         // ink reaches 10px above the i*lineH origin
  const inkBottom = 0 + 90;      // and 90px below it
  assert.equal(inkTop - r.y, 14);            // top gap == padY
  assert.equal((r.y + r.h) - inkBottom, 14); // bottom gap == padY
});

test('each line gets its own box, so ragged text has no empty wedges', () => {
  // A single box around the whole block leaves a big dead area beside the
  // short line. Per-line boxes are what the reference does.
  const rects = textBgRects({ lineWidths: [300, 40], lineH: 50, ascentTop: 30, descentTop: 10 });
  assert.notEqual(rects[0].w, rects[1].w);
});

test('a blank line is a gap, not a floating bar', () => {
  const rects = textBgRects({ lineWidths: [100, 0, 80], lineH: 50, ascentTop: 30, descentTop: 10 });
  assert.equal(rects.length, 2);
  // The third line keeps its own row position — the gap is not closed up.
  // y = 2*lineH - ascentTop = 100 - 30 = 70.
  assert.equal(rects[1].y, 70);
});

test('an empty or missing line list yields nothing to draw', () => {
  assert.deepEqual(textBgRects({ lineWidths: [], lineH: 50, ascentTop: 30, descentTop: 10 }), []);
  assert.deepEqual(textBgRects({ lineH: 50, ascentTop: 30, descentTop: 10 }), []);
});

// ── Color ────────────────────────────────────────────────────────────────────

test('hex plus opacity becomes an rgba the canvas accepts', () => {
  assert.equal(hexToRgba('#ff8800', 100), 'rgba(255, 136, 0, 1)');
  assert.equal(hexToRgba('#000000', 50), 'rgba(0, 0, 0, 0.5)');
  assert.equal(hexToRgba('#ffffff', 0), 'rgba(255, 255, 255, 0)');
  // Junk must not produce a string the canvas silently ignores, leaving the
  // previous fillStyle in force and painting the box in the text color.
  assert.equal(hexToRgba('nope', 100), 'rgba(0, 0, 0, 1)');
});
