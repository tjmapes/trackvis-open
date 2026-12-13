import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  textCenterFromLayer,
  textLayerFromCenter,
  clampWrapWidth,
  normalizeAngle,
  cornerScaleValues,
  textBlockHeight,
  clampBoxReach,
  tightTextExtents, ASCENDER_PROBE, DESCENDER_PROBE,
  inkCenterOffset,
} from '../public/text-box-math.js';

// Canvas dimensions used throughout — the app's 9:16 artboard.
const W = 1080;
const H = 1920;

// ── anchor <-> center round trip ──────────────────────────────────────────
// layer.x means a DIFFERENT edge of the box per align value, so the two
// conversions have to stay exact inverses for every one of them. A drift here
// is what makes the selection box detach from the rendered text.

for (const align of ['left', 'center', 'right']) {
  test(`align="${align}": anchor -> center -> anchor round-trips exactly`, () => {
    const layer = { x: 0.3, y: 0.25, align };
    const w = 428.8;
    const h = 294.4;
    const center = textCenterFromLayer(layer, w, h, W, H);
    const back = textLayerFromCenter(layer, center.x, center.y, w, h, W, H);
    assert.ok(Math.abs(back.x - layer.x) < 1e-9, `x drifted: ${back.x} vs ${layer.x}`);
    assert.ok(Math.abs(back.y - layer.y) < 1e-9, `y drifted: ${back.y} vs ${layer.y}`);
  });
}

// The box now hugs the glyph ink, whose top sits above the draw anchor, so the
// round-trip must stay an exact inverse for a NON-ZERO topInsetFrac too — this
// is the property the earlier "shrink one side only" attempt broke.
for (const align of ['left', 'center', 'right']) {
  for (const topInsetFrac of [-0.1, -0.08, 0]) {
    test(`align="${align}" topInsetFrac=${topInsetFrac}: round-trips exactly`, () => {
      const layer = { x: 0.3, y: 0.25, align };
      const w = 428.8;
      const h = 294.4;
      const center = textCenterFromLayer(layer, w, h, W, H, align, topInsetFrac);
      const back = textLayerFromCenter(layer, center.x, center.y, w, h, W, H, align, 40, topInsetFrac);
      assert.ok(Math.abs(back.x - layer.x) < 1e-9, `x drifted: ${back.x} vs ${layer.x}`);
      assert.ok(Math.abs(back.y - layer.y) < 1e-9, `y drifted: ${back.y} vs ${layer.y}`);
    });
  }
}

test('topInsetFrac lifts the box top above the anchor without moving the anchor', () => {
  // A negative topInsetFrac means the box top is above layer.y (ink pokes up
  // past the draw origin). The centre rises by exactly topInsetFrac*h; the
  // recovered anchor is unchanged.
  const layer = { x: 0.5, y: 0.5, align: 'center' };
  const w = 400, h = 200, frac = -0.1;
  const plain = textCenterFromLayer(layer, w, h, W, H, 'center', 0);
  const inset = textCenterFromLayer(layer, w, h, W, H, 'center', frac);
  assert.ok(Math.abs((inset.y - plain.y) - frac * h) < 1e-9);
  const back = textLayerFromCenter(layer, inset.x, inset.y, w, h, W, H, 'center', 40, frac);
  assert.ok(Math.abs(back.y - layer.y) < 1e-9);
});

test('align falls back to the passed default when the layer has none', () => {
  const layer = { x: 0.5, y: 0.5 };
  const asLeft = textCenterFromLayer(layer, 200, 100, W, H, 'left');
  const asCenter = textCenterFromLayer(layer, 200, 100, W, H, 'center');
  // 'center' shifts the box left by half its width relative to 'left'.
  assert.ok(Math.abs((asLeft.x - asCenter.x) - 100) < 1e-9);
});

// ── the position guard ────────────────────────────────────────────────────
// Regression guard: a box must be allowed to bleed off an edge. The original
// anchor clamp pinned y at 0.02, so the rendered text stopped tracking a
// corner drag while Fabric's box kept growing — 38.8px of snap on release.

