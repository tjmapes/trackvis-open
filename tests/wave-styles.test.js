import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WAVE_STYLES, TALL_STYLES } from '../public/wave-styles.js';

// A recording stub, not a real CanvasRenderingContext2D — none exists under
// `node --test`, and none should need to. What matters for these functions
// is behavioural: do they throw, do they draw something, do they leave
// shared ctx state (globalAlpha) the way they found it. Pixel output is
// what the live render loop and a human eye already verify; that is not
// this test's job.
// alpha mirrors the one thing the real caller (drawWaveform in main.js) does
// before invoking any style: sets ctx.globalAlpha to the frame's base alpha.
// Styles with no per-element alpha effect never touch it again, relying on
// that. Seeding it here — rather than at some arbitrary default — is what
// makes "did this style leave globalAlpha where it found it" a meaningful
// question for those styles too, not just the ones that modulate it.
function makeCtx(alpha = 1) {
  const log = [];
  const ctx = {
    fillStyle: null, strokeStyle: null, lineWidth: null,
    lineJoin: null, lineCap: null, globalAlpha: alpha,
    beginPath: () => log.push('beginPath'),
    closePath: () => log.push('closePath'),
    moveTo: (...a) => log.push(['moveTo', ...a]),
    lineTo: (...a) => log.push(['lineTo', ...a]),
    arc: (...a) => log.push(['arc', ...a]),
    fillRect: (...a) => log.push(['fillRect', ...a]),
    fill: () => log.push('fill'),
    stroke: () => log.push('stroke'),
    // roundRect intentionally OMITTED — exercises wave-styles.js's own
    // manual arcTo fallback (drawBlocks/drawPills), the same branch a
    // pre-Chrome-99 environment would take.
    arcTo: (...a) => log.push(['arcTo', ...a]),
  };
  return { ctx, log };
}

const styleNames = Object.keys(WAVE_STYLES);

// A representative sample source: not silence (every style's density math
// keys off amplitude, and a constant zero would mask a broken `count`
// argument by making every bar zero-height) and not audio, to be reused
// identically by every test in this file.
const band = (i, total) => 0.3 + 0.4 * ((i % 5) / 5);
const sample = (i, total) => Math.sin((i / total) * Math.PI * 4) * 0.4;

const baseParams = () => ({
  wx: 100, wy: 80, totalW: 160, drawH: 60,
  color: '#fdd835', alpha: 0.9, band, sample,
});

test('WAVE_STYLES has exactly the fourteen stateless styles', () => {
  assert.deepEqual(
    [...styleNames].sort(),
    ['bars', 'blob', 'blocks', 'comb', 'dots', 'fill', 'line', 'mirror',
      'orb', 'pills', 'ridge', 'spark', 'spectrum', 'steps'].sort(),
  );
});

test('TALL_STYLES is a subset of WAVE_STYLES and matches the known tall set', () => {
  for (const s of TALL_STYLES) assert.ok(styleNames.includes(s), `${s} must be a real style`);
  assert.deepEqual([...TALL_STYLES].sort(), ['comb', 'mirror', 'orb', 'ridge'].sort());
});

for (const name of styleNames) {
  test(`${name}: draws without throwing at normal size`, () => {
    const { ctx } = makeCtx();
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, baseParams()));
  });

  test(`${name}: actually draws something (not a silent no-op)`, () => {
    const { ctx, log } = makeCtx();
    WAVE_STYLES[name](ctx, baseParams());
    const drew = log.some(e => e === 'fill' || e === 'stroke'
      || (Array.isArray(e) && e[0] === 'fillRect'));
    assert.ok(drew, `${name} logged no fill/stroke/fillRect: ${JSON.stringify(log)}`);
  });

  test(`${name}: restores ctx.globalAlpha to the caller's base alpha`, () => {
    const params = baseParams();
    const { ctx } = makeCtx(params.alpha);
    WAVE_STYLES[name](ctx, params);
    assert.equal(ctx.globalAlpha, params.alpha,
      `${name} left globalAlpha at ${ctx.globalAlpha}, not the base ${params.alpha} — a later draw call would inherit the wrong opacity`);
  });

  test(`${name}: applies the given colour somewhere`, () => {
    const { ctx } = makeCtx();
    WAVE_STYLES[name](ctx, { ...baseParams(), color: '#ff00ff' });
    assert.equal(ctx.fillStyle === '#ff00ff' || ctx.strokeStyle === '#ff00ff', true,
      `${name} never set fillStyle/strokeStyle to the injected colour`);
  });

  test(`${name}: does not throw when drawH or totalW is zero`, () => {
    const { ctx } = makeCtx();
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, { ...baseParams(), drawH: 0 }));
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, { ...baseParams(), totalW: 0 }));
  });

  test(`${name}: does not throw at the extremes of band/sample`, () => {
    const { ctx } = makeCtx();
    const zero = () => 0;
    const one = () => 1;
    const negOne = () => -1;
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, { ...baseParams(), band: zero, sample: zero }));
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, { ...baseParams(), band: one, sample: one }));
    assert.doesNotThrow(() => WAVE_STYLES[name](ctx, { ...baseParams(), band: one, sample: negOne }));
  });

  test(`${name}: geometry scales with totalW/drawH (a fixed size is not hardcoded)`, () => {
    const small = makeCtx();
    const big = makeCtx();
    WAVE_STYLES[name](small.ctx, { ...baseParams(), totalW: 40, drawH: 20 });
    WAVE_STYLES[name](big.ctx, { ...baseParams(), totalW: 400, drawH: 200 });
    // Not asserting a specific relationship (some styles fan OUT from a
    // fixed radius, e.g. orb) — only that the two sizes did not produce
    // byte-identical call logs, which would mean the size params were
    // silently ignored.
    assert.notDeepEqual(small.log, big.log,
      `${name} drew identically at two different sizes`);
  });
}
