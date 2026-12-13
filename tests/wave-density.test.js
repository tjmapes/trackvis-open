import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waveCount, fitCount, barGeometry, GAPPED_STYLES } from '../public/wave-density.js';

// The rule being replaced, kept so the tests can state the difference.
const OLD = (base, totalW, drawH) =>
  Math.max(6, Math.round(base / ((drawH / 80) * (totalW / (1080 * 0.55)))));

// Published templates run from waveSize 0.30 to 1.00. Anything at or below the
// default must render exactly as it does today or the library restyles itself.
test('nothing at or below the default size changes', () => {
  for (const size of [0.30, 0.37, 0.44, 0.50, 0.58, 0.65]) {
    const w = size * 1080;
    for (const base of [40, 64, 120, 200]) {
      assert.equal(waveCount(base, w, 140), OLD(base, w, 140), `size ${size} base ${base}`);
    }
  }
});

test('past the default, the count stops falling', () => {
  const atDefault = waveCount(64, 0.65 * 1080, 140);
  assert.equal(waveCount(64, 1080, 140), atDefault);
  assert.ok(OLD(64, 1080, 140) < atDefault, 'the old rule kept dropping');
});

// The reported symptom: wide made it vanish.
test('full width is denser than it was', () => {
  assert.equal(OLD(64, 1080, 140), 20);
  assert.equal(waveCount(64, 1080, 140), 31);
});

test('a taller waveform no longer thins out past the default height', () => {
  assert.equal(waveCount(64, 1080, 400), waveCount(64, 1080, 140));
  assert.ok(OLD(64, 1080, 400) < OLD(64, 1080, 140));
});

test('shorter than default still behaves as before', () => {
  assert.equal(waveCount(64, 540, 40), OLD(64, 540, 40));
});

test('the per-style weight still orders the styles', () => {
  assert.ok(waveCount(200, 700) > waveCount(64, 700));
  assert.ok(waveCount(64, 700) > waveCount(40, 700));
});

test('density multiplies', () => {
  assert.equal(waveCount(64, 700, 140, 2), 2 * waveCount(64, 700, 140, 1));
});

// No ceiling in the old rule meant 1px of width asked for 21,723 bars.
test('never fewer than 6, never more than the pixels allow, never NaN', () => {
  assert.equal(waveCount(64, 1), 6);
  assert.ok(waveCount(64, 40) <= 40, 'at most one sample per pixel');
  assert.ok(waveCount(500, 300) <= 300);
  assert.equal(waveCount(0, 700), 6);
  assert.equal(waveCount(undefined, undefined), 6);
  assert.ok(Number.isFinite(waveCount(64, 700, 0)));
});

// ── fitCount ───────────────────────────────────────────────────────────────
//
// Regression: "in the clouds" rendered no text at all and spammed the console
// with `roundRect: Radius value -1.24 is negative`.
//
// waveCount clamps the HEIGHT term at the default (140) so tall waveforms stop
// getting sparser. drawBlocks then derives its gap from the REAL height
// (gap = max(3, h/35)), so at h=320 the count was computed as if the waveform
// were 140px tall while the gaps were sized for 320px. The gaps consumed more
// than the whole width, bar width went negative, the corner radius went
// negative with it, and roundRect threw — aborting drawFrame before the text
// pass ever ran. The missing text was a symptom of the throw, not a text bug.

test('fitCount leaves a count that already fits alone', () => {
  assert.equal(fitCount(10, 400, 5), 10);
});

test('fitCount caps a count that cannot fit', () => {
  // 50 bars with 9.14px gaps do not fit in 324px.
  assert.ok(fitCount(50, 324, 9.14) < 50);
});

test('fitCount guarantees a positive bar width', () => {
  // Every published template that uses a gapped style, plus the extremes.
  const cases = [
    [50, 324, 9.14],   // in-the-clouds — the reported crash
    [41, 400, 9.14],   // blitz — bars were 0.83px, not crashing but invisible
    [64, 700, 3],
    [200, 50, 3],
    [6, 10, 3],
  ];
  for (const [count, totalW, gap] of cases) {
    const n = fitCount(count, totalW, gap);
    const bw = (totalW - gap * (n - 1)) / n;
    assert.ok(bw > 0, `count=${count} w=${totalW} gap=${gap} -> bw=${bw}`);
  }
});