test('a box may bleed off the top edge: y is allowed to go negative', () => {
  const layer = { x: 0.5, y: 0.5, align: 'left' };
  // Center near the top, box taller than the space above it.
  const back = textLayerFromCenter(layer, 540, 100, 400, 600, W, H);
  assert.ok(back.y < 0, `expected a negative y (box above the frame), got ${back.y}`);
});

test('a box flung far off-artboard keeps minReach visible', () => {
  // Supersedes an earlier rule that clamped the box CENTRE to the frame. That
  // capped the bleed at half the layer's size; the reach rule instead lets it
  // hang off arbitrarily far while guaranteeing a grabbable sliver stays on.
  const layer = { x: 0.5, y: 0.5, align: 'left' };
  const w = 400, h = 600, reach = 40;
  const farAbove = textLayerFromCenter(layer, 540, -5000, w, h, W, H);
  const farBelow = textLayerFromCenter(layer, 540, 5000, w, h, W, H);
  const farLeft = textLayerFromCenter(layer, -5000, 960, w, h, W, H);
  // y is the box's TOP edge, so `reach` visible at the top edge means the
  // bottom edge sits exactly `reach` below 0, i.e. top === reach - h.
  assert.ok(Math.abs(farAbove.y * H - (reach - h)) < 1e-9, `got ${farAbove.y * H}`);
  assert.ok(Math.abs(farBelow.y * H - (H - reach)) < 1e-9, `got ${farBelow.y * H}`);
  assert.ok(Math.abs(farLeft.x * W - (reach - w)) < 1e-9, `got ${farLeft.x * W}`);
});

// ── corner scale keeps font size and wrap width locked together ───────────
// The original reported bug: a corner drag scaled the font but left wrapWidth
// frozen, so the real text re-wrapped to the OLD width inside a box that had
// already grown. Measured 101.7px of overflow mid-drag before the fix.

test('corner scale scales wrapWidth by the same ratio as font size', () => {
  const next = cornerScaleValues({
    baseSize: 60, baseWrapWidth: 0.3, scaleX: 1.5, sizeMin: 12, sizeMax: 400,
  });
  assert.equal(next.size, 90);
  assert.ok(Math.abs(next.wrapWidth - 0.45) < 1e-9);
  // The invariant that actually matters: the ratio is preserved, so line
  // breaks are identical and the block scales uniformly.
  assert.ok(Math.abs((next.wrapWidth / next.size) - (0.3 / 60)) < 1e-9);
});

test('when font size hits its clamp, wrapWidth stops with it', () => {
  const next = cornerScaleValues({
    baseSize: 300, baseWrapWidth: 0.3, scaleX: 4, sizeMin: 12, sizeMax: 400,
  });
  assert.equal(next.size, 400); // clamped from 1200
  // Ratio taken from the CLAMPED size, not raw scaleX: 0.3 * (400/300).
  assert.ok(Math.abs(next.wrapWidth - 0.4) < 1e-9);
  assert.ok(next.wrapWidth < 4, 'must not run past the font it can no longer follow');
});

test('corner scale leaves wrapWidth absent on an auto-width layer', () => {
  const next = cornerScaleValues({
    baseSize: 60, baseWrapWidth: undefined, scaleX: 2, sizeMin: 12, sizeMax: 400,
  });
  assert.equal(next.size, 120);
  assert.equal(next.wrapWidth, undefined);
});

test('corner scale respects the size floor', () => {
  const next = cornerScaleValues({
    baseSize: 60, baseWrapWidth: 0.3, scaleX: 0.01, sizeMin: 12, sizeMax: 400,
  });
  assert.equal(next.size, 12);
});

// ── block height ──────────────────────────────────────────────────────────
// Reported bug: at lineHeight 0.20 on a 180px single-line layer the box
// collapsed to ~36px around ~165px of glyphs, so the text spilled out of the
// purple container. Root cause was `lineH * lineCount`, which charges a full
// line-height to the last line as if another line followed it.
// Real Mono metrics at 94px, measured in-browser: ascent 105, descent 34.
const ASC = 105;
const DESC = 34;

test('a single line ignores lineHeight entirely', () => {
  // Line height is the gap BETWEEN lines. One line has no gap, so every
  // lineHeight must produce the same box.
  const heights = [0.2, 0.25, 1, 1.15, 2, 4].map(lh =>
    textBlockHeight({ lineCount: 1, lineH: 94 * lh, ascent: ASC, descent: DESC })
  );
  assert.deepEqual(new Set(heights), new Set([ASC + DESC]));
});

