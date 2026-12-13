// Turning an uploaded video into something the editor can actually live with.
//
// A phone/camera file is the problem: the one measured here was 851MB of
// 2160x3840 HEVC. Two consequences, both fatal on their own — IndexedDB is
// ~10.8GB, so a few of those and the browser starts evicting and scenes come
// back with their video missing; and every rendered frame decodes 4K to fill
// a 1080 artboard.
//
// The fix is NOT to cut the file down to the chosen window. That would make
// re-choosing the window later destructive, and the window is exactly the
// thing people change their mind about. Instead the whole video is
// downscaled to 1080p once, and the window stays two numbers applied at
// render time (see videoStart / sourceTimeFor). Re-trimming is then free,
// forever, and identical to how a Pexels video already works.
//
// It runs in the background because it has to: at the measured ~4.6x
// realtime a five-minute source is ~65s of work, and the original plays
// natively the moment it is picked — so editing starts immediately and the
// swap happens underneath. Blocking on it would be the whole cost of the
// feature paid up front, visibly, for no reason.
//
// mediabunny is loaded on demand (~126KB gzipped) so a scene with no video
// never pays for it.

import { fitBox, isSourceTooLong, MAX_SOURCE_SEC, proxyCacheKey } from './video-trim-math.js';
import { sessionPut, sessionGet, sessionDelete, sessionKeys } from './storage-db.js';

/**
 * Store a proxy under its CONTENT key so the same file is never transcoded
 * twice — including after the layer that first held it is deleted.
 */
export async function rememberProxy(file, blob) {
  const key = proxyCacheKey(file);
  if (!key || !blob) return null;
  try { await sessionPut(key, { blob, name: file.name }); return key; } catch (_) { return null; }
}

/**
 * Cache a layer's video, reporting whether it actually landed.
 *
 * The call site was `void sessionPut(...)`, which discards the promise and
 * the rejection with it. A failed write then looked exactly like a successful
 * one until the next reload, when the video was simply gone and nothing had
 * ever said why.
 */
export async function cacheLayerVideo(key, blob, name) {
  try { await sessionPut(key, { blob, name }); return true; } catch (err) {
    console.warn('Could not cache video for this session:', err);
    return false;
  }
}

/** The already-optimised copy of this exact file, if we have one. */
export async function recallProxy(file) {
  const key = proxyCacheKey(file);
  if (!key) return null;
  const rec = await sessionGet(key).catch(() => null);
  return rec?.blob || null;
}

/**
 * Drop cached video for layers that no longer exist.
 *
 * Deleting a layer deletes its `vid-<id>` record, but that write races the
 * transcode's own write-back and loses when the transcode finishes later — a
 * measured 154MB proxy survived its layer this way. Sweeping at boot is the
 * backstop: by then nothing is in flight and the live layer list is known.
 *
 * @param {string[]} liveKeys - every media key the current scene still wants.
 */
export async function purgeOrphanVideoCache(liveKeys) {
  const keep = new Set(liveKeys);
  let keys;
  try { keys = await sessionKeys(); } catch (_) { return 0; }
  // Content-addressed proxies are deliberately NOT swept: outliving their
  // layer is the whole point, since that is what makes re-adding a video free.
  const dead = keys.filter(k => typeof k === 'string' && k.startsWith('vid-') && !keep.has(k));
  for (const k of dead) await sessionDelete(k).catch(() => {});
  return dead.length;
}

/** Only one transcode at a time. Several 4K decodes in parallel do not go
 *  faster — they just make the editor stutter while they fight for the same
 *  hardware decoder. */
let _chain = Promise.resolve();
const _active = new Map(); // layerId -> { cancelled: boolean }

export function isProxyRunning(layerId) {
  return _active.has(layerId);
}

/**
 * Downscale a video file to a 1080p MP4, preserving its full length.
 *
 * @param {File|Blob} file
 * @param {(fraction: number) => void} [onProgress]
 * @param {(conversion: {cancel: () => Promise<void>}) => void} [onStart] - handed
 *   the live conversion so a caller can abort it. Without this the only way to
 *   "cancel" is to ignore the result, which still pays for the whole decode.
 * @returns {Promise<{blob: Blob, width: number, height: number}>}
 */
