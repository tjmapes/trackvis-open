// Export pipeline: WebCodecs (in-browser) and server-based MP4 convert.
// Accesses canvas/audio state via window.__tvApp at export time.

import { sourceTimeFor, effectiveVideoStart } from './video-trim-math.js';
import { fireConfetti } from './confetti.js';
import { isSilentChannel } from './audio-silence-check.js';
import { sendExportTelemetry } from './export-telemetry.js';

const app = () => window.__tvApp;

// ── Constants (mirrored from main.js; must stay in sync) ──────────────────
const CONVERT_URL = '/convert';
const MIN_CLIP_SEC = 5;
const EXPORT_CAPTURE_WIDTH = 1080;
const EXPORT_FPS = 30;
const EXPORT_AUDIO_BITRATE = 128000;
const EXPORT_VIDEO_BITRATE_MAX = 8000000;
const EXPORT_VIDEO_BITRATE_MIN = 1500000;
const EXPORT_UPLOAD_SAFETY = 0.70;
const EXPORT_MAX_RECORD_ATTEMPTS_TRIAL = 3;
const MIN_RECORDING_SIZE_RATIO = 0.5;
const MAX_UPLOAD_MB_DEFAULT = 100;

// ── Module-level state (only used within this module) ────────────────────
let _beforeUnloadExportHandler = null;
let exportWakeLock = null;
// VideoDecoder-backed video elements are tracked here so seekExportVideosToTime
// can skip them (they're driven by the decoder, not <video> seeking).
const exportDecoderVideos = new Set();

const RECORDING_EMPTY_MSG = 'Recording failed — click Preview to check your clip plays, then try Download again.';

// ── Quality / bitrate helpers ─────────────────────────────────────────────
function isFullQualityExporter() {
  return true;
}

function exportVideoBitrate(durationSec, ratio) {
  if (ratio === undefined) ratio = app().currentRatio;
  if (isFullQualityExporter()) {
    return EXPORT_VIDEO_BITRATE_MAX;
  }

  const maxMb = app().serverMaxUploadMb || MAX_UPLOAD_MB_DEFAULT;
  const duration = Math.max(1, durationSec || MIN_CLIP_SEC);
  const targetBytes = maxMb * EXPORT_UPLOAD_SAFETY * 1024 * 1024;
  const ratioFactor = ratio === 'story' ? 0.55 : 0.80;
  const totalBitrate = (targetBytes * 8 / duration) * ratioFactor;
  const videoBitrate = Math.floor(totalBitrate - EXPORT_AUDIO_BITRATE);
  return Math.max(
    EXPORT_VIDEO_BITRATE_MIN,
    Math.min(EXPORT_VIDEO_BITRATE_MAX, videoBitrate),
  );
}

function maxExportUploadBytes() {
  return (app().serverMaxUploadMb || MAX_UPLOAD_MB_DEFAULT) * 1024 * 1024;
}

function minRecordingBytes(durationSec) {
  const duration = Math.max(1, durationSec || MIN_CLIP_SEC);
  // Only catch genuinely empty captures (≈ audio-only or less). A real export
  // always carries video keyframes well above this floor.
  const audioBytesPerSec = EXPORT_AUDIO_BITRATE / 8;
  return Math.max(20000, Math.floor(audioBytesPerSec * duration * MIN_RECORDING_SIZE_RATIO));
}

function isRecordingTooSmall(bytes, durationSec) {
  if (!Number.isFinite(bytes) || bytes <= 0) return true;
  return bytes < minRecordingBytes(durationSec);
}

// ── MediaRecorder export clip (with size-retry) ───────────────────────────
async function recordExportClip({
  startOffset,
  durationSec,
  ratio,
  signal,
  onProgress,
  onRetry,
  bitrateFloor,
}) {
  const fullQuality = isFullQualityExporter();
  const maxBytes = maxExportUploadBytes();
  let bitrate = bitrateFloor ?? exportVideoBitrate(durationSec, ratio || app().currentRatio);
  const maxAttempts = fullQuality ? 1 : EXPORT_MAX_RECORD_ATTEMPTS_TRIAL;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const blob = await recordClip({
      startOffset,
      durationSec,
      ratio,
      signal,
      videoBitrate: bitrate,
      onProgress,
    });
    if (isRecordingTooSmall(blob.size, durationSec)) {
      throw new Error(RECORDING_EMPTY_MSG);
    }
    if (blob.size <= maxBytes) return blob;
    if (fullQuality || attempt >= maxAttempts) {
      throw new Error('Export failed — try again in a moment.');
    }
    bitrate = Math.max(EXPORT_VIDEO_BITRATE_MIN, Math.floor(bitrate * 0.5));
    if (onRetry) onRetry(attempt + 1, bitrate);
  }

  throw new Error('Export failed — try again in a moment.');
}

function isExportSizeFailure(err) {
  const msg = String(err?.message || '');
  return /too large|try again in a moment/i.test(msg);
}

// ── Abort signal helpers ──────────────────────────────────────────────────
function linkAbortSignal(parent, child) {
  if (!parent) return () => {};
  if (parent.aborted) {
    child.abort();
    return () => {};
  }
  const onAbort = () => child.abort();
  parent.addEventListener('abort', onAbort);
  return () => parent.removeEventListener('abort', onAbort);
}

// ── Server-based convert ──────────────────────────────────────────────────
async function getConvertAuthHeaders() {
  return app().getConvertRequestHeaders(null);
}