test('a single-line box always contains its glyphs, even at a tiny lineHeight', () => {
  const h = textBlockHeight({ lineCount: 1, lineH: 94 * 0.25, ascent: ASC, descent: DESC });
  const inkHeight = 67.1 + 18.8; // measured actualBoundingBox ink for this string
  assert.ok(h >= inkHeight, `box ${h} must contain ${inkHeight} of ink`);
  // The old formula did not: 94 * 0.25 * 1 = 23.5
  assert.ok(23.5 < inkHeight, 'sanity: the old formula really was too small');
});

test('multi-line height is the gaps plus one em box', () => {
  const lineH = 108.1; // 94px at 1.15x
  const h = textBlockHeight({ lineCount: 4, lineH, ascent: ASC, descent: DESC });
  assert.ok(Math.abs(h - (3 * lineH + ASC + DESC)) < 1e-9);
  // Taller than the old `lineH * 4` = 432.4, which cut off the last line's
  // descenders.
  assert.ok(h > 4 * lineH - lineH + 1);
});

test('a large lineHeight no longer leaves dead air below the last line', () => {
  const lineH = 188; // 94px at 2x
  const h = textBlockHeight({ lineCount: 4, lineH, ascent: ASC, descent: DESC });
  assert.ok(h < 4 * lineH, 'must be shorter than the old formula');
  assert.ok(Math.abs(h - 703) < 1e-9);
});

test('height grows monotonically with line count', () => {
  let prev = -Infinity;
  for (let n = 1; n <= 10; n++) {
    const h = textBlockHeight({ lineCount: n, lineH: 50, ascent: ASC, descent: DESC });
    assert.ok(h > prev, `line count ${n} did not increase height`);
    prev = h;
  }
});

test('an empty block has no height', () => {
  assert.equal(textBlockHeight({ lineCount: 0, lineH: 100, ascent: ASC, descent: DESC }), 0);
});

// ── wrap width clamp ──────────────────────────────────────────────────────

test('clampWrapWidth guards only the degenerate cases', () => {
  assert.equal(clampWrapWidth(0.5), 0.5);
  assert.equal(clampWrapWidth(0), 0.02);
  assert.equal(clampWrapWidth(-3), 0.02);
  assert.equal(clampWrapWidth(2), 2);   // wider than the artboard is legal now
  assert.equal(clampWrapWidth(99), 4);  // sanity bound only
  // Very narrow is legal — wrapTextLine drops to character-level splitting,
  // so one letter per line is intended behavior, not something to prevent.
  assert.equal(clampWrapWidth(0.05), 0.05);
});

// ── angle normalization ───────────────────────────────────────────────────
// Fabric reports [0, 360); every rotate slider in the app is -180..180.
// A drag to 328 used to pin the slider at its 180 maximum.
// The half-open range is [-180, 180) — a half turn normalizes to -180, not
// +180. That is deliberate: it is bit-for-bit the same expression as
// clampRotation in main.js, and the two MUST agree or the slider and a drag
// disagree about the same rotation. Both endpoints are valid slider values.

test('normalizeAngle maps Fabric degrees into the slider range', () => {
  assert.equal(normalizeAngle(328), -32);
  assert.equal(normalizeAngle(0), 0);
  assert.equal(normalizeAngle(180), -180); // half turn lands on the low end
  assert.equal(normalizeAngle(181), -179);
  assert.equal(normalizeAngle(359), -1);
  assert.equal(normalizeAngle(360), 0);
  assert.equal(normalizeAngle(-32), -32);
  assert.equal(normalizeAngle(720 + 45), 45);
  assert.equal(normalizeAngle(45.4), 45);
});

test('normalizeAngle output always lands within the slider bounds', () => {
  for (let deg = -900; deg <= 900; deg += 7) {
    const v = normalizeAngle(deg);
    assert.ok(v >= -180 && v < 180, `${deg} -> ${v} out of range`);
  }
});

