// Whether a rendered audio channel is effectively silent — one peak-amplitude
// scan, no DOM. Exists because the WebCodecs export path can mux a real (but
// silent) audio track into the MP4 with no thrown error anywhere: an empty or
// zeroed render still satisfies every truthiness check downstream
// (`audioBuffer` object exists, `numberOfChannels` > 0, the encoder accepts
// it), so nothing in that path notices. A user reported exactly this — a
// downloaded video with genuinely no audible sound despite a track being
// loaded — and nothing in PostHog or the server logs flagged it, because
// nothing ever threw. Detecting it here turns that into a real error, which
// `recordAndDownload()` already knows how to react to: it retries via the
// MediaRecorder/server path on any WebCodecs failure.
export function isSilentChannel(samples, threshold = 0.001) {
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) > threshold) return false;
  }
  return true;
}