test('fitCount never returns less than 1, or NaN', () => {
  assert.ok(fitCount(50, 1, 9.14) >= 1);
  assert.ok(fitCount(50, 0, 9.14) >= 1);
  assert.ok(Number.isFinite(fitCount(50, 324, 0)));
  assert.ok(Number.isFinite(fitCount(0, 324, 3)));
});

// The actual template, end to end: the numbers that produced -1.24.
test('the in-the-clouds geometry no longer goes negative', () => {
  const totalW = 0.3 * 1080;          // waveSize 0.30 on a 1080-wide artboard
  const h = 320;                      // waveHeight 320
  const gap = Math.max(3, h / 35);
  const n = fitCount(waveCount(48, totalW, h), totalW, gap);
  const bw = (totalW - gap * (n - 1)) / n;
  assert.ok(bw > 0, `bar width ${bw}`);
  assert.ok(Math.min(bw / 2, 10) > 0, 'corner radius must never be negative');
});

// ── barGeometry ────────────────────────────────────────────────────────────
//
// The point of these is that scripts/audit-templates.mjs can now evaluate every
// published template's waveform without a browser. The in-the-clouds crash sat
// undetected across 25 templates because nothing could check the combination of
// style + size + height in bulk.

test('barGeometry ignores styles with no subtractive gap', () => {
  // dots uses a radius, pills uses slot = totalW / count. Neither can go
  // negative, so neither should be reported on.
  assert.equal(barGeometry({ style: 'dots', waveSize: 0.3, waveHeight: 320, canvasH: 1920 }), null);
  assert.equal(barGeometry({ style: 'pills', waveSize: 0.3, waveHeight: 320, canvasH: 1920 }), null);
  assert.equal(barGeometry({ style: 'nonsense', waveSize: 0.5, waveHeight: 140, canvasH: 1920 }), null);
});

test('barGeometry reproduces the in-the-clouds settings as drawable', () => {
  const g = barGeometry({ style: 'blocks', waveSize: 0.3, waveHeight: 320, canvasW: 1080, canvasH: 1920 });
  assert.equal(Math.round(g.totalW), 324);
  assert.equal(Math.round(g.drawH), 320);          // 320 < 1920*0.24, so not clamped
  assert.ok(g.barWidth > 0, `bar width ${g.barWidth}`);
  assert.ok(g.barWidth >= g.minBar, `bar width ${g.barWidth} below minBar ${g.minBar}`);
});

test('barGeometry never returns a non-drawable bar for any published combination', () => {
  // The real library's extremes, plus deliberately hostile values.
  const sizes = [0.3, 0.37, 0.46, 0.58, 0.68, 0.85, 1];
  const heights = [40, 66, 132, 153, 201, 320];
  for (const style of Object.keys(GAPPED_STYLES)) {
    for (const waveSize of sizes) {
      for (const waveHeight of heights) {
        const g = barGeometry({ style, waveSize, waveHeight, canvasW: 1080, canvasH: 1920 });
        assert.ok(g.barWidth > 0, `${style} size=${waveSize} h=${waveHeight} -> ${g.barWidth}`);
        assert.ok(Number.isFinite(g.count) && g.count >= 1, `${style} count ${g.count}`);
      }
    }
  }
});

test('barGeometry survives junk without throwing', () => {
  for (const args of [
    { style: 'blocks', waveSize: 0, waveHeight: 320, canvasH: 1920 },
    { style: 'blocks', waveSize: 0.5, waveHeight: 0, canvasH: 1920 },
    { style: 'blocks', waveSize: 0.5, waveHeight: 320, canvasH: 0 },
    { style: 'blocks' },
  ]) {
    const g = barGeometry(args);
    assert.ok(g === null || g.barWidth > 0, JSON.stringify(args));
  }
});

test('the tall styles get a bigger share of the artboard', () => {
  // mirror is in the tall set (0.34), bars is not (0.24).
  const tall = barGeometry({ style: 'mirror', waveSize: 0.5, waveHeight: 999, canvasW: 1080, canvasH: 1000 });
  const short = barGeometry({ style: 'bars', waveSize: 0.5, waveHeight: 999, canvasW: 1080, canvasH: 1000 });
  assert.equal(Math.round(tall.drawH), 340);
  assert.equal(Math.round(short.drawH), 240);
});