async function uploadAndConvert(recordingBlob, { duration, signal, onStatus } = {}) {
  if (isRecordingTooSmall(recordingBlob?.size, duration)) {
    throw new Error(RECORDING_EMPTY_MSG);
  }

  await app().wakeServer();

  const maxUploadBytes = maxExportUploadBytes();
  if (recordingBlob.size > maxUploadBytes) {
    throw new Error('Export failed — try again in a moment.');
  }

  const formData = new FormData();
  const uploadName = `recording.${recorderExtensionForMime(recordingBlob.type)}`;
  formData.append('video', recordingBlob, uploadName);
  formData.append('duration', String(duration));
  formData.append('fps', String(EXPORT_FPS));   // a cached client must encode at the rate it captured

  const headers = await getConvertAuthHeaders();
  const uploadAbort = new AbortController();
  const uploadTimeout = setTimeout(() => uploadAbort.abort(), 300000);
  const unlinkUploadAbort = linkAbortSignal(signal, uploadAbort);

  let res;
  try {
    res = await fetch(CONVERT_URL, {
      method: 'POST',
      body: formData,
      headers,
      signal: uploadAbort.signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') {
      if (signal?.aborted) throw new Error('Export cancelled.');
      throw new Error('Upload timed out — check your connection and retry.');
    }
    throw err;
  } finally {
    clearTimeout(uploadTimeout);
    unlinkUploadAbort();
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (res.status === 413) {
      throw new Error('Export failed — try again in a moment.');
    }
    const statusHint = res.status === 502 || res.status === 504
      ? 'Server is temporarily unavailable — wait a moment and try again'
      : `HTTP ${res.status}`;
    const msg = [err.error, err.detail].filter(Boolean).join(' — ')
      || statusHint;
    const thrown = new Error(msg);
    thrown.statusCode = res.status;
    throw thrown;
  }

  if (res.status !== 202) {
    return res.blob();
  }

  const { jobId, pollToken } = await res.json();
  const pollDeadline = Date.now() + 900000 + Math.ceil((duration || 30) * 20000);

  while (Date.now() < pollDeadline) {
    if (signal?.aborted) throw new Error('Export cancelled.');
    await new Promise((resolve) => setTimeout(resolve, 2000));

    const pollHeaders = await app().getConvertRequestHeaders(pollToken);
    const statusRes = await fetch(`${CONVERT_URL}/status/${jobId}`, {
      headers: pollHeaders,
      cache: 'no-store',
      signal,
    });
    if (!statusRes.ok) {
      const err = await statusRes.json().catch(() => ({}));
      if (statusRes.status === 404 && err.serverToken && err.serverToken !== window._serverToken) {
        throw new Error('Server restarted during export — please try again.');
      }
      throw new Error(err.error || `Status check failed (${statusRes.status})`);
    }

    const status = await statusRes.json();
    if (onStatus) onStatus(status);

    if (status.status === 'done') {
      const dlHeaders = await app().getConvertRequestHeaders(pollToken);
      const dlRes = await fetch(`${CONVERT_URL}/download/${jobId}`, { headers: dlHeaders, signal });
      if (!dlRes.ok) {
        const err = await dlRes.json().catch(() => ({}));
        throw new Error(err.error || `Download failed (${dlRes.status})`);
      }
      return dlRes.blob();
    }
    if (status.status === 'failed') {
      throw new Error(status.error || 'Video conversion failed');
    }
  }

  throw new Error('Conversion timed out on server — retry in a minute.');
}

// ── Before-unload guard ───────────────────────────────────────────────────
function _setExportBeforeUnloadGuard(active) {
  if (active && !_beforeUnloadExportHandler) {
    _beforeUnloadExportHandler = (e) => {
      e.preventDefault();
      return (e.returnValue = 'Export in progress — leaving will cancel it.');
    };
    window.addEventListener('beforeunload', _beforeUnloadExportHandler);
  } else if (!active && _beforeUnloadExportHandler) {
    window.removeEventListener('beforeunload', _beforeUnloadExportHandler);
    _beforeUnloadExportHandler = null;
  }
}

// Export outcome hook. Every path ends in exactly one of these events, so a
// fork that wires up analytics can define window.tvCapture(name, props):
//   export_blocked   { reason }            — expected, actionable wall
//   export_failed    { reason, message }   — something actually broke
//   export_cancelled {}                    — user aborted
//   export_succeeded { path, durationSec } — client-confirmed success
function reportExport(name, props = {}) {
  try { window.tvCapture?.(name, props); } catch (_) { /* analytics must never break an export */ }
}

// Thin adapter over export-telemetry.js — gathers the live-app context the
// beacon wants (current ratio, clip length, per-layer <video> readyState).
function beaconExportTelemetry(fields = {}) {
  sendExportTelemetry(fields, {
    ratio: app().currentRatio || null,
    durationSec: app().clipDuration || 0,
    videoLayerReadyStates: getActiveExportVideoEls().map((v) => v.readyState),
  });
}

// ── Filename helper ───────────────────────────────────────────────────────
function trackSlug() {
  const customName = document.getElementById('exportFilename')?.value.trim();
  const base = customName || app().trackName || 'trackvis';
  return base.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'trackvis';
}

// ── Main download orchestrator ────────────────────────────────────────────
async function recordAndDownload() {
  // Was its own inline background-image/video-only check, duplicating (and
  // drifting from) anyPhotoMedia() — the Download button lit up once
  // anyPhotoMedia() was widened to count text/shapes/logo, but clicking it
  // still silently no-opped here for a text-only or shape-only scene, since
  // this check never learned about anything but a background. Reported
  // live: "clicking download doesn't do thing" right after the button
  // itself started allowing the click.
  if (!app().audioBuf || !app().anyPhotoMedia()) {
    app().hint.textContent = 'Add a track and something to the scene before exporting.';
    reportExport('export_blocked', { reason: 'no_media' });
    return;
  }

  if (!canRecordExport()) {
    app().hint.textContent = 'Video export isn’t supported in this browser — use the latest Chrome, Edge, Firefox, or Safari.';
    reportExport('export_blocked', { reason: 'browser_unsupported' });
    return;
  }


  const slug = trackSlug();
  app().genBtn.disabled = true;
  app().playBtn.disabled = true;
  app().hint.classList.add('converting');
  app().hint.classList.remove('hint--error', 'hint--success');
  _setExportBeforeUnloadGuard(true);
  const progressBar = document.getElementById('progressBar');
  const progressFill = document.getElementById('progressFill');
  progressBar.classList.add('active');
  const exportAbort = new AbortController();
  app().exportAbortController = exportAbort;
  // Carried from a WebCodecs failure into the server-path telemetry beacon so
  // one export produces one row that says WHY it took the slow path.
  let webCodecsFallbackReason = null;
  let webCodecsFellBackViaMuxer = false;
  const tele = (o) => beaconExportTelemetry({ muxerFallback: webCodecsFellBackViaMuxer, fallbackReason: webCodecsFallbackReason || undefined, ...o });
  const mobileExportGuidance = isiOSLikeDevice()
    ? 'Step 1 of 3 · Recording your clip — keep your phone awake'
    : 'Step 1 of 3 · Recording your clip';
  app().setGeneratingUI(
    true,
    `Recording · ${app().formatTime(app().clipDuration)}`,
    mobileExportGuidance,
  );
  app().hint.textContent = isiOSLikeDevice()
    ? 'Recording… keep your phone awake until the upload starts.'
    : 'Recording your clip…';

  try {
    // WebCodecs path (opt-in + supported): encode & mux locally, no server round
    // trip. Falls back to MediaRecorder on any unexpected failure so a WebCodecs
    // bug can never block an export.
    if (await canUseWebCodecsExport(null)) {
      try {
        console.info('%c[export] WebCodecs path — client-side encode + mux, no server round-trip', 'color:#22c55e;font-weight:bold');
        progressFill.style.width = '12%';
        // Setup phase (audio pre-analysis + video decoder build) runs before the
        // first onProgress fires — show "Preparing…" so the static clip length
        // over a blank canvas doesn't read as stuck.
        app().setGeneratingUI(true, 'Preparing…', 'Setting up your local render');
        app().hint.textContent = 'Preparing your clip…';
        const mp4 = await recordClipWebCodecs({
          startOffset: app().clipStart,
          durationSec: app().clipDuration,
          ratio: null,
          signal: exportAbort.signal,
          onProgress: (label) => {
            const done = Math.max(0, app().clipDuration - parseFloat(label));
            progressFill.style.width = `${12 + Math.min(1, done / app().clipDuration) * 80}%`;
            app().setGeneratingUI(true, `Rendering · ${label} left`, 'Rendering your clip locally');
            app().hint.textContent = `Rendering… ${label} left`;
          },
        });
        app().resetExportPlayback();
        const ratioSuffix = Object.keys(app().ratioLayouts).filter(r => app().ratioMap[r]).length > 1 ? `-${app().currentRatio}` : '';
        const mp4Name = `${slug}${ratioSuffix}.mp4`;
        const mode = await downloadBlob(mp4, mp4Name);
        progressFill.style.width = '100%';
        app().hint.textContent = formatDownloadHint(mp4Name, mode);
        app().hint.classList.add('hint--success');
        reportExport('export_succeeded', { path: 'webcodecs', durationSec: Math.round(app().clipDuration) });
        tele({ path: 'webcodecs', outcome: 'success', blobBytes: mp4.size });
        return; // finally handles UI cleanup
      } catch (wcErr) {
        if (exportAbort.signal.aborted) throw wcErr;
        console.warn('WebCodecs export failed — falling back to MediaRecorder:', wcErr);
        webCodecsFallbackReason = String(wcErr?.message || wcErr).slice(0, 300);
        webCodecsFellBackViaMuxer = /monotonically increasing|muxer|dts/i.test(webCodecsFallbackReason);
        // fall through to the server path below
      }
    }

    console.info('%c[export] server path — MediaRecorder → /convert', 'color:#f59e0b;font-weight:bold');
    await app().wakeServer();
    progressFill.style.width = '12%';

    const recordOptions = {
      startOffset: app().clipStart,
      durationSec: app().clipDuration,
      ratio: null,
      signal: exportAbort.signal,
      onProgress: (label) => {
        const recorded = Math.max(0, app().clipDuration - parseFloat(label));
        const pct = 12 + (recorded / app().clipDuration) * 22;
        progressFill.style.width = `${Math.min(34, pct)}%`;
        app().setGeneratingUI(
          true,
          `Recording · ${label} left`,
          mobileExportGuidance,
        );
        app().hint.textContent = `Recording… ${label} left`;
      },
      onRetry: (attempt) => {
        progressFill.style.width = '12%';
        app().setGeneratingUI(
          true,
          `Recording · ${app().formatTime(app().clipDuration)}`,
          `Step 1 of 3 · Adjusting quality (attempt ${attempt})`,
        );
        app().hint.textContent = 'Adjusting export quality…';
      },
    };

    let recording = await recordExportClip(recordOptions);
    app().resetExportPlayback();

    const convertStarted = Date.now();
    const encodeEstimateSec = app().estimateMp4EncodeSec(app().clipDuration);
    let convertPhase = 'upload';

    const updateConvertUI = (status) => {
      const elapsed = (Date.now() - convertStarted) / 1000;
      const elapsedLabel = app().formatElapsed(elapsed);
      app().hint.textContent = document.getElementById('genSubstatus').textContent;

      if (status?.status === 'queued') {
        convertPhase = 'encode';
        progressFill.style.width = '55%';
        app().setGeneratingUI(
          true,
          `Encoding · ${elapsedLabel}`,
          'Step 3 of 3 · Queued on server — still working, MP4 downloads automatically',
        );
        return;
      }

      if (status?.status === 'processing') {
        convertPhase = 'encode';
        const encodeProgress = Math.min(1, elapsed / encodeEstimateSec);
        progressFill.style.width = `${55 + encodeProgress * 38}%`;
        app().setGeneratingUI(
          true,
          `Encoding · ${elapsedLabel}`,
          'Step 3 of 3 · Still working — MP4 downloads automatically when ready',
        );
        return;
      }

      if (convertPhase === 'upload') {
        progressFill.style.width = `${Math.min(50, 36 + elapsed * 0.35)}%`;
        app().setGeneratingUI(
          true,
          `Uploading · ${elapsedLabel}`,
          'Step 2 of 3 · Sending recording to server — keep this tab open',
        );
      }
    };

    updateConvertUI(null);
    const convertTicker = setInterval(() => updateConvertUI(null), 1000);

    try {
      let mainMp4;
      try {
        mainMp4 = await uploadAndConvert(recording, {
          duration: app().clipDuration,
          signal: exportAbort.signal,
          onStatus: updateConvertUI,
        });
      } catch (convertErr) {
        if (exportAbort.signal.aborted) throw convertErr;
        if (!isFullQualityExporter() && isExportSizeFailure(convertErr)) {
          progressFill.style.width = '12%';
          app().hint.textContent = 'Adjusting export quality…';
          recording = await recordExportClip({
            ...recordOptions,
            bitrateFloor: EXPORT_VIDEO_BITRATE_MIN,
          });
          app().resetExportPlayback();
          mainMp4 = await uploadAndConvert(recording, {
            duration: app().clipDuration,
            signal: exportAbort.signal,
            onStatus: updateConvertUI,
          });
        } else {
          throw convertErr;
        }
      }
      const ratioSuffix = Object.keys(app().ratioLayouts).filter(r => app().ratioMap[r]).length > 1 ? `-${app().currentRatio}` : '';
      const mp4Name = `${slug}${ratioSuffix}.mp4`;
      const mp4SaveMode = await downloadBlob(mainMp4, mp4Name);
      progressFill.style.width = '100%';
      app().hint.textContent = formatDownloadHint(mp4Name, mp4SaveMode);
      app().hint.classList.add('hint--success');
      reportExport('export_succeeded', { path: 'server', durationSec: Math.round(app().clipDuration) });
      tele({ path: 'server', outcome: 'success', blobBytes: mainMp4?.size });
    } catch (convertErr) {
      if (exportAbort.signal.aborted) throw convertErr;
      console.error('MP4 conversion failed:', convertErr);
      progressFill.style.width = '0%';
      app().hint.textContent = `Export failed: ${convertErr.message} — try again.`;
      reportExport('export_failed', { reason: 'convert', message: String(convertErr.message || convertErr).slice(0, 200) });
      tele({ path: 'server', outcome: 'failed', error: String(convertErr.message || convertErr).slice(0, 300) });
      window.tvCaptureError?.(convertErr, { where: 'export', phase: 'convert' });
    } finally {
      clearInterval(convertTicker);
    }
  } catch (err) {
    if (exportAbort.signal.aborted) {
      app().hint.textContent = 'Export cancelled.';
      reportExport('export_cancelled', {});
      return;
    }
    console.error(err);
    app().hint.textContent = err.message || 'Export failed — try Preview, then export again.';
    app().hint.classList.add('hint--error');
    reportExport('export_failed', { reason: 'record_or_encode', message: String(err.message || err).slice(0, 200) });
    tele({ path: webCodecsFallbackReason ? 'server' : 'webcodecs', outcome: 'failed', error: String(err.message || err).slice(0, 300) });
    window.tvCaptureError?.(err, { where: 'export', phase: 'record_or_encode' });
  } finally {
    app().exportAbortController = null;
    _setExportBeforeUnloadGuard(false);
    app().resetExportPlayback();
    app().setGeneratingUI(false);
    app().hint.classList.remove('converting', 'hint--error');
    progressBar.classList.remove('active');
    progressFill.style.width = '0%';
    app().updateGenerateState();
    app().playBtn.disabled = !(app().anyPhotoMedia() && app().audioBuf);
    app().syncPreviewButtons();
  }
}

// ── Capture canvas ────────────────────────────────────────────────────────
function getExportCaptureSize(ratio) {
  if (ratio === undefined) ratio = app().currentRatio;
  const spec = app().ratioMap[ratio] || app().ratioMap.square;
  const w = EXPORT_CAPTURE_WIDTH;
  const h = Math.round(w * (spec.h / spec.w));
  return { w, h };
}

function ensureExportCaptureCanvas(ratio) {
  if (ratio === undefined) ratio = app().currentRatio;
  const { w, h } = getExportCaptureSize(ratio);
  if (!app().exportCaptureCanvas) {
    app().exportCaptureCanvas = document.createElement('canvas');
    app().exportCaptureCtx = app().exportCaptureCanvas.getContext('2d');
  }
  app().exportCaptureCanvas.width = w;
  app().exportCaptureCanvas.height = h;
  app().exportCaptureCtx.imageSmoothingEnabled = true;
  app().exportCaptureCtx.imageSmoothingQuality = 'high';
  return app().exportCaptureCanvas;
}

// ── MediaRecorder helpers ─────────────────────────────────────────────────
function pickRecorderMime() {
  if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
  const candidates = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=av01,opus',
    'video/webm',
    // Safari and other browsers without WebM fall back to MP4/H.264.
    'video/mp4;codecs=h264,aac',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
  ];
  return candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

function recorderExtensionForMime(mime) {
  return /mp4/i.test(mime || '') ? 'mp4' : 'webm';
}

function canRecordExport() {
  return (
    typeof MediaRecorder !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
    && pickRecorderMime() !== ''
  );
}

function isiOSLikeDevice() {
  const ua = navigator.userAgent || '';
  const iOS = /iPad|iPhone|iPod/.test(ua);
  const touchMac = ua.includes('Mac') && navigator.maxTouchPoints > 1;
  return iOS || touchMac;
}

function formatDownloadHint(filename, mode) {
  if (mode === 'share') return `Your MP4 is ready — tap Share → Save Video to save ${filename}.`;
  if (mode === 'new-tab') return `Your MP4 is ready — in the new tab, tap Share and choose Save Video.`;
  return `Your MP4 is ready — check your Downloads folder for ${filename}.`;
}

// ── Download ──────────────────────────────────────────────────────────────
async function downloadBlob(blob, filename) {
  const isIOS = isiOSLikeDevice();
  const objectUrl = URL.createObjectURL(blob);
  const fallbackType = filename.endsWith('.mp4') ? 'video/mp4' : 'video/webm';
  const fileType = blob.type || fallbackType;

  if (isIOS && navigator.share && typeof File !== 'undefined') {
    const file = new File([blob], filename, { type: fileType });
    const canShareFile = typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
    if (canShareFile) {
      try {
        await navigator.share({ files: [file], title: filename });
        URL.revokeObjectURL(objectUrl);
        return 'share';
      } catch (err) {
        if (err?.name !== 'AbortError') console.warn('Share save failed, using fallback:', err);
      }
    }
  }

  if (isIOS) {
    const popup = window.open(objectUrl, '_blank', 'noopener');
    if (popup) {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      return 'new-tab';
    }
  }

  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 0);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  return 'download';
}

