import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundleForLayer, asResolvableLayer } from '../public/template-bundle.js';

// A stand-in for the browser's Blob: the module only ever checks `instanceof
// Blob` and passes the value through, and node's Blob satisfies that.
const blobOf = (s) => new Blob([s]);

const TPL = 'https://cdn/templates/galactic/photo.jpg';
const REMOTE = 'https://images.pexels.com/photos/285437/x.jpeg';

test('bytes on the live layer are what gets uploaded', () => {
  const b = blobOf('live');
  const out = bundleForLayer({
    layerData: { _imgName: 'cover.png', _templateAsset: TPL },
    cachedRecord: { blob: blobOf('cached'), sourceUrl: TPL },
    liveBlob: b,
  });
  assert.deepEqual(out, { kind: 'blob', blob: b, name: 'cover.png' });
});

test('a cached blob is used when the layer holds none', () => {
  const b = blobOf('cached');
  const out = bundleForLayer({
    layerData: { _imgName: 'cover.png' },
    cachedRecord: { blob: b, name: 'cover.png', sourceUrl: null },
  });
  assert.equal(out.kind, 'blob');
  assert.equal(out.blob, b);
});

test('a remote source is stored as a URL, not re-uploaded', () => {
  const out = bundleForLayer({ layerData: { _imgName: 'Pexels · 285437', _imgSourceUrl: REMOTE } });
  assert.deepEqual(out, { kind: 'url', sourceUrl: REMOTE, name: 'Pexels · 285437' });
});

test("a template-owned layer stores the template's own asset", () => {
  const out = bundleForLayer({ layerData: { _imgName: 'bg', _templateAsset: TPL } });
  assert.deepEqual(out, { kind: 'url', sourceUrl: TPL, name: 'bg' });
});

test('an icon layer contributes nothing — it regenerates', () => {
  const out = bundleForLayer({ layerData: { _imgName: 'Apple Music', iconFile: 'apple-music-icon.svg' } });
  assert.deepEqual(out, { kind: 'skip', reason: 'icon' });
});

test('a video layer contributes nothing — bgVideoUrl restores it', () => {
  assert.equal(bundleForLayer({ layerData: { bgVideoUrl: '/pexels/video?url=x' } }).kind, 'skip');
  assert.equal(bundleForLayer({ layerData: { bgVideoUrl: 'blob:https://app/x' } }).kind, 'skip');
});

test('a layer with nothing at all is skipped, and says so', () => {
  assert.deepEqual(bundleForLayer({ layerData: { _imgName: 'gone.png' } }), { kind: 'skip', reason: 'none' });
  assert.deepEqual(bundleForLayer({}), { kind: 'skip', reason: 'none' });
});

// The hole that produced "Some layers didn't upload (…webp)": an overlay
// restored from a synced scene carries a blob: imgUrl and nothing else.
test('an overlay blob: imgUrl is not a source', () => {
  const l = asResolvableLayer({ imgDisplayName: 'cover.webp', imgUrl: 'blob:https://app/abc' });
  assert.equal(l._imgSourceUrl, null);
  assert.deepEqual(bundleForLayer({ layerData: l }), { kind: 'skip', reason: 'none' });
});

test("an overlay's session bytes are found through the same path", () => {
  const b = blobOf('overlay');
  const l = asResolvableLayer({ imgDisplayName: 'cover.webp', imgUrl: 'blob:https://app/abc' });
  const out = bundleForLayer({ layerData: l, cachedRecord: { blob: b, name: 'cover.webp' } });
  assert.equal(out.kind, 'blob');
  assert.equal(out.name, 'cover.webp');
});

test('an overlay names its media with imgDisplayName', () => {
  const l = asResolvableLayer({ imgDisplayName: 'logo.png', imgUrl: 'https://cdn/logo.png' });
  assert.deepEqual(bundleForLayer({ layerData: l }), { kind: 'url', sourceUrl: 'https://cdn/logo.png', name: 'logo.png' });
});

test('an overlay carrying only a template asset still resolves', () => {
  const l = asResolvableLayer({ imgDisplayName: 'bg', _templateAsset: TPL });
  assert.deepEqual(bundleForLayer({ layerData: l }), { kind: 'url', sourceUrl: TPL, name: 'bg' });
});

test('asResolvableLayer prefers a real URL over the fields around it', () => {
  const l = asResolvableLayer({ imgUrl: 'blob:x', _imgSourceUrl: REMOTE, assetUrl: 'https://cdn/other.png' });
  assert.equal(l._imgSourceUrl, REMOTE);
});

// The flattened-JPEG rule lives in the resolver; this pins that the save path
// inherits it rather than re-deciding.
test('a re-encoded cached blob is refused in favour of its source', () => {
  const out = bundleForLayer({
    layerData: { _imgName: 'art.png', _imgSourceUrl: 'https://cdn/art.png' },
    cachedRecord: { blob: new Blob(['x'], { type: 'image/jpeg' }), sourceUrl: 'https://cdn/art.png' },
  });
  assert.deepEqual(out, { kind: 'url', sourceUrl: 'https://cdn/art.png', name: 'art.png' });
});
