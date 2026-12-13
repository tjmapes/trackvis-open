// The panel builders are pure — id in, HTML out — so they can be asserted
// directly instead of by opening a browser, which is the entire reason they
// were extracted from main.js.
//
// The assertion that matters is NOT "does it look right". It is: does the
// markup still contain every id main.js binds to? That is the failure this
// split could realistically introduce — a renamed or dropped id produces a
// panel that renders perfectly and does nothing, which is exactly the class of
// bug that has cost the most time in this codebase (a control that exists but
// is wired to nothing).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildTextLayerPanelHTML,
  buildImageLayerPanelHTML,
  buildPhotoLayerPanelHTML,
} from '../public/layer-panel-html.js';
import { FONT_FAMILIES } from '../public/fonts.js';

// Every module that could bind a panel control, not just main.js — ids are
// bound from assets-panel.js, media-thumb.js and mask-panel.js too.
const SRC = ['main.js', 'assets-panel.js', 'media-thumb.js', 'mask-panel.js',
  'ctx-toolbar.js', 'desktop-editor.js', 'mobile-editor.js']
  .map((f) => {
    try { return readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'); }
    catch { return ''; }
  }).join('\n');
const MAIN = SRC;

/**
 * Ids the panels emit that nothing binds.
 *
 * `UploadBtn` is an id on a <label> that nothing references — not JS, not CSS,
 * not HTML. Inert rather than load-bearing, so it is safe to drop, but this
 * extraction is meant to be a no-op and dropping it is not one.
 *
 * `MotionSettings` is a genuinely dead container — nothing populates it
 * (renderLayerFxSettings targets `${id}FxSettings`) — but it IS styled
 * (.motion-settings-panel has padding), so deleting it would move the panel by
 * 10px. That is a layout change, and this extraction is supposed to be a
 * no-op, so it is recorded here rather than quietly removed. Delete it in a
 * change that owns the visual diff.
 */
const KNOWN_DEAD = new Set(['MotionSettings', 'UploadBtn']);

/**
 * Every `${something}Suffix` main.js looks up by id, as a bare suffix list.
 *
 * Deliberately NOT just `${id}` — the codebase binds through several variable
 * names (`id`, `layerId`, `srcId`). Matching only one of them reported eight
 * live controls as orphans on the first run, which would have been a false
 * alarm dressed up as a passing standard.
 */
function boundSuffixes() {
  const out = new Set();
  // `${layerId}Foo` / `${id}Foo` / `${srcId}Foo`
  for (const m of MAIN.matchAll(/\$\{\s*[A-Za-z_$][\w$]*\s*\}([A-Za-z][A-Za-z0-9]*)/g)) out.add(m[1]);
  // `q('Foo')` — main.js:4190 defines `const q = suffix => p(suffix)`, a
  // per-layer id lookup that never spells the layer id out.
  for (const m of MAIN.matchAll(/\bq\(\s*['"`]([A-Za-z][A-Za-z0-9]*)['"`]\s*\)/g)) out.add(m[1]);
  return [...out];
}

/** Ids present in a built panel, for a known layer id. */
function idsIn(html, layerId) {
  const out = new Set();
  for (const m of html.matchAll(/id="([^"]+)"/g)) {
    if (m[1].startsWith(layerId)) out.add(m[1].slice(layerId.length));
  }
  return out;
}

test('builders are pure: same input, same output, no globals needed', () => {
  // If these touched module state or the DOM they would throw under node,
  // which has neither. That they run at all is half the assertion.
  const a = buildPhotoLayerPanelHTML('photo_1');
  const b = buildPhotoLayerPanelHTML('photo_1');
  assert.equal(a, b);
  assert.ok(a.length > 500, 'panel markup should be substantial');
});

test('builders interpolate the layer id everywhere, not a hardcoded one', () => {
  for (const build of [buildTextLayerPanelHTML, buildImageLayerPanelHTML, buildPhotoLayerPanelHTML]) {
    const html = build('zz_probe');
    assert.ok(html.includes('zz_probe'), `${build.name} never used its id`);
    // A stale hardcoded id would survive extraction unnoticed and bind the
    // wrong layer's controls — the same shape as the Replace-target bug.
    assert.ok(!/id="(photo|text1|logo)[A-Z]/.test(html),
      `${build.name} contains a hardcoded layer id`);
  }
});

test('photo panel still carries the ids main.js binds', () => {
  const html = buildPhotoLayerPanelHTML('photo_x');
  const present = idsIn(html, 'photo_x');
  // Spot-check the controls whose wiring has actually broken before.
  for (const id of ['ImgBtn', 'ImgInput', 'FitFrameBtn', 'FillFrameBtn']) {
    assert.ok(present.has(id), `photo panel missing #\${id}${id}`);
  }
});

test('text panel still carries the ids main.js binds', () => {
  const html = buildTextLayerPanelHTML('text_x');
  const present = idsIn(html, 'text_x');
  for (const id of ['Font', 'Bold', 'Size']) {
    assert.ok(present.has(id), `text panel missing #\${id}${id}`);
  }
});

test('every id a builder emits is one main.js actually looks up', () => {
  // The reverse direction: markup that emits an id nothing binds is dead
  // weight, and usually the residue of a half-finished rename.
  const bound = new Set(boundSuffixes());
  const emitted = new Set([
    ...idsIn(buildTextLayerPanelHTML('t'), 't'),
    ...idsIn(buildImageLayerPanelHTML('i'), 'i'),
    ...idsIn(buildPhotoLayerPanelHTML('p'), 'p'),
  ]);
  const orphans = [...emitted].filter((s) => !bound.has(s) && !KNOWN_DEAD.has(s));
  assert.deepEqual(orphans, [], `panel ids nothing binds: ${orphans.join(', ')}`);
});

test('font menu is data, and every entry is usable', () => {
  const keys = Object.keys(FONT_FAMILIES);
  assert.ok(keys.length > 5);
  for (const k of keys) {
    assert.equal(typeof FONT_FAMILIES[k].label, 'string', `${k} has no label`);
    assert.equal(typeof FONT_FAMILIES[k].stack, 'string', `${k} has no stack`);
  }
});

test('text panel offers exactly the fonts the data defines', () => {
  const html = buildTextLayerPanelHTML('t');
  for (const k of Object.keys(FONT_FAMILIES)) {
    assert.ok(html.includes(`value="${k}"`), `font ${k} missing from the picker`);
  }
});