// ── Canvas capture stream ─────────────────────────────────────────────────
function createExportCaptureStream() {
  // captureStream(0) delivers a frame ONLY when requestFrame() is called explicitly
  // (once per drawFrame() during export), so the WebM frame COUNT equals the number of
  // rendered frames, decoupled from wall-clock time. Paired with the server's `-r` input
  // flag (which discards WebM timestamps and renumbers by frame count), output duration
  // = frameCount / EXPORT_FPS regardless of how slowly the render loop runs.
  //
  // Do NOT switch back to captureStream(EXPORT_FPS): the browser samples that on its own
  // wall-clock timer, so under load it captures each rendered frame more than once →
  // inflated frame count → slow-motion output. The server's `-r` is what makes
  // captureStream(0)'s per-frame timestamps irrelevant.
  return app().exportCaptureCanvas.captureStream(0);
}

// ── Wake lock ─────────────────────────────────────────────────────────────
async function acquireExportWakeLock() {
  if (!navigator.wakeLock) return;
  try {
    exportWakeLock = await navigator.wakeLock.request('screen');
  } catch (_) {}
}

async function releaseExportWakeLock() {
  if (!exportWakeLock) return;
  try {
    await exportWakeLock.release();
  } catch (_) {}
  exportWakeLock = null;
}

// ── Frame loop ────────────────────────────────────────────────────────────
function stopExportFrameLoop() {
  if (app().exportFrameTimer) {
    clearTimeout(app().exportFrameTimer);
    app().exportFrameTimer = null;
  }
  app().exportSuppressRaf = false;
  app().exportFrameIndex = 0;
  app().exportFrameTimeSec = 0;
}

function getExportAudioElapsedSec() {
  if (app().audioCtx && app().isGenerating) return Math.max(0, app().audioCtx.currentTime - app().exportAudioEpoch);
  return app().exportFrameTimeSec;
}

