#!/usr/bin/env node
// Audit every bundled template for the defects that reach users.
//
//   node scripts/audit-templates.mjs              # schema + data only
//   node scripts/audit-templates.mjs --assets     # also HEAD every asset URL
//
// Written after three separate bugs traced back to template DATA rather than
// editor code: ghost photo layer records that painted over the design, and
// templates missing `layerIds` that left the previous scene's text on screen.
// Both were invisible until someone applied the template and saw it wrong.

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Shared with the renderer on purpose: these are the SAME functions the draw
// path uses, so a geometry check here cannot drift from what actually paints.
import { barGeometry } from '../public/wave-density.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DISK = path.join(ROOT, 'public', 'templates');
const CHECK_ASSETS = process.argv.includes('--assets');

const bold = (s) => `\x1b[1m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const yellow = (s) => `\x1b[33m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

// Artboard pixel sizes, mirroring ratioMap in main.js. Every ratio is 1080
// wide; only the height differs.
const RATIO_PX = {
  square:   { w: 1080, h: 1080 },
  portrait: { w: 1080, h: 1350 },
  story:    { w: 1080, h: 1920 },
};

const findings = [];
const add = (severity, id, rule, detail) => findings.push({ severity, id, rule, detail });

// ── Rules ──────────────────────────────────────────────────────────────────
//
// Each rule is named for the user-visible symptom, not the field, so a report
// says what someone would SEE rather than what is technically absent.

function auditSettings(id, s, source) {
  if (!s || typeof s !== 'object') {
    add('error', id, 'unreadable', 'no settings object');
    return;
  }

  // Fixed 01ef3b1. Without layerIds the text layer set is derived from
  // textLayers keys, which works but leaves the template unable to declare
  // "no text layers at all".
  if (!Array.isArray(s.layerIds)) {
    add('warn', id, 'no-layerIds',
      'text layers inferred from textLayers keys; cannot express "no text"');
  }
  if (!Array.isArray(s.photoLayerIds)) {
    add('warn', id, 'no-photoLayerIds',
      'photo layer set undeclared; the primary layer is restored by fallback');
  }

  // Fixed 85b1e66. A record in photoLayersData that no photoLayerIds entry
  // names came back as a visible full-bleed layer over the design.
  const pld = s.photoLayersData || {};
  if (Array.isArray(s.photoLayerIds)) {
    const declared = new Set(s.photoLayerIds);
    const ghosts = Object.keys(pld).filter((k) => !declared.has(k));
    if (ghosts.length) {
      add('error', id, 'ghost-photo-layers',
        `${ghosts.length} record(s) no layer declares: ${ghosts.slice(0, 4).join(', ')}${ghosts.length > 4 ? '…' : ''}`);
    }
    const missing = s.photoLayerIds.filter((k) => !Object.hasOwn(pld, k));
    if (missing.length) {
      add('warn', id, 'declared-without-data',
        `declares ${missing.join(', ')} with no photoLayersData entry`);
    }
  }

  // A declared, visible layer with no image cannot be drawn — the template
  // will not reproduce its own poster. This is how eleven templates shipped:
  // publishing skipped layers it could not serialise and succeeded anyway.
  // An ERROR, not a warning: it is visible to every user who applies it.
  const declaredList = Array.isArray(s.photoLayerIds) ? s.photoLayerIds : Object.keys(pld);
  const unrenderable = declaredList.filter((lid) => {
    const l = pld[lid];
    return l && typeof l === 'object' && !l._templateAsset && l.visible !== false && !l.bgVideoUrl;
  });
  if (unrenderable.length) {
    add('error', id, 'layer-without-image',
      `${unrenderable.length} visible layer(s) draw nothing: ${unrenderable.join(', ')}`);
  }

  // Every asset must live under this template's own folder. One pointing
  // elsewhere means the two templates share files: edit one, both change.
  for (const [lid, layer] of Object.entries(pld)) {
    const url = layer?._templateAsset;
    if (typeof url !== 'string' || !url.includes('/template-posters/')) continue;
    const rel = url.split('/template-posters/')[1].split('?')[0];
    if (!rel.startsWith(`${id}/`)) {
      add('error', id, 'foreign-asset', `${lid} points at ${rel}`);
    }
  }

  // Pexels serves several renditions; the picker can hand back a 640x360 one.
  // Upscaled onto a 1080x1920 canvas that is a 3x blowup, and it looks it.
  for (const [lid, layer] of Object.entries(pld)) {
    const v = layer?.bgVideoUrl;
    if (typeof v !== 'string') continue;
    const m = v.match(/_(\d+)_(\d+)_/) || v.match(/hd_(\d+)_(\d+)/);
    if (m && Number(m[1]) < 1000) {
      add('warn', id, 'low-res-video', `${lid} sources a ${m[1]}x${m[2]} clip — upscaled ~3x`);
    }
  }

  if (!s.currentRatio) {
    add('warn', id, 'no-ratio', 'panel cannot filter it by aspect ratio');
  }

  // layerOrder decides what paints on top. An id in the order that no longer
  // exists is harmless; a VISIBLE layer missing from it never renders.
  if (Array.isArray(s.layerOrder)) {
    const known = new Set([
      ...(s.photoLayerIds || Object.keys(pld)),
      ...(s.layerIds || Object.keys(s.textLayers || {})),
      ...(s.imageLayerIds || Object.keys(s.imageLayers || {})),
      'wave', 'logo',
    ]);
    const absent = [...known].filter((k) => !s.layerOrder.includes(k) && k !== 'logo');
    if (absent.length) {
      add('warn', id, 'layer-not-in-order',
        `${absent.join(', ')} exist but are not in layerOrder — they will not draw`);
    }
  } else {
    add('warn', id, 'no-layerOrder', 'draw order rebuilt from defaults');
  }

  // Will this template's waveform actually draw?
  //
  // Added after `in-the-clouds` shipped a combination — blocks + waveHeight 320
  // + waveSize 0.30 — that produced a NEGATIVE bar width. roundRect throws on a
  // negative radius, the throw escaped drawFrame, and the frame aborted before
  // the text pass, so the template rendered with no text at all.
  //
  // It survived 25 templates because nothing could evaluate the combination
  // without opening a browser and looking. That is the whole argument for this
  // rule: the arithmetic is shared with the renderer (public/wave-density.js,
  // the same GAPPED_STYLES table the draw functions use), so this cannot drift
  // from what actually paints, and it costs milliseconds per template.
  //
  // Only the styles that subtract gaps from the total width are checked —
  // `dots` sizes by radius and `pills` by slot, and neither can go negative.
  const geom = barGeometry({
    style: s.waveStyle,
    waveSize: Number(s.waveSize),
    waveHeight: Number(s.waveHeight),
    canvasW: RATIO_PX[s.currentRatio]?.w ?? 1080,
    canvasH: RATIO_PX[s.currentRatio]?.h ?? 1920,
    density: Number(s.waveDensity) || 1,
  });
  if (geom) {
    // Should never fire — fitCount makes the drawn geometry valid by
    // construction. Kept as the backstop that would catch a future change
    // removing that guarantee, which is exactly how this class shipped before.
    if (!(geom.barWidth > 0)) {
      add('error', id, 'waveform-cannot-draw',
        `${geom.style} at size ${s.waveSize} / height ${s.waveHeight} gives a bar width of `
        + `${geom.barWidth.toFixed(2)}px — the renderer throws and the whole frame, text included, fails`);
    } else if (geom.requested > geom.count) {
      // The real signal: this template asks for a density its own width cannot
      // hold, so the renderer quietly draws something other than what was
      // authored. Both templates that broke were like this — in-the-clouds
      // wanted 50 bars in 324px (-2.48px each) and blitz wanted 41 in 400px
      // (0.83px each).
      add('warn', id, 'waveform-overcrowded',
        `${geom.style} asks for ${geom.requested} bars at size ${s.waveSize} / height ${s.waveHeight}, `
        + `but only ${geom.count} fit — unclamped that is ${geom.requestedWidth.toFixed(2)}px per bar. `
        + `Rendered at ${geom.barWidth.toFixed(2)}px, so it draws, but not as authored`);
    }
  }

  const textCount = (s.layerIds || Object.keys(s.textLayers || {})).length;
  const photoCount = (s.photoLayerIds || Object.keys(pld)).length;
  return { source, textCount, photoCount, assets: Object.values(pld).filter((l) => l?._templateAsset).length };
}

// ── Disk templates ─────────────────────────────────────────────────────────

const SKIP = new Set(['catalog.json', 'index.json']);
const rows = [];

if (existsSync(DISK)) {
  for (const file of readdirSync(DISK).filter((f) => f.endsWith('.json') && !SKIP.has(f))) {
    const id = file.replace(/\.json$/, '');
    let tpl;
    try { tpl = JSON.parse(readFileSync(path.join(DISK, file), 'utf8')); }
    catch (err) { add('error', id, 'invalid-json', err.message); continue; }
    const stats = auditSettings(id, tpl.settings, 'disk');
    if (stats) rows.push({ id, ...stats });
  }
}

// ── Optional: are the asset URLs actually reachable? ───────────────────────

if (CHECK_ASSETS) {
  const urls = new Map();
  const collect = (id, s) => {
    for (const [lid, l] of Object.entries(s?.photoLayersData || {})) {
      if (l?._templateAsset) urls.set(l._templateAsset, `${id}:${lid}`);
    }
  };
  const results = await Promise.all([...urls].map(async ([u, where]) => {
    try {
      const r = await fetch(u, { method: 'HEAD' });
      return { u, where, ok: r.ok, status: r.status, bytes: Number(r.headers.get('content-length') || 0) };
    } catch (err) { return { u, where, ok: false, status: err.message, bytes: 0 }; }
  }));
  for (const r of results) {
    if (!r.ok) add('error', r.where.split(':')[0], 'asset-missing', `${r.where} -> ${r.status}`);
    // A 1080-wide canvas does not need a 500KB source; oversized assets are the
    // single biggest lever on how fast a template applies.
    else if (r.bytes > 300_000) {
      add('warn', r.where.split(':')[0], 'asset-oversized',
        `${r.where} is ${Math.round(r.bytes / 1024)}KB`);
    }
  }
}

// ── Report ─────────────────────────────────────────────────────────────────

const errors = findings.filter((f) => f.severity === 'error');
const warns = findings.filter((f) => f.severity === 'warn');

console.log(bold(`\nTemplate audit — ${rows.length} templates`));
console.log(dim(CHECK_ASSETS ? '  (assets checked)' : '  (pass --assets to verify asset URLs)'));

const byRule = {};
for (const f of findings) (byRule[f.rule] = byRule[f.rule] || []).push(f);

for (const severity of ['error', 'warn']) {
  const rules = Object.entries(byRule).filter(([, fs]) => fs[0].severity === severity);
  if (!rules.length) continue;
  console.log(bold(`\n${severity === 'error' ? red('ERRORS') : yellow('WARNINGS')}`));
  for (const [rule, fs] of rules.sort((a, b) => b[1].length - a[1].length)) {
    console.log(`\n  ${bold(rule)} ${dim(`(${fs.length})`)}`);
    for (const f of fs.slice(0, 12)) console.log(`    ${f.id.padEnd(22)} ${f.detail}`);
    if (fs.length > 12) console.log(dim(`    … and ${fs.length - 12} more`));
  }
}

if (!findings.length) console.log('\n  no issues found');

console.log(bold('\nInventory'));
console.log(dim('  id                     source  text  photo  assets'));
for (const r of rows.sort((a, b) => a.id.localeCompare(b.id))) {
  console.log(`  ${r.id.padEnd(22)} ${r.source.padEnd(6)} ${String(r.textCount).padStart(4)} ${String(r.photoCount).padStart(6)} ${String(r.assets).padStart(7)}`);
}

console.log(`\n${errors.length} error(s), ${warns.length} warning(s)\n`);
process.exit(errors.length ? 1 : 0);
