import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  clampWindow, fitBox, frameCount, estimateBytes, formatBytes, formatTime,
  sourceTimeFor, isSourceTooLong, effectiveVideoStart, hasAudibleSignal, proxyCacheKey,
  shouldCacheOriginal, MAX_CACHED_ORIGINAL_BYTES,
  videoSizeVerdict, VIDEO_WARN_MB, MAX_VIDEO_MB,
  MIN_CLIP_SEC, MAX_CLIP_SEC, MAX_SOURCE_SEC,
} from '../public/video-trim-math.js';

test('videoSizeVerdict: ok / warn / reject bands', () => {
  const MB = 1024 * 1024;
  assert.equal(videoSizeVerdict(10 * MB), 'ok');
  assert.equal(videoSizeVerdict(VIDEO_WARN_MB * MB), 'ok');       // boundary inclusive of ok
  assert.equal(videoSizeVerdict((VIDEO_WARN_MB + 1) * MB), 'warn');
  assert.equal(videoSizeVerdict(MAX_VIDEO_MB * MB), 'warn');      // boundary still accepted
  assert.equal(videoSizeVerdict((MAX_VIDEO_MB + 1) * MB), 'reject');
  assert.equal(videoSizeVerdict(150 * MB), 'reject');
  assert.equal(videoSizeVerdict(0), 'ok');
  assert.equal(videoSizeVerdict(null), 'ok');
  assert.ok(VIDEO_WARN_MB < MAX_VIDEO_MB);
});

// ── Render-time offset (the whole trim mechanism) ────────────────────────────

test('a video with no offset behaves exactly as it does today', () => {
  // The pre-existing behaviour is `timeSec % dur`. A zero offset must not
  // change a single frame of it, or every existing scene shifts.
  for (const t of [0, 5, 30, 171]) {
    assert.equal(sourceTimeFor(t, 0, 60), t % 60);
  }
});

test('an offset starts the video at its window and keeps looping', () => {
  assert.equal(sourceTimeFor(0, 45, 171), 45);
  assert.equal(sourceTimeFor(10, 45, 171), 55);
  // Past the end of the source, it wraps — a 20s scene over a 50s source
  // starting at 40s plays 40-50 then 0-10.
  assert.equal(sourceTimeFor(15, 40, 50), 5);
});

test('an offset beyond the source is clamped, not wrapped', () => {
  // Wrapping here would silently play from somewhere the user never chose.
  assert.equal(sourceTimeFor(0, 999, 60), 0);
  assert.equal(sourceTimeFor(5, 999, 60), 5);
});

test('offset maths degrade to 0 rather than NaN', () => {
  for (const [t, s, d] of [[0, 0, 0], [1, 1, -5], [NaN, 1, 60], [1, NaN, 60], [1, 1, null]]) {
    assert.ok(Number.isFinite(sourceTimeFor(t, s, d)), `NaN for ${t}/${s}/${d}`);
  }
});

test('sources longer than the cap are refused', () => {
  assert.equal(isSourceTooLong(MAX_SOURCE_SEC - 1), false);
  assert.equal(isSourceTooLong(MAX_SOURCE_SEC), false);
  assert.equal(isSourceTooLong(MAX_SOURCE_SEC + 1), true);
  assert.equal(isSourceTooLong(0), false);
  assert.equal(isSourceTooLong(null), false);
});

// ── Window clamping ──────────────────────────────────────────────────────────

test('a window well inside the source is returned unchanged', () => {
  assert.deepEqual(clampWindow(10, 5, 60), { start: 10, duration: 5 });
});

test('a window running past the end pulls the START back, keeping duration', () => {
  // Shortening instead would silently change the length of a clip the user
  // already chose; moving the start keeps what they asked for.
  assert.deepEqual(clampWindow(58, 5, 60), { start: 55, duration: 5 });
});

test('duration is capped at the export ceiling', () => {
  const w = clampWindow(0, 120, 600);
  assert.equal(w.duration, MAX_CLIP_SEC, 'trimming longer than the app can export makes a useless file');
});

test('duration is floored at the minimum clip length', () => {
  assert.equal(clampWindow(0, 0.2, 60).duration, MIN_CLIP_SEC);
});

test('a source shorter than the minimum yields the whole source, not nothing', () => {
  // Refusing to trim a 0.5s clip is not the same as failing.
  assert.deepEqual(clampWindow(0, 1, 0.5), { start: 0, duration: 0.5 });
});

