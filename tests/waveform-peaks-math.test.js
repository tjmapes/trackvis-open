import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePeaks } from '../public/waveform-peaks-math.js';

function makeChannel(length, fn) {
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = fn(i);
  return data;
}

test('returns the requested bucket count', () => {
  const data = makeChannel(48000, (i) => Math.sin(i / 20));
  const peaks = computePeaks(data, 48000, 0, 1, 100);
  assert.equal(peaks.length, 100);
});

test('normalizes against the loudest bucket in the window, not the whole buffer', () => {
  // First half quiet, second half loud — windowing into just the first half
  // should normalize against ITS OWN max, not get flattened by the loud half.
  const data = makeChannel(2000, (i) => (i < 1000 ? 0.1 : 1.0));
  const sampleRate = 1000;
  const windowed = computePeaks(data, sampleRate, 0, 1, 10); // first 1000 samples
  assert.ok(Math.max(...windowed) > 0.9, 'quiet-only window normalizes to near 1');
});

test('a silent window returns all zeros without dividing by zero', () => {
  const data = new Float32Array(1000);
  const peaks = computePeaks(data, 1000, 0, 1, 10);
  assert.ok(peaks.every((p) => p === 0));
});

test('empty channel data returns an empty array', () => {
  assert.deepEqual(computePeaks(new Float32Array(0), 44100, 0, 1, 200), []);
  assert.deepEqual(computePeaks(null, 44100, 0, 1, 200), []);
});

test('window clamps to the end of the buffer rather than reading past it', () => {
  const data = makeChannel(1000, () => 0.5);
  // Ask for a window that runs off the end.
  const peaks = computePeaks(data, 1000, 0.5, 5, 50);
  assert.equal(peaks.length, 50);
  assert.ok(peaks.every((p) => Number.isFinite(p)));
});

test('matches buildTimelinePeaks-style full-buffer bucketing exactly at 200 buckets', () => {
  // Regression guard for the main.js extraction: startSec=0,
  // durationSec=full duration, bucketCount=200 must reproduce the same
  // peak-per-bucket values the inline implementation produced.
  const sampleRate = 44100;
  const duration = 3; // seconds
  const data = makeChannel(sampleRate * duration, (i) => Math.sin(i / 7) * (i % 5000 < 2500 ? 1 : 0.3));

  const buckets = 200;
  const block = Math.max(1, Math.floor(data.length / buckets));
  const expected = [];
  let maxPeak = 0;
  for (let i = 0; i < buckets; i++) {
    let peak = 0;
    const start = i * block;
    for (let j = 0; j < block; j++) peak = Math.max(peak, Math.abs(data[start + j] || 0));
    expected.push(peak);
    maxPeak = Math.max(maxPeak, peak);
  }
  const expectedNormalized = maxPeak > 0 ? expected.map((p) => p / maxPeak) : expected;

  const actual = computePeaks(data, sampleRate, 0, duration, buckets);
  assert.equal(actual.length, expectedNormalized.length);
  for (let i = 0; i < actual.length; i++) {
    assert.ok(Math.abs(actual[i] - expectedNormalized[i]) < 1e-9, `bucket ${i} mismatch`);
  }
});

test('a narrow window near the middle of a long buffer only samples that window', () => {
  // A loud spike far outside the window must not affect the window's peaks.
  const data = makeChannel(10000, (i) => (i >= 4000 && i < 4100 ? 0.2 : (i === 9000 ? 1.0 : 0)));
  const sampleRate = 1000;
  const peaks = computePeaks(data, sampleRate, 4, 0.1, 20); // seconds 4..4.1 -> samples 4000..4100
  assert.ok(Math.max(...peaks) > 0.9, 'normalizes against the 0.2 spike inside the window, not the 1.0 outside it');
});
