import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseElementFilename, buildElementCatalog, orderedCategories, categoryLabel, svgRasterSize,
} from '../public/elements-catalog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ELEMENTS_DIR = path.join(ROOT, 'public/elements');

test('a filename is category, dash, index', () => {
  assert.deepEqual(parseElementFilename('scribble-12.svg'), { file: 'scribble-12.svg', slug: 'scribble-12', category: 'scribble', index: 12 });
  assert.deepEqual(parseElementFilename('arrow-1.svg'), { file: 'arrow-1.svg', slug: 'arrow-1', category: 'arrow', index: 1 });
});

test('a multi-word category name is still one category', () => {
  const e = parseElementFilename('under-line-3.svg');
  assert.equal(e.category, 'under-line');
});

test('anything not matching the pattern is refused, not guessed at', () => {
  for (const f of ['README.md', 'Scribble 1.svg', 'scribble.svg', 'scribble-.svg', '-1.svg', '.svg', '', null, 'scribble-1.png']) {
    assert.equal(parseElementFilename(f), null, `${f} should not parse`);
  }
});

test('the catalog groups by category and sorts within it by index', () => {
  const cat = buildElementCatalog(['shape-2.svg', 'shape-10.svg', 'shape-1.svg', 'blob-3.svg']);
  assert.deepEqual(cat.shape.map(e => e.file), ['shape-1.svg', 'shape-2.svg', 'shape-10.svg']);
  assert.deepEqual(cat.blob.map(e => e.file), ['blob-3.svg']);
});

test('an empty or missing listing yields an empty catalog', () => {
  assert.deepEqual(buildElementCatalog([]), {});
  assert.deepEqual(buildElementCatalog(null), {});
});

test('curated categories sort first, unknowns after alphabetically', () => {
  const cat = buildElementCatalog(['zzz-1.svg', 'shape-1.svg', 'blob-1.svg', 'aaa-1.svg']);
  assert.deepEqual(orderedCategories(cat), ['shape', 'blob', 'aaa', 'zzz']);
});

test('a category label falls back to a titlecased id when unlisted', () => {
  assert.equal(categoryLabel('shape'), 'Shapes');
  assert.equal(categoryLabel('mystery'), 'Mystery');
});

test('a square SVG is raster-sized to the target on both axes', () => {
  // The Fluent emoji case: 32x32 intrinsic, rasterised at 32px, mush on the
  // canvas once scaled up to fill a layer.
  assert.deepEqual(svgRasterSize(32, 32), { width: 1024, height: 1024 });
});

test('a wide SVG fits its LONG edge to the target, keeping aspect', () => {
  // Fitting both axes would turn a 453x146 underline into a 1024x1024 sheet
  // of mostly-nothing.
  assert.deepEqual(svgRasterSize(453, 146), { width: 1024, height: 330 });
});

test('a tall SVG fits its long edge too', () => {
  assert.deepEqual(svgRasterSize(100, 400), { width: 256, height: 1024 });
});

test('a degenerate or missing viewBox falls back to a square target', () => {
  for (const [w, h] of [[0, 0], [-5, 10], [NaN, 32], [null, null], [undefined, undefined]]) {
    const r = svgRasterSize(w, h);
    assert.ok(Number.isFinite(r.width) && r.width > 0, `bad width for ${w}x${h}`);
    assert.ok(Number.isFinite(r.height) && r.height > 0, `bad height for ${w}x${h}`);
  }
});

test('the raster target is configurable', () => {
  assert.deepEqual(svgRasterSize(32, 32, 512), { width: 512, height: 512 });
});

test('every shipped element file parses under this convention', () => {
  const files = fs.readdirSync(ELEMENTS_DIR).filter(f => f.endsWith('.svg'));
  assert.ok(files.length > 0, 'expected shipped element files');
  for (const f of files) {
    assert.ok(parseElementFilename(f), `${f} does not match the category-N.svg convention`);
  }
});

test('every shipped element file is a bare SVG with no script/foreignObject', () => {
  // These render directly (not through a `d`-attribute extraction like masks),
  // so — unlike masks — the markup itself IS what reaches the DOM. Refuse
  // anything with an executable surface.
  const files = fs.readdirSync(ELEMENTS_DIR).filter(f => f.endsWith('.svg'));
  for (const f of files) {
    const svg = fs.readFileSync(path.join(ELEMENTS_DIR, f), 'utf8');
    assert.doesNotMatch(svg, /<script|foreignObject|onload=|onerror=/i, `${f} has an executable surface`);
    assert.match(svg, /^\s*<svg[\s>]/, `${f} must start with an <svg> root element`);
  }
});