test('normalizeAngle matches main.js clampRotation exactly', () => {
  // Same expression, duplicated here on purpose: if either side is ever
  // "simplified", this catches the divergence rather than the user finding it
  // as a rotation that jumps when they touch the slider.
  const clampRotation = (deg) => {
    const rounded = Math.round(deg);
    return ((rounded + 180) % 360 + 360) % 360 - 180;
  };
  for (let deg = -400; deg <= 400; deg += 3) {
    assert.equal(normalizeAngle(deg), clampRotation(deg), `diverged at ${deg}`);
  }
});

// ── bleed / reach rule ────────────────────────────────────────────────────
// Layers may hang off the artboard, but never so far they can't be grabbed.

test('a layer fully inside is left alone', () => {
  assert.equal(clampBoxReach(100, 200, W), 0);
});

test('a layer may hang off either edge, keeping minReach on-artboard', () => {
  // 300-wide layer pushed to where only 10px remain at the left edge
  assert.equal(clampBoxReach(-290, 300, W, { minReach: 40 }), 30); // pulled back to 40
  // and at the right edge
  assert.equal(clampBoxReach(W - 10, 300, W, { minReach: 40 }), -30);
});

test('exactly minReach on-artboard needs no correction', () => {
  assert.equal(clampBoxReach(-260, 300, W, { minReach: 40 }), 0);   // 40 visible
  assert.equal(clampBoxReach(W - 40, 300, W, { minReach: 40 }), 0);
});

test('a layer smaller than minReach is not forced fully inside', () => {
  // A 20px layer can still hang off; the reach is capped to its own size, so
  // it just has to stay touching the artboard rather than being pushed in.
  assert.equal(clampBoxReach(-20, 20, W, { minReach: 40 }), 20);
  assert.equal(clampBoxReach(-10, 20, W, { minReach: 40 }), 10);
  assert.equal(clampBoxReach(5, 20, W, { minReach: 40 }), 0);
});

test('keepCovering holds an oversized layer against both edges', () => {
  // A cover photo wider than the artboard must never open a gap. This is the
  // rule that broke background panning when it was applied as "keep inside".
  assert.equal(clampBoxReach(-500, 2000, W, { keepCovering: true }), 0);
  assert.equal(clampBoxReach(50, 2000, W, { keepCovering: true }), -50);
  assert.equal(clampBoxReach(-1000, 2000, W, { keepCovering: true }), W - 1000);
});

test('keepCovering does not apply to a layer smaller than the artboard', () => {
  // Falls through to the reach rule, so a small inset image can still bleed.
  assert.equal(clampBoxReach(-260, 300, W, { keepCovering: true, minReach: 40 }), 0);
});

test('an off-edge drag survives the anchor round trip', () => {
  // The whole point: a layer positioned mostly off the left edge must store a
  // negative x and read back unchanged, rather than being clamped on commit.
  const layer = { x: 0, y: 0, align: 'left' };
  const w = 400, h = 200;
  const back = textLayerFromCenter(layer, -150, 300, w, h, W, H);
  assert.ok(back.x < 0, `expected a negative x, got ${back.x}`);
  const center = textCenterFromLayer({ ...layer, ...back }, w, h, W, H);
  assert.ok(Math.abs(center.x - -150) < 1e-9, 'centre did not round-trip');
});

// ── Tight box extents ────────────────────────────────────────────────────────
// The selection border used to be drawn from fontBoundingBoxAscent/Descent —
// the font's em box, not its glyphs. Measured on Quantico at 72px that is
// 77 + 26 = 103px of box around 53px of ink, which is the reported "why isn't
// the border tight to the text".

test('extents come from the probe, not the typed string', () => {
  // "Choice Pavilion" has no descender at all (ink descent 0.4px). Without a
  // probe the box would hug that, then jump the moment a "y" is typed.
  const e = tightTextExtents({ probeAscent: 52.6, probeDescent: 15.2, stringAscent: 52.6, stringDescent: 0.4 });
  assert.equal(e.descent, 15.2);
  assert.equal(e.ascent, 52.6);
});

test('the string floors the probe, so nothing can poke out', () => {
  // An accented capital rises above the probe's tallest ascender.
  const e = tightTextExtents({ probeAscent: 52.6, probeDescent: 15.2, stringAscent: 61, stringDescent: 22 });
  assert.equal(e.ascent, 61);
  assert.equal(e.descent, 22);
});