export async function transcodeToProxy(file, onProgress, onStart) {
  const {
    Input, BlobSource, ALL_FORMATS, Output, Mp4OutputFormat, BufferTarget,
    Conversion, QUALITY_MEDIUM,
  } = await import('mediabunny');

  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('no video track');

  const { width, height } = fitBox(track.displayWidth, track.displayHeight);
  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  });

  const conversion = await Conversion.init({
    input,
    output,
    // QUALITY_MEDIUM, not the library default: the default measured 24.4 Mbps
    // on a 4K source, roughly double the 12M maxrate the app's own FFmpeg
    // export tops out at. Anything above that ceiling is re-encoded away at
    // export and only costs storage.
    video: { width, height, fit: 'contain', quality: QUALITY_MEDIUM },
  });
  if (onProgress) conversion.onProgress = p => onProgress(p);
  onStart?.(conversion);
  await conversion.execute();

  return { blob: new Blob([output.target.buffer], { type: 'video/mp4' }), width, height };
}

/**
 * Queue a proxy transcode for a layer.
 *
 * Resolves to null when the source is short enough not to need one, when it
 * is too long to accept, or when the layer's media changed while it waited —
 * all three are ordinary outcomes, not failures.
 *
 * @param {object} opts
 * @param {string} opts.layerId
 * @param {File|Blob} opts.file
 * @param {number} opts.durationSec
 * @param {(state: {phase: string, progress?: number, message?: string}) => void} opts.onState
 * @param {() => boolean} opts.stillWanted - false if the layer moved on.
 */
export function queueProxy({ layerId, file, durationSec, onState, stillWanted }) {
  if (isSourceTooLong(durationSec)) {
    onState?.({
      phase: 'rejected',
      message: `Video is ${Math.round(durationSec / 60)} min — the limit is ${MAX_SOURCE_SEC / 60} minutes.`,
    });
    return Promise.resolve(null);
  }

  // Replacing a layer's media while its last transcode is still running: the
  // old one can only produce a proxy for media nobody is showing, and holding
  // the decoder makes the new one wait for work already known to be waste.
  cancelProxy(layerId);

  const token = { cancelled: false, conversion: null };
  _active.set(layerId, token);
  onState?.({ phase: 'queued' });

  const run = _chain.then(async () => {
    if (token.cancelled || !stillWanted?.()) { onState?.({ phase: 'idle' }); return null; }
    onState?.({ phase: 'working', progress: 0 });
    try {
      const result = await transcodeToProxy(file, p => {
        if (!token.cancelled) onState?.({ phase: 'working', progress: p });
      }, conversion => {
        token.conversion = conversion;
        // Cancelled between queueing and starting: the abort request arrived
        // before there was anything to abort, so honour it now.
        if (token.cancelled) void conversion.cancel().catch(() => {});
      });
      // The layer may have been given different media, or deleted, while this
      // ran. Handing back a proxy for media nobody is showing any more would
      // silently replace what the user just chose.
      if (token.cancelled || !stillWanted?.()) { onState?.({ phase: 'idle' }); return null; }
      onState?.({ phase: 'done' });
      return result;
    } catch (err) {
      // Cancelling throws, but a deliberate abort is not a failure and must
      // not toast the user about media they just deleted.
      if (token.cancelled) { onState?.({ phase: 'idle' }); return null; }
      // A failed proxy is not a failed upload: the original is already
      // playing, so the layer keeps working, just heavier.
      onState?.({ phase: 'failed', message: err?.message || 'could not optimise' });
      return null;
    } finally {
      _active.delete(layerId);
    }
  });

  // The chain must survive a rejection, or one failure stops every later
  // transcode from ever starting.
  _chain = run.catch(() => {});
  return run;
}

/**
 * Abort a layer's transcode.
 *
 * Marking the token is not enough on its own: ignoring the result still pays
 * for the entire decode, which is how deleting a video left a 4K transcode
 * running — and reporting progress — against a layer that no longer existed.
 * So the conversion itself is cancelled when one has started.
 */
export function cancelProxy(layerId) {
  const token = _active.get(layerId);
  if (!token) return;
  token.cancelled = true;
  // Swallowed: the caller has already moved on, and a cancel that loses a
  // race with completion is the outcome we wanted anyway.
  if (token.conversion) void token.conversion.cancel().catch(() => {});
  _active.delete(layerId);
}
