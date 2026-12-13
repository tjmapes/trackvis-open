import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLayerMedia } from '../public/layer-media-source.js';

// The bug this module exists to kill, stated as a test:
//
// The published `carefree` template really shipped three layers whose
// `_imgSourceUrl` pointed at `amethyst/`'s folder while `_templateAsset`
// pointed at its own. The old resolution order preferred `_imgSourceUrl`, so
// every user on every device saw Amethyst's icons inside Carefree, cold, on a
// first click. `_templateAsset` must win.

const CAREFREE = 'https://x/storage/template-posters/carefree/photo_1787957158221.webp';
const AMETHYST = 'https://x/storage/template-posters/amethyst/photo_1787957158221.webp?v=2';

test('a template asset beats a disagreeing _imgSourceUrl', () => {
  const out = resolveLayerMedia({
    layerData: { _templateAsset: CAREFREE, _imgSourceUrl: AMETHYST },
  });
  assert.equal(out.kind, 'templateAsset');
  assert.equal(out.url, CAREFREE);
});

test('a cached blob from ANOTHER template is refused; the template asset wins', () => {
  // The session cache is keyed by layer id alone, and layer ids are reused
  // across templates — so this is the warm-cache half of the same bug.
  const out = resolveLayerMedia({
    layerData: { _templateAsset: CAREFREE },
    cachedRecord: { blob: { type: 'image/webp' }, sourceUrl: AMETHYST, name: 'Spotify' },
  });
  assert.equal(out.kind, 'templateAsset');
  assert.equal(out.url, CAREFREE);
});

test('a cached blob from THIS template is accepted', () => {
  const blob = { type: 'image/webp' };
  const out = resolveLayerMedia({
    layerData: { _templateAsset: CAREFREE },
    // Same asset, carrying templateAssetUrl()'s ?v= cache-buster.
    cachedRecord: { blob, sourceUrl: `${CAREFREE}?v=2`, name: 'Spotify' },
  });
  assert.equal(out.kind, 'cachedBlob');
  assert.equal(out.blob, blob);
});

test('an icon layer regenerates and never fetches, whatever else is set', () => {
  const out = resolveLayerMedia({
    layerData: {
      iconFile: 'spotify-logo.svg', iconColor: '#c1d8e7',
      _templateAsset: CAREFREE, _imgSourceUrl: AMETHYST,
    },
    cachedRecord: { blob: { type: 'image/webp' }, sourceUrl: AMETHYST },
  });
  assert.equal(out.kind, 'icon');
  assert.equal(out.iconFile, 'spotify-logo.svg');
  assert.equal(out.iconColor, '#c1d8e7');
});

test('video outranks any still on the same layer', () => {
  const out = resolveLayerMedia({
    layerData: {
      bgVideoUrl: 'https://cdn/clip.mp4', bgVideoDisplayName: 'Pexels · 1',
      _templateAsset: CAREFREE,
    },
  });
  assert.equal(out.kind, 'video');
  assert.equal(out.url, 'https://cdn/clip.mp4');
  assert.equal(out.name, 'Pexels · 1');
});

test('a blob: video defers to the caller’s vid-<id> lookup', () => {
  const out = resolveLayerMedia({ layerData: { bgVideoUrl: 'blob:https://app/abc' } });
  assert.equal(out.kind, 'cachedVideo');
});

// ── layers the user owns (no template declares them) ────────────────────────

test('user media: a cached blob wins', () => {
  const blob = { type: 'image/png' };
  const out = resolveLayerMedia({
    layerData: { _imgSourceUrl: 'https://images.pexels.com/photos/1/x.jpeg' },
    cachedRecord: { blob, sourceUrl: 'https://images.pexels.com/photos/1/x.jpeg' },
  });
  assert.equal(out.kind, 'cachedBlob');
  assert.equal(out.blob, blob);
});

test('user media: falls back to _imgSourceUrl when there is no cache', () => {
  const url = 'https://images.pexels.com/photos/1/x.jpeg';
  const out = resolveLayerMedia({ layerData: { _imgSourceUrl: url } });
  assert.equal(out.kind, 'sourceUrl');
  assert.equal(out.url, url);
});

test('a JPEG blob recorded against a png/webp source is refused as flattened', () => {
  // Pre-existing guard, preserved: an older build re-encoded through a canvas,
  // destroying alpha and animation. Refetch beats showing that.
  const out = resolveLayerMedia({
    layerData: { _imgSourceUrl: 'https://cdn/logo.png' },
    cachedRecord: { blob: { type: 'image/jpeg' }, sourceUrl: 'https://cdn/logo.png' },
  });
  assert.equal(out.kind, 'sourceUrl');
  assert.equal(out.url, 'https://cdn/logo.png');
});

test('a blob: _imgSourceUrl is not remote and is never chased', () => {
  const out = resolveLayerMedia({ layerData: { _imgSourceUrl: 'blob:https://app/dead' } });
  assert.equal(out.kind, 'none');
});

test('nothing declared at all resolves to none', () => {
  assert.equal(resolveLayerMedia({ layerData: {} }).kind, 'none');
  assert.equal(resolveLayerMedia({}).kind, 'none');
  assert.equal(resolveLayerMedia().kind, 'none');
});

test('the empty-string cases do not masquerade as media', () => {
  assert.equal(resolveLayerMedia({ layerData: { bgVideoUrl: '', _templateAsset: '' } }).kind, 'none');
  assert.equal(resolveLayerMedia({ layerData: { iconFile: '' } }).kind, 'none');
});
