import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  maskTransform, maskedRect, normalizeMaskFit, isValidMaskPath,
  parseMaskFilename, buildMaskCatalog, extractMaskPath, MASK_VIEWBOX, DEFAULT_MASK_FIT,
  squareFrameWithin,
} from '../public/mask-math.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MASK_DIR = path.join(ROOT, 'public/masks');

// A mask is one string: an SVG path `d` in a 0-100 viewBox. These pin the
// transform that places it, and the contract the files themselves have to meet
// — a mask that fails to parse is an invisible layer, not an error.

// ── Placement ────────────────────────────────────────────────────────────────

test('stretch maps the viewbox onto the frame exactly', () => {
  // The shape's edges have to land on the frame's edges, or a rectangular crop
  // shows a sliver of unmasked image at one side.
  const m = maskTransform({ x: 10, y: 20, w: 300, h: 150 }, 'stretch');
  assert.deepEqual(m, { a: 3, b: 0, c: 0, d: 1.5, e: 10, f: 20 });
  const r = maskedRect({ x: 10, y: 20, w: 300, h: 150 }, 'stretch');
  assert.deepEqual(r, { x: 10, y: 20, w: 300, h: 150 });
});

test('contain keeps the mask square and centres it', () => {
  // A stretched circle is an ellipse, which is usually not what was picked.
  const rect = { x: 0, y: 0, w: 300, h: 100 };
  const m = maskTransform(rect, 'contain');
  assert.equal(m.a, 1);
  assert.equal(m.d, 1, 'uniform scale');
  assert.equal(m.e, 100, 'leftover width split, not all on one side');
  assert.equal(m.f, 0);
  assert.deepEqual(maskedRect(rect, 'contain'), { x: 100, y: 0, w: 100, h: 100 });
});

test('contain fits the short axis, whichever it is', () => {
  const tall = maskTransform({ x: 0, y: 0, w: 80, h: 400 }, 'contain');
  assert.equal(tall.a, 0.8);
  assert.equal(tall.e, 0);
  assert.equal(tall.f, 160);
});

test('a corner of the viewbox lands on the matching corner of the frame', () => {
  // Applying the matrix by hand, the way the canvas will.
  const rect = { x: 40, y: 60, w: 200, h: 400 };
  const m = maskTransform(rect, 'stretch');
  const apply = (px, py) => ({ x: m.a * px + m.c * py + m.e, y: m.b * px + m.d * py + m.f });
  assert.deepEqual(apply(0, 0), { x: 40, y: 60 });
  assert.deepEqual(apply(MASK_VIEWBOX, MASK_VIEWBOX), { x: 240, y: 460 });
});

test('a zero-size or missing frame does not produce NaN', () => {
  // A layer whose media has not decoded yet has no frame size, and a NaN in
  // the matrix silently blanks the whole layer.
  for (const rect of [{ x: 0, y: 0, w: 0, h: 0 }, {}, null, undefined]) {
    const m = maskTransform(rect);
    for (const k of ['a', 'b', 'c', 'd', 'e', 'f']) {
      assert.ok(Number.isFinite(m[k]), `${k} was not finite for ${JSON.stringify(rect)}`);
    }
  }
});

test('an unknown fit falls back to stretch rather than breaking', () => {
  assert.equal(normalizeMaskFit('nonsense'), DEFAULT_MASK_FIT);
  assert.equal(normalizeMaskFit(undefined), DEFAULT_MASK_FIT);
  assert.equal(normalizeMaskFit('contain'), 'contain');
});

// ── Path validation ──────────────────────────────────────────────────────────

test('a path is commands and numbers, nothing else', () => {
  assert.ok(isValidMaskPath('M0 0H100V100H0Z'));
  assert.ok(isValidMaskPath('M50 0A50 50 0 1 1 50 100A50 50 0 1 1 50 0Z'));
  assert.ok(isValidMaskPath('M0 0C1.5 -2 3e2 4 5 6Z'));
  for (const bad of ['', '   ', null, undefined, 42, '<script>', 'url(#x)', 'M0 0Z"/><script>']) {
    assert.equal(isValidMaskPath(bad), false, `${bad} should be refused`);
  }
});

// ── Catalogue ────────────────────────────────────────────────────────────────

test('the folder listing is the library', () => {
  const e = parseMaskFilename('blob-soft.svg');
  assert.deepEqual(e, { file: 'blob-soft.svg', slug: 'blob-soft', name: 'Blob Soft' });
});

test('anything that is not a kebab-case svg is ignored, not guessed at', () => {
  for (const f of ['README.md', 'Blob Soft.svg', 'blob_soft.svg', '-x.svg', '.svg', '', null]) {
    assert.equal(parseMaskFilename(f), null, `${f} should not parse`);
  }
});

test('curated order first, unknowns after in alphabetical order', () => {
  const cat = buildMaskCatalog(['zzz.svg', 'blob-soft.svg', 'circle.svg', 'aaa.svg', 'README.md']);
  assert.deepEqual(cat.map(e => e.slug), ['circle', 'blob-soft', 'aaa', 'zzz']);
});

test('an empty or missing listing yields an empty catalogue', () => {
  for (const v of [[], null, undefined]) assert.deepEqual(buildMaskCatalog(v), []);
});

// ── The shipped files ────────────────────────────────────────────────────────

