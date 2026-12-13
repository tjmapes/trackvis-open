const EXPORT_AUDIO_BITRATE = 128_000;
/**
 * Only reject genuinely empty captures (≈ audio-only or less). A real export
 * always carries video keyframes well above this floor, so this stays
 * conservative to avoid ever rejecting a legitimate (e.g. near-static) clip.
 */
const MIN_RECORDING_RATIO = 0.5;

function minRecordingBytes(durationSec) {
  const duration = Math.max(1, Number(durationSec) || 10);
  const audioBytesPerSec = EXPORT_AUDIO_BITRATE / 8;
  return Math.max(20_000, Math.floor(audioBytesPerSec * duration * MIN_RECORDING_RATIO));
}

function isRecordingTooSmall(bytes, durationSec) {
  if (!Number.isFinite(bytes) || bytes <= 0) return true;
  return bytes < minRecordingBytes(durationSec);
}

module.exports = {
  minRecordingBytes,
  isRecordingTooSmall,
};