test('a source shorter than the ceiling caps at the source, not the ceiling', () => {
  assert.deepEqual(clampWindow(0, MAX_CLIP_SEC, 8), { start: 0, duration: 8 });
});

test('a negative or out-of-range start is brought back inside', () => {
  assert.equal(clampWindow(-10, 5, 60).start, 0);
  assert.equal(clampWindow(999, 5, 60).start, 55);
});

test('a zero-length or missing source yields an empty window rather than NaN', () => {
  for (const src of [0, -1, null, undefined, NaN]) {
    const w = clampWindow(1, 5, src);
    assert.ok(Number.isFinite(w.start) && Number.isFinite(w.duration), `NaN for source ${src}`);
    assert.deepEqual(w, { start: 0, duration: 0 });
  }
});

// ── Output sizing ────────────────────────────────────────────────────────────

test('a 4K portrait source is fitted into the 1080x1920 box', () => {
  assert.deepEqual(fitBox(2160, 3840), { width: 1080, height: 1920 });
});

test('a landscape source is fitted by whichever edge binds first', () => {
  assert.deepEqual(fitBox(3840, 2160), { width: 1080, height: 608 });
});

test('a small source is never upscaled', () => {
  // Upscaling produces a bigger file carrying no more detail.
  assert.deepEqual(fitBox(640, 360), { width: 640, height: 360 });
});

test('dimensions always come back even, for yuv420p', () => {
  // An odd dimension is rejected by the encoder rather than corrected.
  for (const [w, h] of [[1081, 1921], [999, 333], [1, 1], [7, 13]]) {
    const r = fitBox(w, h);
    assert.equal(r.width % 2, 0, `odd width from ${w}x${h}`);
    assert.equal(r.height % 2, 0, `odd height from ${w}x${h}`);
    assert.ok(r.width >= 2 && r.height >= 2);
  }
});

test('a degenerate size yields zeroes rather than NaN', () => {
  for (const [w, h] of [[0, 0], [-5, 100], [null, null], [undefined, 100]]) {
    assert.deepEqual(fitBox(w, h), { width: 0, height: 0 });
  }
});

// ── Counts and estimates ─────────────────────────────────────────────────────

test('frame count is duration times rate', () => {
  assert.equal(frameCount(20, 24), 480);
  assert.equal(frameCount(0.5, 24), 12);
});

test('frame count degrades safely', () => {
  assert.equal(frameCount(0, 24), 0);
  assert.equal(frameCount(-5, 24), 0);
  assert.equal(frameCount(10, 0), 10, 'a zero rate falls back to 1fps rather than dividing by zero');
});

test('size estimate scales with duration and bitrate', () => {
  assert.equal(estimateBytes(8, 8e6, 0), 8e6);
  assert.equal(estimateBytes(0, 8e6), 0);
});

test('byte and time formatting stay readable at every magnitude', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(5 * 1024 ** 2), '5.0 MB');
  assert.equal(formatBytes(2 * 1024 ** 3), '2.00 GB');
  assert.equal(formatBytes(-1), '0 B');
  assert.equal(formatTime(0), '0:00.0');
  assert.equal(formatTime(65.25), '1:05.3');
  assert.equal(formatTime(9.5, 0), '0:10', 'pad is decided from the FORMATTED value, not the raw one');
  assert.equal(formatTime(59.96, 1), '1:00.0', 'rounding that carries must not print 0:60.0');
  assert.equal(formatTime(5, 0), '0:05');
});

// ── Who owns the clock ───────────────────────────────────────────────────────

const OWNS = { kind: 'layer', layerId: 'photo_2' };

test('the layer supplying the audio starts where the audio starts', () => {
  // Its own videoStart is deliberately different and must be ignored: the
  // picture cannot begin somewhere the sound does not.
  assert.equal(effectiveVideoStart('photo_2', { videoStart: 80 }, OWNS, 45), 45);
});

test('every other layer keeps its own independent offset', () => {
  assert.equal(effectiveVideoStart('photo_3', { videoStart: 80 }, OWNS, 45), 80);
});

test('with a file as the audio source, no layer is bound', () => {
  const fileSrc = { kind: 'file', name: 'song.mp3' };
  assert.equal(effectiveVideoStart('photo_2', { videoStart: 80 }, fileSrc, 45), 80);
});

test('with no audio at all, layers still keep their offsets', () => {
  // Silence must not quietly reset every video to zero.
  assert.equal(effectiveVideoStart('photo_2', { videoStart: 80 }, null, 45), 80);
  assert.equal(effectiveVideoStart('photo_2', { videoStart: 80 }, undefined, 45), 80);
});

