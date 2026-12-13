import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAnimatedWebp, isAnimatedSource } from '../public/animated-media.js';

// Minimal WebP headers. Only the first 21 bytes matter, which is the whole
// point — animation is decidable without downloading the image.
function webpHeader(fourCC, flags = 0) {
  const b = new Uint8Array(32);
  const put = (off, s) => { for (let i = 0; i < s.length; i++) b[off + i] = s.charCodeAt(i); };
  put(0, 'RIFF');
  put(8, 'WEBP');
  put(12, fourCC);
  b[20] = flags;
  return b;
}

test('extended WebP with the ANIMATION flag is animated', () => {
  assert.equal(isAnimatedWebp(webpHeader('VP8X', 0x02)), true);
});

test('extended WebP without the ANIMATION flag is static', () => {
  // VP8X is also used for alpha, ICC, EXIF — none of which mean animation.
  assert.equal(isAnimatedWebp(webpHeader('VP8X', 0x00)), false);
  assert.equal(isAnimatedWebp(webpHeader('VP8X', 0x10)), false); // alpha only
  assert.equal(isAnimatedWebp(webpHeader('VP8X', 0x20)), false); // ICC only
});

test('ANIMATION flag is detected alongside other flags', () => {
  assert.equal(isAnimatedWebp(webpHeader('VP8X', 0x02 | 0x10 | 0x20)), true);
});

test('simple lossy and lossless WebP are static by definition', () => {
  // This is the case that was breaking every template photo.
  assert.equal(isAnimatedWebp(webpHeader('VP8 ')), false);
  assert.equal(isAnimatedWebp(webpHeader('VP8L')), false);
});

test('non-WebP and truncated data are treated as static', () => {
  assert.equal(isAnimatedWebp(new Uint8Array(0)), false);
  assert.equal(isAnimatedWebp(null), false);
  assert.equal(isAnimatedWebp(undefined), false);
  assert.equal(isAnimatedWebp(new Uint8Array(10)), false); // too short to decide
  const png = new Uint8Array(32); png.set([0x89, 0x50, 0x4e, 0x47], 0);
  assert.equal(isAnimatedWebp(png), false);
  const notWebp = webpHeader('VP8X', 0x02); notWebp[8] = 0x00; // corrupt "WEBP"
  assert.equal(isAnimatedWebp(notWebp), false);
});

// ── source-level decision ────────────────────────────────────────────────

test('GIF is assumed animated without inspecting bytes', () => {
  assert.equal(isAnimatedSource('https://x/y/a.gif'), true);
  assert.equal(isAnimatedSource('https://x/y/a.gif?v=2'), true);
});

test('a static WebP template asset is NOT animated — the reported bug', () => {
  const url = 'https://…/template-posters/space/photo.webp?v=2';
  // The old rule matched this URL on extension alone and skipped grading.
  assert.equal(isAnimatedSource(url, webpHeader('VP8 ')), false);
  assert.equal(isAnimatedSource(url, webpHeader('VP8X', 0x10)), false);
});

test('an animated WebP is still detected', () => {
  assert.equal(isAnimatedSource('https://x/y/a.webp', webpHeader('VP8X', 0x02)), true);
});

test('unknown bytes default to static', () => {
  // Safe direction: a static image wrongly marked animated loses grading
  // outright; an animated one wrongly marked static just renders as a still.
  assert.equal(isAnimatedSource('https://x/y/a.webp', null), false);
  assert.equal(isAnimatedSource('https://x/y/photo.jpg'), false);
});
