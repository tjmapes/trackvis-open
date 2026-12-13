import { test } from 'node:test';
import assert from 'node:assert/strict';
import { templatePhotoLayerIds, ghostPhotoLayerIds, sameTemplateAsset, templateAssetUrl, shouldDropTemplateAsset, nextLayerProvenance } from '../public/template-layers.js';

// The bug these pin: applying "Electric summer" rendered a graffiti wall that
// is nowhere in the design. photoLayerIds listed 4 layers; photoLayersData held
// 16, the extra 12 being bare { _templateAsset } records the publish route
// invented for images the client uploaded but that were not layers. The apply
// loop walked the lookup instead of the list, and applyLoadedImage recreated
// each ghost at defaults — visible, full bleed — on top of the real design.

const electricSummerShape = {
  photoLayerIds: ['photo', 'photo_1783290208092', 'photo_1783290311907', 'photo_1786497023898'],
  photoLayersData: {
    photo: { visible: true, opacity: 1, _templateAsset: 'https://x/photo.webp' },
    photo_1783290208092: { visible: true, opacity: 1, _templateAsset: 'https://x/a.webp' },
    photo_1783290311907: { visible: true, opacity: 1, _templateAsset: 'https://x/b.webp' },
    photo_1786497023898: { visible: true, opacity: 1, _templateAsset: 'https://x/c.webp' },
    // the ghosts — no visible, no opacity, no frame
    photo_1785583156692: { _templateAsset: 'https://x/graffiti.webp' },
    photo_1785588800898: { _templateAsset: 'https://x/d.webp' },
  },
};

test('applies only the declared layers, ignoring ghost records', () => {
  assert.deepEqual(templatePhotoLayerIds(electricSummerShape), [
    'photo', 'photo_1783290208092', 'photo_1783290311907', 'photo_1786497023898',
  ]);
});

test('the graffiti layer is identified as a ghost', () => {
  const ghosts = ghostPhotoLayerIds(electricSummerShape);
  assert.deepEqual(ghosts, ['photo_1785583156692', 'photo_1785588800898']);
  assert.ok(!templatePhotoLayerIds(electricSummerShape).includes('photo_1785583156692'));
});

test('declared order is preserved, not photoLayersData key order', () => {
  const s = {
    photoLayerIds: ['c', 'a', 'b'],
    photoLayersData: { a: {}, b: {}, c: {} },
  };
  assert.deepEqual(templatePhotoLayerIds(s), ['c', 'a', 'b']);
});

test('a declared id with no data is dropped rather than applied as empty', () => {
  const s = { photoLayerIds: ['photo', 'missing'], photoLayersData: { photo: {} } };
  assert.deepEqual(templatePhotoLayerIds(s), ['photo']);
});

// Templates saved before photoLayerIds existed have no authoritative list. For
// those the lookup IS the list, and nothing may be treated as a ghost —
// filtering them to [] would apply a template with no photo layers at all.
test('legacy template without photoLayerIds falls back to every record', () => {
  const legacy = { photoLayersData: { photo: {}, photo_2: {} } };
  assert.deepEqual(templatePhotoLayerIds(legacy), ['photo', 'photo_2']);
  assert.deepEqual(ghostPhotoLayerIds(legacy), []);
});

test('clean templates report no ghosts', () => {
  const clean = { photoLayerIds: ['photo'], photoLayersData: { photo: { visible: true } } };
  assert.deepEqual(ghostPhotoLayerIds(clean), []);
  assert.deepEqual(templatePhotoLayerIds(clean), ['photo']);
});

test('missing or malformed settings never throw', () => {
  for (const bad of [undefined, null, {}, { photoLayersData: null }, { photoLayersData: 'x' }]) {
    assert.deepEqual(templatePhotoLayerIds(bad), []);
    assert.deepEqual(ghostPhotoLayerIds(bad), []);
  }
});

// Object.hasOwn, not `in` — a template id of "constructor" or "toString" would
// otherwise inherit from Object.prototype and be applied as a layer.
test('prototype keys are not mistaken for layer data', () => {
  const s = { photoLayerIds: ['constructor', 'toString'], photoLayersData: {} };
  assert.deepEqual(templatePhotoLayerIds(s), []);
});

// ── startTemplateAssetLoads ────────────────────────────────────────────────