test('every shipped mask parses, and its path is usable', () => {
  // These are authored assets, so the check is on the assets themselves: a
  // mask whose viewBox is wrong or whose path is malformed does not error, it
  // just makes the layer vanish.
  const files = fs.readdirSync(MASK_DIR).filter(f => f.endsWith('.svg'));
  assert.ok(files.length >= 20, `expected a real library, found ${files.length}`);
  for (const f of files) {
    assert.ok(parseMaskFilename(f), `${f} is not a valid mask filename`);
    const svg = fs.readFileSync(path.join(MASK_DIR, f), 'utf8');
    assert.match(svg, /viewBox="0 0 100 100"/, `${f} must be authored in the 0-100 viewbox`);
    const d = svg.match(/\sd="([^"]+)"/)?.[1];
    assert.ok(d, `${f} has no path`);
    assert.ok(isValidMaskPath(d), `${f} has a path we would refuse to draw`);
    assert.match(d.trim(), /^M/, `${f} must start with a moveto`);
    assert.match(d.trim(), /[Zz]$/, `${f} must be a closed path or it cannot clip`);
  }
});

test('every shipped mask is in the curated order', () => {
  // Not a correctness requirement — a missing one still shows up, just last.
  // It is a reminder to place a new mask deliberately rather than by accident.
  const files = fs.readdirSync(MASK_DIR).filter(f => f.endsWith('.svg'));
  const cat = buildMaskCatalog(files);
  const src = fs.readFileSync(path.join(ROOT, 'public/mask-math.js'), 'utf8');
  const listed = src.slice(src.indexOf('const MASK_ORDER'), src.indexOf('];', src.indexOf('const MASK_ORDER')));
  for (const e of cat) {
    assert.ok(listed.includes(`'${e.slug}'`), `${e.slug} is not placed in MASK_ORDER`);
  }
});

test('only the path is taken out of a mask file, never the markup', () => {
  const svg = '<svg viewBox="0 0 100 100"><path d="M0 0H100V100H0Z"/></svg>';
  assert.equal(extractMaskPath(svg), 'M0 0H100V100H0Z');
  // A file that is not what we thought yields nothing, so the mask simply does
  // not appear rather than something unexpected reaching Path2D.
  assert.equal(extractMaskPath('<svg><script>alert(1)</script></svg>'), null);
  assert.equal(extractMaskPath('<svg><path d="url(#evil)"/></svg>'), null);
  assert.equal(extractMaskPath(''), null);
  assert.equal(extractMaskPath(null), null);
});

test('every shipped mask survives extraction', () => {
  const files = fs.readdirSync(MASK_DIR).filter(f => f.endsWith('.svg'));
  for (const f of files) {
    const d = extractMaskPath(fs.readFileSync(path.join(MASK_DIR, f), 'utf8'));
    assert.ok(d, `${f} yielded no path`);
  }
});


// ── squareFrameWithin: a shape must not be born stretched ────────────────────
// Masks are authored in a square viewBox, so only a square frame shows one
// undistorted. Applying a circle to a full-bleed 9:16 layer used to produce an
// extreme ellipse nobody chose.

test('a full-bleed 9:16 frame yields a centred square', () => {
  const r = squareFrameWithin({ x: 0, y: 0, w: 1, h: 1 }, 1080, 1920);
  assert.equal(r.w, 1);                       // 1080px wide
  assert.equal(r.h, 1080 / 1920);             // 1080px tall
  assert.ok(Math.abs(r.x) < 1e-9);
  assert.ok(Math.abs(r.y - (1 - 1080 / 1920) / 2) < 1e-9, 'centred vertically');
});

test('the result is square in PIXELS, not in fractions', () => {
  // The bug this pins: fractions are of different dimensions, so w === h in
  // fraction space is a square only on a square artboard.
  for (const [aw, ah] of [[1080, 1920], [1080, 1350], [1080, 1080]]) {
    const r = squareFrameWithin({ x: 0, y: 0, w: 1, h: 1 }, aw, ah);
    assert.ok(Math.abs(r.w * aw - r.h * ah) < 1e-6, `not square at ${aw}x${ah}`);
  }
});

test('an already-square frame is returned unchanged', () => {
  const f = { x: 0.1, y: 0.2, w: 0.5, h: 0.5 * (1080 / 1920) };
  const r = squareFrameWithin(f, 1080, 1920);
  for (const k of ['x', 'y', 'w', 'h']) assert.ok(Math.abs(r[k] - f[k]) < 1e-9, `${k} moved`);
});

test('a landscape frame squares on its shorter side and stays centred', () => {
  const f = { x: 0, y: 0.25, w: 1, h: 0.25 };  // 1080 x 480 px
  const r = squareFrameWithin(f, 1080, 1920);
  assert.ok(Math.abs(r.w * 1080 - 480) < 1e-6, 'side is the shorter edge');
  assert.ok(Math.abs((f.x + f.w / 2) - (r.x + r.w / 2)) < 1e-9, 'centre x held');
  assert.ok(Math.abs((f.y + f.h / 2) - (r.y + r.h / 2)) < 1e-9, 'centre y held');
});

test('degenerate input returns something finite rather than NaN', () => {
  for (const [f, aw, ah] of [[null, 1080, 1920], [{ w: 0, h: 0 }, 1080, 1920], [{ w: 1, h: 1 }, 0, 0]]) {
    const r = squareFrameWithin(f, aw, ah);
    assert.ok(Number.isFinite(r.w) && Number.isFinite(r.h), `NaN for ${JSON.stringify(f)}`);
  }
});
