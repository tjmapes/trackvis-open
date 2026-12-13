import { test } from 'node:test';
import assert from 'node:assert/strict';
import { proxiedMediaUrl } from '../public/pexels-url.js';

test('rewrites a videos.pexels.com URL to the same-origin proxy', () => {
  const raw = 'https://videos.pexels.com/video-files/3987668/3987668-hd_1920_1080_24fps.mp4';
  assert.equal(proxiedMediaUrl(raw), `/pexels/video?url=${encodeURIComponent(raw)}`);
});

test('rewrites player.vimeo.com too', () => {
  const raw = 'https://player.vimeo.com/external/123.mp4?s=abc';
  assert.equal(proxiedMediaUrl(raw), `/pexels/video?url=${encodeURIComponent(raw)}`);
});

test('is idempotent — an already-proxied path is returned untouched', () => {
  const proxied = '/pexels/video?url=https%3A%2F%2Fvideos.pexels.com%2Fx.mp4';
  assert.equal(proxiedMediaUrl(proxied), proxied);
});

test('leaves blob:, data: and other hosts alone', () => {
  for (const u of [
    'blob:http://localhost:5173/abc-123',
    'data:video/mp4;base64,AAAA',
    'https://example-project.supabase.co/storage/v1/object/public/template-posters/dj/v.mp4',
    'https://example.com/clip.mp4',
  ]) {
    assert.equal(proxiedMediaUrl(u), u);
  }
});

test('null / non-string in, same value out', () => {
  assert.equal(proxiedMediaUrl(null), null);
  assert.equal(proxiedMediaUrl(undefined), undefined);
  assert.equal(proxiedMediaUrl(''), '');
});