// ── Deterministic export: precomputed audio analysis ─────────────────────
// Render the export audio offline and snapshot a REAL AnalyserNode at each
// frame time using OfflineAudioContext.suspend(). This reproduces the live
// analyser's output exactly (same Blackman-windowed FFT, smoothing, dB mapping)
// but keyed to the virtual frame clock instead of wall-clock — so the waveform
// and audio-reactive visuals are identical every export, on any machine.
// Returns { freqFrames, timeFrames } (Uint8Array[] per frame) or null if
// unavailable (no audio, or OfflineAudioContext.suspend unsupported).
async function precomputeExportAudioAnalysis(loopStart, durationSec) {
  if (!app().audioBuf || typeof OfflineAudioContext === 'undefined') return null;
  const totalFrames = Math.round(durationSec * EXPORT_FPS);
  if (totalFrames <= 0) return null;

  const sampleRate = app().audioCtx?.sampleRate || 48000;
  const length = Math.max(1, Math.ceil(durationSec * sampleRate));
  const channels = Math.min(2, app().audioBuf.numberOfChannels || 1);

  let offline;
  try {
    offline = new OfflineAudioContext(channels, length, sampleRate);
    if (typeof offline.suspend !== 'function') return null;
  } catch (_) {
    return null;
  }

  // Mirror startExportAudio's source + loop configuration exactly so the
  // analysis matches the audio that will actually be recorded.
  const loopEnd = Math.min(app().audioBuf.duration, loopStart + durationSec);
  const segment = loopEnd - loopStart;
  const src = offline.createBufferSource();
  src.buffer = app().audioBuf;
  if (segment > 0.2) {
    src.loop = true;
    src.loopStart = loopStart;
    src.loopEnd = Math.max(loopStart + 0.2, loopEnd - 0.002);
  }

  const an = offline.createAnalyser();
  an.fftSize = 2048;
  an.smoothingTimeConstant = 0.75;
  an.minDecibels = -85;
  an.maxDecibels = -10;
  src.connect(an);
  an.connect(offline.destination);
  src.start(0, loopStart);

  // Default every frame to silence, then overwrite as suspends fire. This keeps
  // the tables valid even if a suspend can't be scheduled (e.g. frame 0).
  const freqLen = app().freqData.length;
  const timeLen = app().timeData.length;
  const freqFrames = new Array(totalFrames);
  const timeFrames = new Array(totalFrames);
  for (let i = 0; i < totalFrames; i++) {
    freqFrames[i] = new Uint8Array(freqLen);
    timeFrames[i] = new Uint8Array(timeLen);
    timeFrames[i].fill(128); // 128 = silence for time-domain data
  }

  for (let i = 0; i < totalFrames; i++) {
    const t = i / EXPORT_FPS;
    try {
      offline.suspend(t).then(() => {
        an.getByteFrequencyData(freqFrames[i]);
        an.getByteTimeDomainData(timeFrames[i]);
        offline.resume();
      }).catch(() => {});
    } catch (_) {
      // suspend(0) or a non-quantum-aligned time can throw; that frame keeps
      // its silence default. Not worth failing the whole export over.
    }
  }

  try {
    await offline.startRendering();
  } catch (_) {
    return null;
  }
  return { freqFrames, timeFrames };
}

// ── Deterministic export: per-frame video seeking ─────────────────────────
// Collect every active background/overlay video element so we can drive them
// off the virtual frame clock during export instead of letting them free-run.
// Each entry pairs an element with its layer's own in-point. Read from the
// layer every time rather than mirrored onto the element: a mirrored copy is
// exactly the pattern that let the primary photo's globals disagree with its
// layer, and this needs one source of truth.
function getActiveExportVideoEntries() {
  const out = [];
  for (const id of app().photoLayerIds) {
    const pl = app().photoLayers[id];
    // effectiveVideoStart, not pl.videoStart: a layer supplying the scene's
    // audio plays from clipStart, because its picture cannot begin somewhere
    // its own sound does not.
    if (pl?._videoEl instanceof HTMLVideoElement) {
      out.push({ el: pl._videoEl, start: effectiveVideoStart(id, pl, app().audioOrigin, app().clipStart) });
    }
  }
  for (const id of app().imageLayerIds) {
    const il = app().imageLayers[id];
    if (il?.imgEl instanceof HTMLVideoElement) {
      out.push({ el: il.imgEl, start: effectiveVideoStart(id, il, app().audioOrigin, app().clipStart) });
    }
  }
  return out;
}

function getActiveExportVideoEls() {
  return getActiveExportVideoEntries().map(e => e.el);
}

function pauseExportVideos() {
  getActiveExportVideoEls().forEach(v => { try { v.pause(); } catch (_) {} });
}

/**
 * Wait for every active export video to have metadata (a finite duration)
 * AND a decoded frame ready (readyState >= HAVE_CURRENT_DATA) before frame
 * capture ever starts.
 *
 * seekVideoElToTime silently no-ops when `video.duration` isn't finite yet —
 * correct for a mid-export stall (nothing to seek to), wrong for the very
 * first frames of a video that was JUST attached (e.g. reconnected from an
 * IndexedDB cache on this same boot, per restoreSessionUploads). Confirmed
 * directly, not assumed: a fresh <video src=blob> has readyState 0 and
 * duration null for a real, non-trivial stretch of wall-clock time — every
 * per-frame seek in that window resolved instantly as a no-op, so the
 * layer captured blank frames rather than waiting or erroring. A real
 * customer's export showed exactly this: the video appeared correctly in
 * preview (which isn't racing an export's very first tick) but was missing
 * for the export's first several seconds. This is the fix — wait once,
 * before capture starts, rather than letting every early frame discover
 * the same unready video on its own.
 *
 * Duration alone (HAVE_METADATA, readyState 1) isn't enough on its own,
 * confirmed by a second real report: a cross-origin Pexels video sat at
 * readyState 1 through an entire Firefox export — duration was known
 * immediately, but no frame had actually decoded, and drawPhoto()'s own
 * readyState >= 2 gate (main.js) then skipped every single frame, silently,
 * with the layer's per-frame seeks still succeeding (no timeout) throughout.
 * Waiting on 'loadeddata' (fires at HAVE_CURRENT_DATA) alongside
 * 'loadedmetadata' closes that gap.
 */
async function waitForExportVideosReady(timeoutMs = 15000) {
  const els = getActiveExportVideoEls();
  const deadline = performance.now() + timeoutMs;
  const ready = await Promise.all(els.map(v => new Promise(resolve => {
    const isReady = () => isFinite(v.duration) && v.duration > 0 && v.readyState >= 2;
    if (isReady()) { resolve(true); return; }
    const remaining = Math.max(0, deadline - performance.now());
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      v.removeEventListener('loadedmetadata', check);
      v.removeEventListener('loadeddata', check);
      clearTimeout(to);
      resolve(isReady());
    };
    // Either event can fire first depending on how much was already
    // buffered; only actually resolve once BOTH conditions are true.
    const check = () => { if (isReady()) done(); };
    const to = setTimeout(done, remaining);
    v.addEventListener('loadedmetadata', check);
    v.addEventListener('loadeddata', check);
  })));
  // Timing out here used to resolve anyway — and drawPhoto()'s own readyState
  // gate then silently skipped that layer for the entire export: a video
  // present in preview, absent from the download. Fail loud so the user can
  // retry instead of shipping a broken file.
  if (ready.some(ok => !ok)) {
    throw new Error('A background video couldn’t finish loading — check your connection and export again.');
  }
}

function resumeExportVideos() {
  getActiveExportVideoEls().forEach(v => { try { v.play().catch(() => {}); } catch (_) {} });
}

// Seek one video to the frame's virtual time (looping via modulo) and resolve
// once the frame is decoded (readyState >= HAVE_CURRENT_DATA), not just once
// 'seeked' fires — the two aren't the same guarantee (see waitForExportVideosReady's
// comment for the confirmed case where 'seeked' resolves while readyState is
// still 1, and drawPhoto()'s own readyState gate then silently skips the draw).
// A 1s timeout still guards against a seek that stalls on an unbuffered region
// so the export can't hang.
function seekVideoElToTime(video, timeSec, videoStart = 0) {
  return new Promise(resolve => {
    if (!(video instanceof HTMLVideoElement)) { resolve(); return; }
    const dur = video.duration;
    if (!isFinite(dur) || dur <= 0) { resolve(); return; }
    // The trim, at render time: the file is never cut, the playhead just
    // starts somewhere else and still wraps. sourceTimeFor is pure and
    // unit-tested, including that a zero offset is byte-identical to the
    // previous `timeSec % dur`.
    const target = sourceTimeFor(timeSec, videoStart, dur);
    const isReady = () => video.readyState >= 2;
    if (Math.abs(video.currentTime - target) < 1 / (EXPORT_FPS * 4) && isReady()) { resolve(); return; }
    let settled = false;
    const check = () => { if (isReady()) done(false); };
    const done = (viaTimeout) => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', check);
      video.removeEventListener('loadeddata', check);
      clearTimeout(to);
      // TEMP debug for the Firefox/Pexels blank-layer report — remove once resolved.
      if (viaTimeout) console.warn('[export-seek] TIMED OUT', video.src.slice(0, 60), 'target', target.toFixed(2), 'currentTime', video.currentTime.toFixed(2), 'readyState', video.readyState);
      resolve();
    };
    const to = setTimeout(() => done(true), 1000);
    video.addEventListener('seeked', check);
    video.addEventListener('loadeddata', check);
    try { video.currentTime = target; } catch (_) { done(false); }
  });
}