test('a missing or malformed offset degrades to 0, never NaN', () => {
  for (const layer of [{}, null, undefined, { videoStart: NaN }, { videoStart: -5 }]) {
    const v = effectiveVideoStart('photo_2', layer, null, 0);
    assert.ok(Number.isFinite(v) && v >= 0, `bad value for ${JSON.stringify(layer)}`);
  }
});

test('an audioSource pointing at a layer that no longer exists binds nothing', () => {
  // Deleting the sound-owning layer must not drag an unrelated layer's
  // playback onto the clip window.
  const stale = { kind: 'layer', layerId: 'photo_gone' };
  assert.equal(effectiveVideoStart('photo_2', { videoStart: 80 }, stale, 45), 80);
});

// ── Silent-but-present audio tracks ──────────────────────────────────────────

test('a genuinely silent track is not audible', () => {
  // The measured Pexels case: a full 253 kb/s stereo AAC track at -91 dB.
  assert.equal(hasAudibleSignal(new Float32Array(48000)), false);
});

test('a track with real signal is audible', () => {
  const buf = new Float32Array(48000);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(i / 20) * 0.5;
  assert.equal(hasAudibleSignal(buf), true);
});

test('encoder dither below the threshold still counts as silence', () => {
  const buf = new Float32Array(48000);
  for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 ? 1 : -1) * 1e-6;
  assert.equal(hasAudibleSignal(buf), false);
});

test('a quiet intro followed by real audio is still audible', () => {
  // Stride sampling is only safe because audio spans many samples. A lone
  // one-sample spike WOULD be missed — that is a click, not sound, and
  // treating it as audio would be the wrong call anyway.
  const buf = new Float32Array(200000);
  for (let i = 150000; i < buf.length; i++) buf[i] = Math.sin(i / 15) * 0.4;
  assert.equal(hasAudibleSignal(buf), true);
});

test('an empty or missing buffer is not audible rather than an error', () => {
  for (const v of [new Float32Array(0), [], null, undefined]) {
    assert.equal(hasAudibleSignal(v), false);
  }
});

// ── proxyCacheKey ────────────────────────────────────────────────────────────
// Keyed by the file, not the layer. The bug this replaces: deleting a layer
// and re-adding the same video re-encoded bytes that already existed and
// orphaned the old copy, because the key was a layer id.

test('the same file yields the same key regardless of which layer shows it', () => {
  const f = { name: 'gig.mov', size: 12345, lastModified: 1700000000000 };
  assert.equal(proxyCacheKey(f), proxyCacheKey({ ...f }));
});

test('any differing field yields a different key', () => {
  const base = { name: 'gig.mov', size: 12345, lastModified: 1700000000000 };
  const key = proxyCacheKey(base);
  assert.notEqual(key, proxyCacheKey({ ...base, size: 12346 }));
  assert.notEqual(key, proxyCacheKey({ ...base, lastModified: 1700000000001 }));
  assert.notEqual(key, proxyCacheKey({ ...base, name: 'other.mov' }));
});

test('a blob with no lastModified is not cacheable', () => {
  // A fetched Pexels blob has size but no mtime. Returning a key built from
  // size alone would alias every same-sized video onto one proxy.
  assert.equal(proxyCacheKey({ size: 12345 }), null);
  assert.equal(proxyCacheKey({ name: 'x.mov', size: 0, lastModified: 17e11 }), null);
  assert.equal(proxyCacheKey(null), null);
});

test('awkward filename characters do not reach the key', () => {
  const key = proxyCacheKey({ name: 'my video (final) #2!.mov', size: 10, lastModified: 20 });
  assert.match(key, /^proxy-[\w.-]+-10-20$/);
});

test('originals are cached only up to the size that actually works', () => {
  // 154MB proxies were measured writing fine; an 851MB original never landed.
  assert.equal(shouldCacheOriginal(154 * 1024 * 1024), true);
  assert.equal(shouldCacheOriginal(851 * 1024 * 1024), false);
  assert.equal(shouldCacheOriginal(MAX_CACHED_ORIGINAL_BYTES), true, 'the cap itself is allowed');
  assert.equal(shouldCacheOriginal(MAX_CACHED_ORIGINAL_BYTES + 1), false);
  assert.equal(shouldCacheOriginal(0), false);
  assert.equal(shouldCacheOriginal(undefined), false);
});
