// Video trim arithmetic — window clamping, output sizing, size estimation.
// Pure: no DOM, no WebCodecs, no file access. Written before any of the trim
// UI exists, per the pure-module-first rule, because every bug this code can
// have is an arithmetic bug and none of them need a browser to find.

/** A clip shorter than this is not a clip, it is a mis-drag. */
export const MIN_CLIP_SEC = 1;
/** Mirrors MAX_EXPORT_DURATION_SEC on the server (render.yaml): trimming to
 *  longer than the app can export would produce a file it then refuses. */
export const MAX_CLIP_SEC = 20;

/**
 * Clamp a requested {start, duration} against the real source length.
 *
 * Order matters: duration is clamped to what remains AFTER start is placed,
 * so dragging the window past the end shortens it rather than silently
 * moving the start back under the user's cursor.
 */
export function clampWindow(start, duration, sourceDuration, {
  min = MIN_CLIP_SEC, max = MAX_CLIP_SEC,
} = {}) {
  const src = Math.max(0, Number(sourceDuration) || 0);
  if (src <= 0) return { start: 0, duration: 0 };
  const cap = Math.min(max, src);
  const wantStart = Math.max(0, Math.min(Number(start) || 0, src));
  const room = src - wantStart;
  // A source shorter than `min` still yields the whole source rather than
  // nothing — refusing to trim a 0.5s clip is not the same as failing.
  const lo = Math.min(min, src);
  const wantDur = Math.max(lo, Math.min(Number(duration) || 0, cap));
  if (wantDur <= room) return { start: wantStart, duration: wantDur };
  // Not enough room at this start: keep the duration, pull the start back.
  const dur = Math.min(wantDur, cap);
  return { start: Math.max(0, src - dur), duration: dur };
}

/**
 * Fit `w`x`h` inside a box, preserving aspect, never upscaling.
 *
 * Never upscaling is the point: a 640x360 source trimmed for a 1080 artboard
 * should stay 640x360 rather than being blown up into a bigger file carrying
 * no more detail.
 */
export function fitBox(w, h, maxW = 1080, maxH = 1920) {
  const sw = Math.max(0, Number(w) || 0);
  const sh = Math.max(0, Number(h) || 0);
  if (sw <= 0 || sh <= 0) return { width: 0, height: 0 };
  const scale = Math.min(1, maxW / sw, maxH / sh);
  // Rounded to even numbers: H.264 chroma subsampling (yuv420p) requires it,
  // and an odd dimension is rejected by the encoder rather than corrected.
  const even = n => Math.max(2, Math.round(n / 2) * 2);
  return { width: even(sw * scale), height: even(sh * scale) };
}

/** Frames a window produces at a given rate — what the encode loop runs. */
export function frameCount(durationSec, fps = 24) {
  const d = Math.max(0, Number(durationSec) || 0);
  const f = Math.max(1, Number(fps) || 1);
  return Math.max(0, Math.round(d * f));
}

/**
 * Rough output size for a window at a bitrate. Used for the "this will be
 * about N MB" hint before anyone waits for an encode.
 */
export function estimateBytes(durationSec, videoBps = 8e6, audioBps = 128e3) {
  const d = Math.max(0, Number(durationSec) || 0);
  return Math.round(d * (Math.max(0, videoBps) + Math.max(0, audioBps)) / 8);
}