// Videos driven by a Phase 2 VideoDecoder — skip <video> seeking for these
// (their frames come from the decoder instead).

async function seekExportVideosToTime(timeSec) {
  const entries = getActiveExportVideoEntries().filter(e => !exportDecoderVideos.has(e.el));
  if (!entries.length) return;
  await Promise.all(entries.map(e => seekVideoElToTime(e.el, timeSec, e.start)));
}

function scheduleExportFrames({ durationSec, onProgress, onComplete, onFrame, onBeforeFrame, signal }) {
  const totalFrames = Math.round(durationSec * EXPORT_FPS);
  const frameDurationMs = 1000 / EXPORT_FPS;
  app().exportSuppressRaf = true;
  app().exportFrameIndex = 0;
  app().exportFrameTimeSec = 0;
  let completed = false;
  let exportRealStartMs = null;

  const complete = () => {
    if (completed) return;
    completed = true;
    stopExportFrameLoop();
    onComplete();
  };

  // Safety net so a stalled export eventually completes. Per-frame video seeks
  // can push wall-clock well past real-time, so budget for the worst case
  // (every seek hitting its 1s timeout) when videos are present.
  const hasVideos = getActiveExportVideoEls().length > 0;
  const hardStopMs = hasVideos
    ? totalFrames * 1200 + 15000
    : Math.round(durationSec * 1000) * 3 + 8000;
  const hardStop = setTimeout(complete, hardStopMs);

  const tick = async () => {
    if (signal?.aborted || completed) return;

    // Record wall-clock start on the first tick so we can schedule subsequent frames
    // relative to the true start rather than accumulating setTimeout jitter.
    if (exportRealStartMs === null) exportRealStartMs = performance.now();

    // Drive any background/overlay videos off the virtual frame clock: seek to
    // this frame's time and wait for the decoded frame before drawing. This makes
    // the video deterministic and immune to render-loop speed (fixes the Pexels
    // "restarts mid-loop" bug where the free-running video was caught at a random
    // position).
    app().exportFrameTimeSec = app().exportFrameIndex / EXPORT_FPS;
    await seekExportVideosToTime(app().exportFrameTimeSec);
    if (signal?.aborted || completed) return;

    // Phase 2: decode + paint decoder-backed video frames BEFORE drawFrame reads them.
    if (onBeforeFrame) {
      try {
        await onBeforeFrame(app().exportFrameIndex);
      } catch (err) {
        console.warn('Export frame decode failed:', err);
      }
      if (signal?.aborted || completed) return;
    }

    // Render exactly one frame per tick. captureStream(0) + requestFrame() inside
    // drawFrame() queues this frame as a distinct video frame. Audio analysis for
    // the waveform/reactive visuals comes from the precomputed table (see
    // exportAudioFrames), so nothing in the draw path reads wall-clock.
    try {
      app().drawFrame();
    } catch (err) {
      console.warn('Export frame draw failed:', err);
    }

    // WebCodecs path: hand the freshly-drawn frame to the encoder. Awaited so a
    // slow encoder applies backpressure instead of piling up VideoFrames.
    if (onFrame) {
      try {
        await onFrame(app().exportFrameIndex);
      } catch (err) {
        console.warn('Export frame encode failed:', err);
      }
      if (signal?.aborted || completed) return;
    }

    app().exportFrameIndex += 1;

    const remainingSec = Math.max(0, durationSec - app().exportFrameTimeSec);
    if (onProgress) {
      onProgress(app().formatDuration(Math.ceil(remainingSec * 10) / 10));
    }

    if (app().exportFrameIndex >= totalFrames) {
      clearTimeout(hardStop);
      complete();
      return;
    }

    // Schedule next tick at the precise wall-clock time for frame N, compensating for
    // any jitter from previous ticks so drift doesn't accumulate over a long export.
    // (With video seeks this usually resolves to 0 delay — the loop paces itself to
    // seek speed, which is fine now that output timing is frame-count-based.)
    const nextFrameTargetMs = exportRealStartMs + app().exportFrameIndex * frameDurationMs;
    const delayMs = Math.max(0, nextFrameTargetMs - performance.now());
    app().exportFrameTimer = setTimeout(tick, delayMs);
  };

  tick();
}

// ── MediaRecorder clip capture ────────────────────────────────────────────
function recordClip({ startOffset, durationSec, ratio, onProgress, signal, videoBitrate }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let rec = null;
    const savedRatio = app().currentRatio;
    const savedGain = app().gainNode.gain.value;
    let recordDest = null;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      stopExportFrameLoop();
      signal?.removeEventListener('abort', onAbort);
      fn(value);
    };

    const cleanupRecording = () => {
      stopExportFrameLoop();
      void releaseExportWakeLock();
      if (recordDest) {
        try { app().analyser.disconnect(recordDest); } catch (_) {}
        recordDest = null;
      }
      app().stopExportAudio();
      if (app().audioSrc) { try { app().audioSrc.stop(); } catch (_) {} app().audioSrc = null; }
      app().isPlaying = false;
      app().isGenerating = false;
      app().recordVideoTrack = null;
      app().recordCaptureStream = null;
      app().exportCaptureCanvas = null;
      app().exportCaptureCtx = null;
      app().exportAudioFrames = null;
      app().introAnimStart = null;
      app().gainNode.gain.value = savedGain;
      if (ratio && ratio !== savedRatio) app().applyRatio(savedRatio);
      // Resume live playback of any videos we paused for per-frame seeking.
      resumeExportVideos();
    };

    const onAbort = () => {
      if (settled) return;
      try { rec?.stop(); } catch (_) {}
      cleanupRecording();
      finish(reject, new Error('Export cancelled'));
    };

    signal?.addEventListener('abort', onAbort);
    if (signal?.aborted) {
      onAbort();
      return;
    }

    if (ratio && ratio !== app().currentRatio) app().applyRatio(ratio);

    app().stopAudio();
    app().stopExportAudio();
    app().clearClipTimer();
    if (app().audioCtx?.state === 'suspended') app().audioCtx.resume();

    const loopStart = Math.max(0, startOffset);
    ensureExportCaptureCanvas(ratio || app().currentRatio);
    // Export must never inherit a lingering editor-only preview state —
    // the clock-priority fix in getAnimClockMs() already makes this a
    // no-op safety net rather than the real fix, but a stuck scrub has no
    // business surviving into an export regardless.
    app().endIntroScrub?.();
    app().isPlaying = true;
    app().isGenerating = true;
    app().startIntroAnimAt(0);
    app().gainNode.gain.value = 0;
    void acquireExportWakeLock();

    // Deterministic export prep: precompute per-frame audio analysis (for the
    // waveform + reactive visuals) and pause any videos so per-frame seeking
    // controls them. Both must finish before the recorder starts. Errors route
    // to finish(reject) via the try/catch.
    (async () => {
      try {
        app().exportAudioFrames = await precomputeExportAudioAnalysis(loopStart, durationSec);
        if (settled || signal?.aborted) return;
        pauseExportVideos();
        await waitForExportVideosReady();
        if (settled || signal?.aborted) return;

        const stream = createExportCaptureStream();
        app().recordVideoTrack = stream.getVideoTracks()[0] || null;
        app().recordCaptureStream = stream;

        // audioCtx exists for the whole session regardless of whether a track
        // is loaded — gating on it alone attached a real (but silent) audio
        // track to every export with no song, which reads to a viewer exactly
        // like the "no audio" bug rather than like an export with no music.
        if (app().audioCtx && app().audioBuf) {
          recordDest = app().audioCtx.createMediaStreamDestination();
          app().analyser.connect(recordDest);
          recordDest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
        }

        const mime = pickRecorderMime();
        if (!mime) {
          cleanupRecording();
          finish(reject, new Error('This browser can’t record video — use the latest Chrome, Edge, Firefox, or Safari.'));
          return;
        }
        const bitrate = videoBitrate ?? exportVideoBitrate(durationSec, ratio || app().currentRatio);
        try {
          rec = new MediaRecorder(stream, {
            mimeType: mime,
            videoBitsPerSecond: bitrate,
            audioBitsPerSecond: EXPORT_AUDIO_BITRATE,
          });
        } catch (err) {
          cleanupRecording();
          finish(reject, new Error('This browser can’t record video — use the latest Chrome, Edge, Firefox, or Safari.'));
          return;
        }
        const blobType = rec.mimeType || mime;
        const chunks = [];

        rec.ondataavailable = e => e.data.size && chunks.push(e.data);
        rec.onstop = () => {
          cleanupRecording();
          finish(resolve, new Blob(chunks, { type: blobType }));
        };
        rec.onerror = (e) => finish(reject, e.error || new Error('Recording failed'));

        // Pre-warm: seek videos to frame 0 and render it before the recorder
        // starts so the stream never buffers a black or mid-loop initial frame.
        app().exportSuppressRaf = true;
        app().exportFrameIndex = 0;
        app().exportFrameTimeSec = 0;
        await seekExportVideosToTime(0);
        if (settled || signal?.aborted) return;
        try { app().drawFrame(); } catch (_) {}

        rec.start(250);
        app().startExportAudio(loopStart, durationSec, recordDest);

        scheduleExportFrames({
          durationSec,
          signal,
          onProgress,
          onComplete: () => {
            try { rec.requestData(); } catch (_) {}
            rec.stop();
          },
        });
      } catch (err) {
        cleanupRecording();
        finish(reject, err instanceof Error ? err : new Error('Export failed'));
      }
    })();
  });
}