test('missing measurements degrade to zero rather than NaN', () => {
  // measureText can return undefined for these on some fonts; a NaN height
  // would silently collapse the box to nothing.
  assert.deepEqual(tightTextExtents({}), { ascent: 0, descent: 0 });
  assert.deepEqual(
    tightTextExtents({ probeAscent: undefined, probeDescent: NaN, stringAscent: 10, stringDescent: 2 }),
    { ascent: 10, descent: 2 });
});

test('probes cover the extremes of a Latin face', () => {
  for (const c of 'bdfhklt') assert.ok(ASCENDER_PROBE.includes(c), `${c} missing from ascender probe`);
  for (const c of 'gjpqy') assert.ok(DESCENDER_PROBE.includes(c), `${c} missing from descender probe`);
  assert.ok(ASCENDER_PROBE.includes('H'), 'cap height must be probed');
});

// ── ink-width outline offset ──────────────────────────────────────────────
// The hover outline redraws the proxy at ink width instead of frame width.
// Proxies are originX:'center', so narrowing `width` alone moves both edges
// inward — pulling the outline off whichever edge the text is aligned to.

test('left-aligned text keeps its left edge when the box narrows to ink', () => {
  const frameWidth = 561.97, inkWidth = 539.5;
  const d = inkCenterOffset({ frameWidth, inkWidth, align: 'left' });
  // Re-derive the drawn edges from the shifted centre.
  const frameCentre = 340.85;
  const frameLeft = frameCentre - frameWidth / 2;
  const drawnLeft = (frameCentre + d) - inkWidth / 2;
  assert.ok(Math.abs(drawnLeft - frameLeft) < 1e-9, 'left edge must not move');
});

test('right-aligned text keeps its right edge when the box narrows to ink', () => {
  const frameWidth = 437.1, inkWidth = 260.93;
  const frameCentre = 798.62;
  const d = inkCenterOffset({ frameWidth, inkWidth, align: 'right' });
  const frameRight = frameCentre + frameWidth / 2;
  const drawnRight = (frameCentre + d) + inkWidth / 2;
  assert.ok(Math.abs(drawnRight - frameRight) < 1e-9, 'right edge must not move');
});

test('centred text needs no correction', () => {
  assert.equal(inkCenterOffset({ frameWidth: 500, inkWidth: 200, align: 'center' }), 0);
});

test('the correction is exactly half the slack, and signed by alignment', () => {
  const args = { frameWidth: 500, inkWidth: 300 };
  assert.equal(inkCenterOffset({ ...args, align: 'left' }), -100);
  assert.equal(inkCenterOffset({ ...args, align: 'right' }), 100);
});

test('no slack means no shift, whatever the alignment', () => {
  for (const align of ['left', 'right', 'center']) {
    assert.equal(inkCenterOffset({ frameWidth: 400, inkWidth: 400, align }), 0);
  }
});

test('missing or nonsensical widths degrade to no shift, not NaN', () => {
  assert.equal(inkCenterOffset({}), 0);
  assert.equal(inkCenterOffset({ frameWidth: 0, inkWidth: 100, align: 'left' }), 0);
  assert.equal(inkCenterOffset({ frameWidth: 100, inkWidth: undefined, align: 'left' }), 0);
});

test('reproduces the measured live regression: ~11px right-shift on a left-aligned layer', () => {
  // Numbers read off the running app: frame left edge 59.9, glyph ink from 65,
  // outline drawn at 70.0 — i.e. half of the 22.5px the box had narrowed by.
  const frameWidth = 561.97, inkWidth = 539.5, frameCentre = 340.85;
  const uncorrectedLeft = frameCentre - inkWidth / 2;
  assert.ok(Math.abs(uncorrectedLeft - 71.1) < 0.5, 'sanity: reproduces the bad value');
  const d = inkCenterOffset({ frameWidth, inkWidth, align: 'left' });
  const correctedLeft = (frameCentre + d) - inkWidth / 2;
  assert.ok(Math.abs(correctedLeft - 59.87) < 0.5, 'corrected box sits on the frame edge');
});