import { startTemplateAssetLoads } from '../public/template-layers.js';

const io = (order, opts = {}) => ({
  dataFor: (id) => ({ _templateAsset: `asset-${id}` }),
  urlFor: (a) => `https://cdn/${a}`,
  load: (url) => {
    order.push(url);
    if (opts.failOn && url.includes(opts.failOn)) return Promise.reject(new Error('boom'));
    return new Promise((r) => setTimeout(() => r({ url }), opts.delay?.(url) ?? 0));
  },
});

test('all loads are started before any is awaited', () => {
  const started = [];
  const jobs = startTemplateAssetLoads(['a', 'b', 'c'], io(started));
  // Synchronously after the call, every request is already in flight.
  assert.deepEqual(started, ['https://cdn/asset-a', 'https://cdn/asset-b', 'https://cdn/asset-c']);
  assert.equal(jobs.length, 3);
});

test('jobs come back in declared order even when loads finish out of order', async () => {
  const started = [];
  // 'a' is slowest, so completion order is the reverse of declared order.
  const delay = (url) => (url.endsWith('a') ? 30 : url.endsWith('b') ? 15 : 0);
  const jobs = startTemplateAssetLoads(['a', 'b', 'c'], { ...io(started, { delay }) });
  const applied = [];
  for (const j of jobs) { await j.pending; applied.push(j.layerId); }
  assert.deepEqual(applied, ['a', 'b', 'c']);
});

test('a failed load resolves to the Error instead of rejecting', async () => {
  const jobs = startTemplateAssetLoads(['a', 'b'], io([], { failOn: 'asset-a' }));
  const first = await jobs[0].pending;
  assert.ok(first instanceof Error);
  assert.ok(!((await jobs[1].pending) instanceof Error));
});

test('a rejection while earlier jobs are pending does not go unhandled', async () => {
  let unhandled = null;
  const onUnhandled = (err) => { unhandled = err; };
  process.on('unhandledRejection', onUnhandled);
  const delay = (url) => (url.endsWith('a') ? 25 : 0);   // 'b' fails first, 'a' still pending
  const jobs = startTemplateAssetLoads(['a', 'b'], io([], { failOn: 'asset-b', delay }));
  for (const j of jobs) await j.pending;
  await new Promise((r) => setTimeout(r, 20));
  process.off('unhandledRejection', onUnhandled);
  assert.equal(unhandled, null);
});

test('layers with no asset are skipped, not queued', () => {
  const started = [];
  const jobs = startTemplateAssetLoads(['a', 'b'], {
    dataFor: (id) => (id === 'a' ? { _templateAsset: 'x' } : {}),
    urlFor: (a) => a,
    load: (u) => { started.push(u); return Promise.resolve({}); },
  });
  assert.deepEqual(jobs.map((j) => j.layerId), ['a']);
  assert.deepEqual(started, ['x']);
});

// sameTemplateAsset: the session cache stores the fetched URL (with ?v=2 from
// templateAssetUrl), _templateAsset is the raw value — they must still compare
// equal or every template image refetches on every restore.
test('sameTemplateAsset ignores the v= cache-buster', () => {
  const raw = 'https://x.supabase.co/storage/v1/object/public/template-posters/live-session/p.webp';
  assert.equal(sameTemplateAsset(templateAssetUrl(raw), raw), true);
  assert.equal(sameTemplateAsset(raw, raw), true);
});

test('sameTemplateAsset still distinguishes genuinely different assets', () => {
  const a = 'https://x/template-posters/live-session/p.webp';
  const b = 'https://x/template-posters/mount-fuji/p.webp';
  assert.equal(sameTemplateAsset(templateAssetUrl(a), b), false);
});

test('sameTemplateAsset keeps non-v query params', () => {
  const a = 'https://x/p.webp?w=800&v=2';
  const b = 'https://x/p.webp?w=800';
  assert.equal(sameTemplateAsset(a, b), true);
  assert.equal(sameTemplateAsset('https://x/p.webp?w=800', 'https://x/p.webp?w=400'), false);
});