// ── WebCodecs export (Phase 1: client-side encode + mux) ─────────────────
// Opt-in, feature-detected alternative to the MediaRecorder→server path. When
// enabled and supported, encodes the deterministic render locally with
// VideoEncoder/AudioEncoder and muxes to MP4 in the browser — no server round
// trip, and audio is rendered offline (deterministic, no live-capture glitch).
// MediaRecorder remains the untouched fallback.

// Set by canUseWebCodecsExport(): 'prefer-software' where a software AVC encoder
// exists (keeps muxer DTS monotonic), else 'no-preference'.
let _exportEncoderAccel = 'no-preference';

function webCodecsExportEnabled() {
  // Default ON — capability-gated by canUseWebCodecsExport() (falls back to the
  // MediaRecorder path where WebCodecs isn't supported). Override with
  // ?webcodecs=0 or localStorage tv-webcodecs=0 to force the server path.
  try {
    const p = new URLSearchParams(location.search).get('webcodecs');
    if (p === '1') return true;
    if (p === '0') return false;
    const ls = localStorage.getItem('tv-webcodecs');
    if (ls === '0') return false;
    if (ls === '1') return true;
    return true;
  } catch (_) {
    return true;
  }
}

async function canUseWebCodecsExport(ratio) {
  if (!webCodecsExportEnabled()) return false;
  if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined'
    || typeof VideoFrame === 'undefined' || typeof AudioData === 'undefined'
    || typeof OfflineAudioContext === 'undefined') return false;
  try {
    const { w, h } = getExportCaptureSize(ratio || app().currentRatio);
    const width = w - (w % 2);
    const height = h - (h % 2);
    // Resolve which hardwareAcceleration the export encoder will use.
    // 'prefer-software' (OpenH264) is what keeps mp4-muxer's DTS monotonic — a
    // hardware AVC encoder reorders even under latencyMode:'realtime' (TRACKVIS-K).
    // But a browser with only a hardware encoder (Safari) reports the software
    // config unsupported, so fall back to the default there rather than forcing
    // the whole export onto the server path.
    const base = { codec: 'avc1.64002A', width, height, bitrate: 12_000_000, framerate: EXPORT_FPS, latencyMode: 'realtime' };
    let v = await VideoEncoder.isConfigSupported({ ...base, hardwareAcceleration: 'prefer-software' });
    _exportEncoderAccel = (v && v.supported) ? 'prefer-software' : 'no-preference';
    if (!v || !v.supported) v = await VideoEncoder.isConfigSupported(base);
    const a = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: EXPORT_AUDIO_BITRATE,
    });
    return !!(v && v.supported && a && a.supported);
  } catch (_) {
    return false;
  }
}

// Render the export audio offline to a buffer (same source/loop config as
// startExportAudio) so it can be encoded deterministically.
async function renderExportAudioForEncode(loopStart, durationSec) {
  if (!app().audioBuf) return null;
  const sampleRate = 48000;
  const length = Math.max(1, Math.ceil(durationSec * sampleRate));
  const offline = new OfflineAudioContext(2, length, sampleRate);
  const loopEnd = Math.min(app().audioBuf.duration, loopStart + durationSec);
  const segment = loopEnd - loopStart;
  const src = offline.createBufferSource();
  src.buffer = app().audioBuf;
  if (segment > 0.2) {
    src.loop = true;
    src.loopStart = loopStart;
    src.loopEnd = Math.max(loopStart + 0.2, loopEnd - 0.002);
  }
  src.connect(offline.destination);
  src.start(0, loopStart);
  return offline.startRendering();
}

// Feed a rendered AudioBuffer to an AudioEncoder as f32-planar AudioData chunks.
function encodeExportAudio(audioEncoder, audioBuffer) {
  const sampleRate = audioBuffer.sampleRate;
  const numberOfChannels = Math.min(2, audioBuffer.numberOfChannels);
  const total = audioBuffer.length;
  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = numberOfChannels > 1 ? audioBuffer.getChannelData(1) : ch0;
  const CHUNK = 4096;
  for (let offset = 0; offset < total; offset += CHUNK) {
    const frames = Math.min(CHUNK, total - offset);
    const data = new Float32Array(frames * numberOfChannels);
    data.set(ch0.subarray(offset, offset + frames), 0);
    if (numberOfChannels > 1) data.set(ch1.subarray(offset, offset + frames), frames);
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate,
      numberOfFrames: frames,
      numberOfChannels,
      timestamp: Math.round((offset / sampleRate) * 1e6),
      data,
    });
    audioEncoder.encode(audioData);
    audioData.close();
  }
}

// ─── Phase 2: source video decode (VideoDecoder + mp4box demux) ─────────────
// Demux a source MP4 into { codec, description, samples[] } for VideoDecoder.
async function demuxMp4(arrayBuffer) {
  const mod = await import('mp4box');
  const MP4Box = mod.default || mod;
  return new Promise((resolve, reject) => {
    const file = MP4Box.createFile();
    const samples = [];
    let meta = null;
    file.onError = (e) => reject(new Error('demux: ' + e));
    file.onReady = (info) => {
      const v = info.tracks.find((t) => (t.track_width | 0) > 0);
      if (!v) { reject(new Error('no video track')); return; }
      const trak = file.getTrackById(v.id);
      // Phone-recorded portrait video is physically stored in landscape sensor
      // orientation — the tkhd display matrix is what tells players to rotate it.
      // WebCodecs decodes raw samples and knows nothing about this, so we have to
      // read it ourselves and apply it manually when drawing decoded frames.
      const [a, b] = v.matrix || [];
      const rotation = ((Math.round(Math.atan2(b, a) * 180 / Math.PI) % 360) + 360) % 360;
      let description = null;
      for (const entry of trak.mdia.minf.stbl.stsd.entries) {
        const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
        if (box) {
          const s = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
          box.write(s);
          description = new Uint8Array(s.buffer, 8); // strip 8-byte box header
          break;
        }
      }
      meta = { codec: v.codec, description, rotation };
      file.setExtractionOptions(v.id, null, { nbSamples: v.nb_samples });
      file.start();
    };
    file.onSamples = (id, user, arr) => {
      for (const s of arr) {
        samples.push({
          type: s.is_sync ? 'key' : 'delta',
          timestampUs: Math.round((s.cts / s.timescale) * 1e6),
          durationUs: Math.round((s.duration / s.timescale) * 1e6),
          data: s.data,
        });
      }
    };
    arrayBuffer.fileStart = 0;
    file.appendBuffer(arrayBuffer);
    file.flush();
    if (!meta) { reject(new Error('demux: onReady never fired')); return; }
    if (!samples.length) { reject(new Error('demux: no samples extracted')); return; }
    resolve({ ...meta, samples });
  });
}

// Decodes source frames on demand at each export timestamp. Access is monotonic
// within a loop; on loop-back it resets to the first keyframe. Handles B-frame
// reordering (VideoDecoder emits in presentation order) and the cts offset.
class SourceVideoDecoder {
  constructor({ codec, description, samples, rotation = 0 }) {
    this.config = description ? { codec, description } : { codec };
    this.samples = samples; // decode order
    this.rotation = rotation; // degrees clockwise, from the source track's display matrix
    this.minTsUs = Math.min(...samples.map((s) => s.timestampUs));
    this.spanUs = (Math.max(...samples.map((s) => s.timestampUs + s.durationUs)) - this.minTsUs) || 1;
    this.decoder = null;
    this.queue = [];        // decoded frames not yet promoted (ascending after sort)
    this.current = null;    // the frame currently shown (latest with ts <= target)
    this.cursor = 0;
    this.error = null;
    this.lastTargetUs = -Infinity;
  }

  _init() {
    this.decoder = new VideoDecoder({
      output: (f) => this.queue.push(f),
      error: (e) => { this.error = e; },
    });
    this.decoder.configure(this.config);
    this.cursor = 0;
  }

  _closeCurrent() {
    if (this.current) { try { this.current.close(); } catch (_) {} this.current = null; }
  }

