// One max-abs peak per bucket over a time window of raw channel samples.
// `buildTimelinePeaks` (main.js) always used this same algorithm but hardcoded
// to the whole buffer at 200 buckets, which is unusable for a lane zoomed into
// a short clip window inside a much longer song (a 20s window of a 5-minute
// song gets ~13 of those 200 buckets — blocky, not "1:1"). Parameterizing the
// window and bucket count lets a caller ask for real per-pixel resolution over
// just the clip range instead.
//
// Plain Float32Array in, array out — no AudioBuffer, no DOM. The caller reads
// `audioBuf.getChannelData(0)` and `audioBuf.sampleRate` (real Web Audio API
// calls) and hands the raw samples here.

/**
 * @param {Float32Array} channelData raw samples, e.g. audioBuf.getChannelData(0)
 * @param {number} sampleRate e.g. audioBuf.sampleRate
 * @param {number} startSec window start, in seconds
 * @param {number} durationSec window length, in seconds
 * @param {number} bucketCount how many peaks to produce across the window
 * @returns {number[]} peaks normalized 0..1 against the loudest bucket in the window
 */
export function computePeaks(channelData, sampleRate, startSec, durationSec, bucketCount) {
  if (!channelData || !channelData.length || bucketCount <= 0) return [];
  const startSample = Math.max(0, Math.floor(startSec * sampleRate));
  const endSample = Math.min(channelData.length, Math.ceil((startSec + durationSec) * sampleRate));
  const span = Math.max(1, endSample - startSample);
  const block = Math.max(1, Math.floor(span / bucketCount));

  const peaks = [];
  let maxPeak = 0;
  for (let i = 0; i < bucketCount; i++) {
    let peak = 0;
    const blockStart = startSample + i * block;
    for (let j = 0; j < block; j++) {
      peak = Math.max(peak, Math.abs(channelData[blockStart + j] || 0));
    }
    peaks.push(peak);
    maxPeak = Math.max(maxPeak, peak);
  }
  return maxPeak > 0 ? peaks.map((p) => p / maxPeak) : peaks;
}
