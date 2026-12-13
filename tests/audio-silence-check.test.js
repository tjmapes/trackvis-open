import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSilentChannel } from '../public/audio-silence-check.js';

test('empty samples are silent', () => {
  assert.equal(isSilentChannel(new Float32Array(0)), true);
});

test('all-zero samples are silent', () => {
  assert.equal(isSilentChannel(new Float32Array(48000)), true);
});

test('one sample above threshold is not silent', () => {
  const samples = new Float32Array(1000);
  samples[500] = 0.5;
  assert.equal(isSilentChannel(samples), false);
});

test('samples strictly below the threshold still read as silent', () => {
  const samples = new Float32Array(10).fill(0.0009);
  assert.equal(isSilentChannel(samples, 0.001), true);
});

test('a custom threshold is honored', () => {
  const samples = new Float32Array(10).fill(0.05);
  assert.equal(isSilentChannel(samples, 0.1), true);
  assert.equal(isSilentChannel(samples, 0.01), false);
});

test('negative-amplitude samples count via absolute value', () => {
  const samples = new Float32Array(10);
  samples[3] = -0.5;
  assert.equal(isSilentChannel(samples), false);
});