  async _reset() {
    this._closeCurrent();
    for (const f of this.queue) { try { f.close(); } catch (_) {} }
    this.queue = [];
    if (this.decoder) { try { this.decoder.close(); } catch (_) {} }
    this._init();
  }

  // Promote every buffered frame with ts <= target into `current` (latest wins,
  // closing the previous current). Returns true if a frame beyond target is
  // buffered — meaning `current` is now final for this target.
  _drain(targetUs) {
    this.queue.sort((a, b) => a.timestamp - b.timestamp);
    while (this.queue.length && this.queue[0].timestamp <= targetUs) {
      this._closeCurrent();
      this.current = this.queue.shift();
    }
    return this.queue.length > 0;
  }

  // Paint the frame for export time tSec (looping) onto `canvas`. `current` is
  // reused across export ticks that map to the same source frame (24fps export
  // vs e.g. 30fps source), so frames aren't re-decoded or leaked.
  async drawFrameTo(canvas, tSec) {
    if (this.error) throw this.error;
    if (!this.decoder) this._init();
    const targetUs = this.minTsUs + ((tSec * 1e6) % this.spanUs);
    if (targetUs < this.lastTargetUs) await this._reset();
    this.lastTargetUs = targetUs;

    while (!this._drain(targetUs)) {
      if (this.error) throw this.error;
      if (this.cursor >= this.samples.length) {
        await this.decoder.flush();
        this._drain(targetUs);
        break;
      }
      const s = this.samples[this.cursor++];
      this.decoder.decode(new EncodedVideoChunk({
        type: s.type, timestamp: s.timestampUs, duration: s.durationUs, data: s.data,
      }));
      await new Promise((r) => setTimeout(r, 0)); // let the output callback fire
    }

    if (!this.current) return false;
    const swapped = this.rotation === 90 || this.rotation === 270;
    const outW = swapped ? this.current.displayHeight : this.current.displayWidth;
    const outH = swapped ? this.current.displayWidth : this.current.displayHeight;
    if (canvas.width !== outW) canvas.width = outW;
    if (canvas.height !== outH) canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (this.rotation) {
      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((this.rotation * Math.PI) / 180);
      ctx.drawImage(this.current, -this.current.displayWidth / 2, -this.current.displayHeight / 2);
      ctx.restore();
    } else {
      ctx.drawImage(this.current, 0, 0);
    }
    return true;
  }

  close() {
    this._closeCurrent();
    for (const f of this.queue) { try { f.close(); } catch (_) {} }
    this.queue = [];
    if (this.decoder) { try { this.decoder.close(); } catch (_) {} this.decoder = null; }
  }
}

// Build VideoDecoders for photo/background video layers whose source MP4 can be
// demuxed + decoded. Layers that can't (WebM, CORS-blocked fetch, unsupported
// codec) are left out and fall back to <video> seeking. Returns an array of
// { decoder, canvas, pl } and populates exportDecoderVideos + pl._decodeCanvas.
// Fetch a source video's bytes for demuxing. Tries a direct fetch first (works
// for blob URLs and CORS-friendly hosts); on failure, retries through the
// same-origin Pexels proxy (Pexels' CDN blocks cross-origin fetch).
async function fetchVideoSourceBytes(url) {
  try {
    const r = await fetch(url);
    if (r.ok) return await r.arrayBuffer();
    throw new Error('fetch ' + r.status);
  } catch (e) {
    if (/^https?:/i.test(url)) {
      const r = await fetch('/pexels/video?url=' + encodeURIComponent(url));
      if (r.ok) return await r.arrayBuffer();
      throw new Error('proxy fetch ' + r.status);
    }
    throw e;
  }
}

async function buildExportVideoDecoders() {
  const built = [];
  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') return built;
  for (const id of app().photoLayerIds) {
    const pl = app().photoLayers[id];
    const vEl = pl?._videoEl;
    const srcUrl = pl?.bgVideoUrl;
    if (!(vEl instanceof HTMLVideoElement) || !srcUrl) continue;
    try {
      const ab = await fetchVideoSourceBytes(srcUrl);
      const demuxed = await demuxMp4(ab);
      const support = await VideoDecoder.isConfigSupported(
        demuxed.description ? { codec: demuxed.codec, description: demuxed.description } : { codec: demuxed.codec },
      );
      if (!support || !support.supported) throw new Error('codec unsupported: ' + demuxed.codec);
      const decoder = new SourceVideoDecoder(demuxed);
      const canvas = document.createElement('canvas');
      pl._decodeCanvas = canvas;
      exportDecoderVideos.add(vEl);
      built.push({ decoder, canvas, pl, id });
    } catch (e) {
      console.warn(`[export] Phase 2 decoder unavailable for "${id}" — using <video> seeking:`, e.message);
    }
  }
  return built;
}