// ── templateAssetUrl is idempotent ───────────────────────────────────────────
//
// The URL it is handed is not always raw. A personal template's asset_urls
// entry is written back onto the layer as `_templateAsset` (applyMyTemplate),
// and a restore path can hand that value straight back in — so the same URL
// gets versioned twice. Blind appending produced `?v=2&v=2`, which Supabase
// Storage rejects with a 400: the template's primary background simply failed
// to load ("Could not load image: …/photo?v=2&v=2"). Reported on production.
test('templateAssetUrl: versioning an already-versioned url does not stack', () => {
  const raw = 'https://cdn.example/storage/v1/object/public/user-template-assets/u/t/photo';
  const once = templateAssetUrl(raw);
  assert.equal(templateAssetUrl(once), once);
  assert.equal(templateAssetUrl(templateAssetUrl(once)), once);
  assert.equal((once.match(/[?&]v=/g) || []).length, 1);
});

test('templateAssetUrl: keeps other query params, replaces only the version', () => {
  const withParams = 'https://cdn.example/photo?token=abc&v=1';
  const out = templateAssetUrl(withParams);
  assert.ok(out.includes('token=abc'));
  assert.equal((out.match(/[?&]v=/g) || []).length, 1);
  assert.ok(!out.includes('v=1'));
  assert.equal(templateAssetUrl(out), out);
});

test('templateAssetUrl: data: urls and empty values pass through', () => {
  assert.equal(templateAssetUrl('data:image/png;base64,AAA'), 'data:image/png;base64,AAA');
  assert.equal(templateAssetUrl(''), '');
  assert.equal(templateAssetUrl(null), null);
});

// ── shouldDropTemplateAsset ──────────────────────────────────────────────────
const TPL = 'https://cdn/templates/galactic/photo.jpg';

test('replacing with different media drops the template claim', () => {
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: 'https://images.pexels.com/x.jpg' }), true);
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: null, hasFreshBlob: true }), true);
});

test('loading the template asset itself keeps the claim, version or not', () => {
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: TPL }), false);
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: templateAssetUrl(TPL) }), false);
});

test('a cache restore carries no source and must keep the claim', () => {
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: null, hasFreshBlob: false }), false);
  assert.equal(shouldDropTemplateAsset({ templateAsset: TPL, incomingSourceUrl: '', hasFreshBlob: false }), false);
});

test('a layer with no claim is unaffected', () => {
  assert.equal(shouldDropTemplateAsset({ templateAsset: null, incomingSourceUrl: 'https://x/y.jpg', hasFreshBlob: true }), false);
  assert.equal(shouldDropTemplateAsset({}), false);
});

// ── nextLayerProvenance ──────────────────────────────────────────────────────
test('a remote source is recorded and clears a mismatched template claim', () => {
  assert.deepEqual(
    nextLayerProvenance({ imgSourceUrl: null, templateAsset: TPL, incomingSourceUrl: 'https://images.pexels.com/x.jpg' }),
    { _imgSourceUrl: 'https://images.pexels.com/x.jpg', _templateAsset: null });
});

test('a local upload keeps the old remote breadcrumb but drops the claim', () => {
  assert.deepEqual(
    nextLayerProvenance({ imgSourceUrl: 'https://old/x.jpg', templateAsset: TPL, incomingSourceUrl: null, hasFreshBlob: true }),
    { _imgSourceUrl: 'https://old/x.jpg', _templateAsset: null });
});

test('a cache restore changes nothing', () => {
  assert.deepEqual(
    nextLayerProvenance({ imgSourceUrl: 'https://old/x.jpg', templateAsset: TPL, incomingSourceUrl: null, hasFreshBlob: false }),
    { _imgSourceUrl: 'https://old/x.jpg', _templateAsset: TPL });
});

test('loading the template asset itself keeps the claim', () => {
  assert.deepEqual(
    nextLayerProvenance({ imgSourceUrl: null, templateAsset: TPL, incomingSourceUrl: templateAssetUrl(TPL) }),
    { _imgSourceUrl: templateAssetUrl(TPL), _templateAsset: TPL });
});

test('blob: and data: sources are never recorded as a breadcrumb', () => {
  assert.equal(nextLayerProvenance({ incomingSourceUrl: 'blob:https://app/abc' })._imgSourceUrl, null);
  assert.equal(nextLayerProvenance({ incomingSourceUrl: 'data:image/png;base64,AA' })._imgSourceUrl, null);
});