/** Human-readable bytes, for the same hint. */
export function formatBytes(bytes) {
  const b = Math.max(0, Number(bytes) || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
}

/**
 * Longest source we accept. Above this the proxy transcode stops being
 * something you can hide behind "it finishes while you keep editing" — at
 * the measured ~4.6x realtime, five minutes is already ~65s of background
 * work, and the storage grows with it.
 */
export const MAX_SOURCE_SEC = 300;

export function isSourceTooLong(durationSec) {
  return (Number(durationSec) || 0) > MAX_SOURCE_SEC;
}

/**
 * Upload size limits for a source video.
 *
 * The clip is composited onto the artboard and re-encoded at export to
 * ~1080p / 12 Mbps, so bytes past a high-bitrate 1080p source are wasted —
 * they just make the browser hold, cache and transcode more. A 20 s 1080p
 * clip is ~30-60 MB; a 20 s 4K clip is ~100-200 MB.
 *
 *   warn at 60 MB  — still accepted; playback and the transcode get heavy,
 *                    and it will be worse on a phone.
 *   reject at 120 MB — hold + IndexedDB + transcode of the original is more
 *                      than the editor should carry; a 150 MB upload already
 *                      strained it in practice.
 */
export const VIDEO_WARN_MB = 60;
export const MAX_VIDEO_MB = 120;

/** @returns {'ok'|'warn'|'reject'} */
export function videoSizeVerdict(sizeBytes) {
  const mb = (Number(sizeBytes) || 0) / (1024 * 1024);
  if (mb > MAX_VIDEO_MB) return 'reject';
  if (mb > VIDEO_WARN_MB) return 'warn';
  return 'ok';
}

/**
 * Largest ORIGINAL we will try to hold in IndexedDB as interim insurance.
 *
 * Measured: a 851MB .mov never landed — the record was still absent minutes
 * later, while a 154MB proxy for the same video wrote fine and an explicit
 * test-write at that size succeeded. So above some size the write is not slow
 * insurance, it is no insurance, and it competes with the transcode for disk
 * while pretending otherwise.
 *
 * 400MB is chosen to sit comfortably above the proven-good 154MB and well
 * under the size that failed. The proxy is always cached regardless of this,
 * because it is the copy we actually want to keep.
 */
export const MAX_CACHED_ORIGINAL_BYTES = 400 * 1024 * 1024;

export function shouldCacheOriginal(sizeBytes) {
  const n = Number(sizeBytes) || 0;
  return n > 0 && n <= MAX_CACHED_ORIGINAL_BYTES;
}

/**
 * Cache key for a transcoded proxy, derived from the FILE rather than the
 * layer showing it.
 *
 * Keying by layer id was the original mistake: a layer id is not a property of
 * the video, so deleting a layer and re-adding the same file produced a new
 * key, re-encoded bytes that already existed, and orphaned the old copy — a
 * measured 154MB left behind for a video still on the scene.
 *
 * name + size + lastModified is not a checksum, and deliberately so: hashing
 * the bytes means reading the whole file (hundreds of MB) before we can even
 * decide whether to read the whole file. The triple is what a file picker can
 * tell us for free, and a collision needs identical name, identical byte
 * count and identical mtime — at which point reusing the proxy is right.
 *
 * `lastModified` is absent on a plain Blob (a Pexels fetch, say); those are
 * not cacheable this way and return null rather than a key that would alias
 * every same-sized blob onto one entry.
 */
export function proxyCacheKey(file) {
  if (!file) return null;
  const size = Number(file.size) || 0;
  const mtime = Number(file.lastModified) || 0;
  if (!size || !mtime) return null;
  // The name is sanitised, not trusted: it lands in an IndexedDB key, and
  // arbitrary filename characters make keys awkward to inspect and purge.
  const name = String(file.name || 'video').replace(/[^\w.-]+/g, '_').slice(0, 64);
  return `proxy-${name}-${size}-${mtime}`;
}

/**
 * Where a looping video should be at a given moment of the scene.
 *
 * The renderer asks "what time is it in the scene"; a video layer answers
 * with a time in its OWN source, offset by where its window starts and
 * wrapped so short clips repeat. This is the whole trim mechanism at render
 * time — the file is never cut, the playhead just starts somewhere else.
 */
export function sourceTimeFor(sceneTimeSec, videoStartSec, sourceDuration) {
  const dur = Number(sourceDuration) || 0;
  if (dur <= 0) return 0;
  const start = Math.max(0, Math.min(Number(videoStartSec) || 0, dur));
  const t = Math.max(0, Number(sceneTimeSec) || 0);
  return (start + t) % dur;
}

/**
 * Where a layer's video should start, accounting for who owns the sound.
 *
 * A video that supplies the scene's audio cannot have its own in-point: you
 * cannot scrub the audio to 0:45 and have the picture start at 1:20. Its
 * window and `clipStart` are the same selection by definition.
 *
 * DERIVED, never synced. Keeping `videoStart` and `clipStart` in step by
 * assignment gives two writers and a drift bug; reading through one function
 * makes disagreement unrepresentable. Every other video keeps its own
 * independent offset, which is what makes decorative loops possible.
 *
 * @param {string} layerId
 * @param {{videoStart?: number}} layer
 * @param {{kind: string, layerId?: string}|null} audioSource
 * @param {number} clipStart
 */
export function effectiveVideoStart(layerId, layer, audioSource, clipStart) {
  const ownsAudio = audioSource?.kind === 'layer' && audioSource.layerId === layerId;
  const raw = ownsAudio ? clipStart : layer?.videoStart;
  return Math.max(0, Number(raw) || 0);
}

/** mm:ss(.t) for timeline labels. */
export function formatTime(sec, decimals = 1) {
  const s = Math.max(0, Number(sec) || 0);
  let m = Math.floor(s / 60);
  // Format FIRST, then decide the pad from the result: 9.5s at 0 decimals
  // formats as "10", and padding on the raw value gives "0:010". Rounding
  // can also carry into the next minute (59.96 -> "60"), so that is folded
  // back here rather than printing "0:60".
  let rest = (s - m * 60).toFixed(decimals);
  if (parseFloat(rest) >= 60) { m += 1; rest = (0).toFixed(decimals); }
  return `${m}:${rest.padStart(decimals > 0 ? decimals + 3 : 2, '0')}`;
}

/**
 * Does this audio actually carry sound?
 *
 * Lives here rather than in an audio module because it is arithmetic over a
 * sample array, and this is where the media maths that must be testable
 * without a browser already lives.
 *
 * The reason it exists: a stock clip commonly ships a full AAC track that is
 * digital silence — a measured Pexels video reported a 253 kb/s stereo track
 * at -91 dB, which is the noise floor of 16-bit. "Has an audio track" is
 * therefore useless as a test; offering it as a soundtrack offers nothing.
 *
 * Samples are checked at a stride rather than exhaustively: silence is
 * silence everywhere, and a 5-minute track is 14 million samples.
 *
 * @param {Float32Array|number[]} samples
 * @param {number} threshold - amplitude below which we call it silence.
 *   1e-4 is about -80 dB, comfortably under anything audible but above the
 *   dither and rounding noise a real encoder leaves behind.
 */
export function hasAudibleSignal(samples, threshold = 1e-4, maxChecks = 20000) {
  if (!samples || !samples.length) return false;
  const stride = Math.max(1, Math.floor(samples.length / maxChecks));
  for (let i = 0; i < samples.length; i += stride) {
    if (Math.abs(samples[i]) > threshold) return true;
  }
  return false;
}