async function recordClipWebCodecs({ startOffset, durationSec, ratio, onProgress, signal }) {
  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const savedRatio = app().currentRatio;
  const savedGain = app().gainNode.gain.value;
  let layerDecoders = [];

  const cleanup = () => {
    stopExportFrameLoop();
    void releaseExportWakeLock();
    app().stopExportAudio();
    for (const ld of layerDecoders) {
      try { ld.decoder.close(); } catch (_) {}
      if (ld.pl) ld.pl._decodeCanvas = null;
    }
    layerDecoders = [];
    exportDecoderVideos.clear();
    app().isPlaying = false;
    app().isGenerating = false;
    app().recordVideoTrack = null;
    app().recordCaptureStream = null;
    app().exportCaptureCanvas = null;
    app().exportCaptureCtx = null;
    app().exportAudioFrames = null;
    app().bgVideoFrameSource = null;
    app().introAnimStart = null;
    app().gainNode.gain.value = savedGain;
    if (ratio && ratio !== savedRatio) app().applyRatio(savedRatio);
    resumeExportVideos();
  };

  try {
    if (ratio && ratio !== app().currentRatio) app().applyRatio(ratio);
    app().stopAudio();
    app().stopExportAudio();
    app().clearClipTimer();

    const loopStart = Math.max(0, startOffset);
    const cap = ensureExportCaptureCanvas(ratio || app().currentRatio);
    const width = cap.width - (cap.width % 2);
    const height = cap.height - (cap.height % 2);

    // Export must never inherit a lingering editor-only preview state —
    // the clock-priority fix in getAnimClockMs() already makes this a
    // no-op safety net rather than the real fix, but a stuck scrub has no
    // business surviving into an export regardless.
    app().endIntroScrub?.();
    app().isPlaying = true;
    app().isGenerating = true;
    app().startIntroAnimAt(0);
    app().gainNode.gain.value = 0;
    void acquireExportWakeLock();

    // Deterministic waveform table + deterministic output audio (both offline).
    app().exportAudioFrames = await precomputeExportAudioAnalysis(loopStart, durationSec);
    if (signal?.aborted) throw new Error('Export cancelled');
    const audioBuffer = await renderExportAudioForEncode(loopStart, durationSec);
    if (signal?.aborted) throw new Error('Export cancelled');
    // A track was loaded (renderExportAudioForEncode only returns non-null
    // when app().audioBuf exists) but the OfflineAudioContext render came out
    // silent — reported live as "downloaded video has no audio" with no error
    // anywhere in the pipeline. Every check downstream (object exists, has
    // channels, encoder accepts it) is satisfied by a silent buffer just as
    // well as a real one, so nothing else would have caught this. Throwing
    // here routes into the same catch below, which recordAndDownload() already
    // reacts to by falling back to the MediaRecorder/server path.
    if (audioBuffer && isSilentChannel(audioBuffer.getChannelData(0)) && (audioBuffer.numberOfChannels < 2 || isSilentChannel(audioBuffer.getChannelData(1)))) {
      window.tvCapture?.('export_audio_silent_retry', { loopStart, durationSec });
      throw new Error('Exported audio rendered silent');
    }

    pauseExportVideos();

    // Phase 2: build VideoDecoders for video layers whose source can be decoded;
    // the rest fall back to <video> seeking. Big speedup for video-heavy exports.
    layerDecoders = await buildExportVideoDecoders();
    if (signal?.aborted) throw new Error('Export cancelled');

    // Videos must be able to paint frame 0 BEFORE the capture loop starts, or
    // the export records black until they catch up. recordClip's MediaRecorder
    // path has pre-warmed + waited on readiness since b4ce358 / 8f14b3d; the
    // WebCodecs path never did, so template Pexels videos showed up ~7s into
    // the export and never at all on a shorter clip (reported live, "DJ"
    // template). <video>-seek layers: wait real readyState (throws loud, same
    // contract) + pre-seek to 0. Decoder layers: prime the first keyframe.
    await waitForExportVideosReady();
    app().exportSuppressRaf = true;
    app().exportFrameIndex = 0;
    app().exportFrameTimeSec = 0;
    await seekExportVideosToTime(0);
    for (const ld of layerDecoders) {
      try {
        const s = effectiveVideoStart(ld.id, ld.pl, app().audioOrigin, app().clipStart);
        await ld.decoder.drawFrameTo(ld.canvas, s);
      } catch (_) { /* an un-primeable decoder just draws its (blank) layer canvas */ }
    }
    if (signal?.aborted) throw new Error('Export cancelled');

    let encoderError = null;
    const target = new ArrayBufferTarget();
    const muxerConfig = {
      target,
      video: { codec: 'avc', width, height },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    };
    if (audioBuffer) {
      muxerConfig.audio = { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 };
    }
    const muxer = new Muxer(muxerConfig);

    const videoEncoder = new VideoEncoder({
      // try/catch: a muxer throw in here misses the `error` handler and misses
      // flush() — it escapes uncaught and the export finalizes short. Routing
      // it to encoderError bails the frame loop into the MediaRecorder
      // fallback instead. (Sentry TRACKVIS-K.)
      output: (chunk, meta) => {
        try { muxer.addVideoChunk(chunk, meta); } catch (e) { encoderError = e; }
      },
      error: (e) => { encoderError = e; },
    });
    videoEncoder.configure({
      codec: 'avc1.64002A',
      width,
      height,
      bitrate: 12_000_000,
      framerate: EXPORT_FPS,
      // No B-frames → decode order == presentation order → mp4-muxer never sees
      // a backwards DTS ("Timestamps must be monotonically increasing", TRACKVIS-K).
      // `latencyMode: 'realtime'` alone (abcd06a) was not enough: a hardware
      // H.264 encoder (Chrome/Windows/Media Foundation) ignores it and still
      // reorders — one real export flushed 43 reordered chunks at end-of-stream
      // and fell back to MediaRecorder, which dropped the scene's video layers.
      // _exportEncoderAccel is 'prefer-software' (Chrome's OpenH264: strictly
      // in-order, DTS == PTS) wherever a software AVC encoder exists — resolved
      // in canUseWebCodecsExport. Export is offline + frame-paced, slower encode
      // is not felt.
      latencyMode: 'realtime',
      hardwareAcceleration: _exportEncoderAccel,
      avc: { format: 'avc' },
    });

    let audioEncoder = null;
    if (audioBuffer) {
      audioEncoder = new AudioEncoder({
        output: (chunk, meta) => {
          try { muxer.addAudioChunk(chunk, meta); } catch (e) { encoderError = e; }
        },
        error: (e) => { encoderError = e; },
      });
      audioEncoder.configure({
        codec: 'mp4a.40.2',
        sampleRate: 48000,
        numberOfChannels: 2,
        bitrate: EXPORT_AUDIO_BITRATE,
      });
      encodeExportAudio(audioEncoder, audioBuffer);
    }

    // Deterministic per-frame render → encode. Reuses scheduleExportFrames' video
    // seeking + precomputed waveform; onFrame hands each frame to the encoder.
    await new Promise((resolve, reject) => {
      const onAbort = () => reject(new Error('Export cancelled'));
      signal?.addEventListener('abort', onAbort, { once: true });
      scheduleExportFrames({
        durationSec,
        signal,
        onProgress,
        onBeforeFrame: async (frameIndex) => {
          // Decode each decoder-backed video's frame for this timestamp and paint
          // it to the layer's canvas, which the draw path samples (no <video> seek).
          const sceneT = frameIndex / EXPORT_FPS;
          for (const ld of layerDecoders) {
            try {
              // drawFrameTo() already wraps internally (% its own source span,
              // from its own minTsUs) — but that wrap always starts the video at
              // ITS OWN beginning at scene t=0, with no concept of a layer's own
              // in-point or the song's clipStart. The <video>-seeking path (see
              // getActiveExportVideoEntries/sourceTimeFor) already accounts for
              // this; the decoder path never did. Confirmed live: a video set to
              // supply the scene's audio, trimmed well into the song, exported
              // from its own frame 0 every time on Chrome (WebCodecs) while the
              // same scene was correct on Firefox (MediaRecorder / <video> seek
              // path, unaffected). Shifting by the layer's own start here is the
              // same math sourceTimeFor does, letting drawFrameTo's existing
              // modulo do the wrapping.
              const start = effectiveVideoStart(ld.id, ld.pl, app().audioOrigin, app().clipStart);
              await ld.decoder.drawFrameTo(ld.canvas, start + sceneT);
            } catch (e) {
              // Decoder died mid-export: drop it so this layer stops being used
              // (draws whatever's on its canvas). Rare; logged for diagnosis.
              console.warn('[export] source decode failed mid-export:', e?.message || e);
            }
          }
        },
        onFrame: async (frameIndex) => {
          if (encoderError) return;
          // Light backpressure so the encode queue can't balloon on slow hardware.
          while (videoEncoder.encodeQueueSize > 60 && !encoderError) {
            await new Promise((r) => setTimeout(r, 4));
          }
          const frame = new VideoFrame(cap, {
            timestamp: Math.round((frameIndex * 1e6) / EXPORT_FPS),
            duration: Math.round(1e6 / EXPORT_FPS),
          });
          videoEncoder.encode(frame, { keyFrame: frameIndex % (EXPORT_FPS * 2) === 0 });
          frame.close();
        },
        onComplete: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        },
      });
    });

    if (encoderError) throw encoderError;

    await videoEncoder.flush();
    if (audioEncoder) await audioEncoder.flush();
    if (encoderError) throw encoderError;
    muxer.finalize();
    videoEncoder.close();
    if (audioEncoder) audioEncoder.close();

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    cleanup();
    return blob;
  } catch (err) {
    cleanup();
    throw err;
  }
}

// ── Public init: wire up all export button listeners ──────────────────────
export function initExportPipeline() {
  // Expose pipeline functions that main.js still calls directly
  // (e.g. resetExportPlayback → stopExportFrameLoop / releaseExportWakeLock,
  //  visibility handler → acquireExportWakeLock).
  app().stopExportFrameLoop = stopExportFrameLoop;
  app().releaseExportWakeLock = releaseExportWakeLock;
  app().acquireExportWakeLock = acquireExportWakeLock;
  app().recordAndDownload = recordAndDownload;

  app().genBtn.addEventListener('click', () => recordAndDownload());
  app().toolbarExportEl?.addEventListener('click', () => recordAndDownload());

  // Nav Download button shows confirmation modal
  app().navDownloadBtn?.addEventListener('click', () => {
    // Sync filename from sidebar (or auto-derive from track name)
    const dlFilename = document.getElementById('dlFilename');
    if (dlFilename) {
      const sidebarVal = document.getElementById('exportFilename')?.value.trim();
      dlFilename.value = sidebarVal || (app().trackName ? app().trackName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() : '');
    }

    // Format line: aspect ratio + duration
    const formatLine = document.getElementById('dlFormatLine');
    if (formatLine) {
      const ratioLabel = app().currentRatio || '1:1';
      const dur = app().clipDuration != null ? `${Math.round(app().clipDuration)}s` : '';
      formatLine.textContent = ['MP4 · H.264', ratioLabel, dur].filter(Boolean).join(' · ');
    }

    bootstrap.Modal.getOrCreateInstance(document.getElementById('downloadConfirmModal')).show();
  });

  document.getElementById('downloadConfirmBtn')?.addEventListener('click', (e) => {
    // Apply modal values before starting export
    const dlFilename = document.getElementById('dlFilename');
    if (dlFilename) {
      const sidebar = document.getElementById('exportFilename');
      if (sidebar) sidebar.value = dlFilename.value;
    }
    fireConfetti(e.currentTarget);
    bootstrap.Modal.getInstance(document.getElementById('downloadConfirmModal'))?.hide();
    recordAndDownload();
  });

  // Save current canvas frame as JPG
  app().saveFrameBtn.addEventListener('click', () => {
    app().canvas.toBlob(blob => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${trackSlug()}-frame.jpg`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/jpeg', 0.95);
  });

  // Export all designed ratio sizes sequentially
  app().exportAllBtn.addEventListener('click', async () => {
    const sizesToExport = Object.keys(app().ratioLayouts).filter(r => app().ratioMap[r]);
    if (sizesToExport.length < 2) {
      app().hint.textContent = 'Switch to at least one other ratio and position your elements, then click Download all sizes.';
      return;
    }
    const origRatio = app().currentRatio;
    for (const ratio of sizesToExport) {
      app().applyRatio(ratio, { saveCurrent: false });
      app().applyRatioLayout(ratio);
      document.querySelectorAll('[data-ratio]').forEach(x => x.classList.toggle('active', x.dataset.ratio === ratio));
      await recordAndDownload();
      await new Promise(r => setTimeout(r, 800));
    }
    app().applyRatio(origRatio, { saveCurrent: false });
    app().applyRatioLayout(origRatio);
    document.querySelectorAll('[data-ratio]').forEach(x => x.classList.toggle('active', x.dataset.ratio === origRatio));
  });
}
