// Regression guard for the Phase 2 core technique: mp4box demuxes a source MP4
// into the codec description + encoded samples that VideoDecoder needs. Guards
// against mp4box version/API drift. Runs in Node (node --test).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const MP4Box = require('mp4box');

// Mirrors public/main.js demuxMp4(): onReady → setExtractionOptions → start,
// with onSamples collecting the encoded samples. Order matters — extraction must
// be started inside onReady before the final flush or samples are freed.
function demux(filePath) {
  const buf = fs.readFileSync(filePath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  ab.fileStart = 0;

  const file = MP4Box.createFile();
  let track = null;
  let description = null;
  const samples = [];
  let error = null;
  file.onError = (e) => { error = e; };
  file.onReady = (info) => {
    track = info.tracks.find((t) => (t.track_width | 0) > 0) || info.tracks[0];
    const trak = file.getTrackById(track.id);
    for (const entry of trak.mdia.minf.stbl.stsd.entries) {
      const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
      if (box) {
        const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
        box.write(stream);
        description = new Uint8Array(stream.buffer, 8);
        break;
      }
    }
    file.setExtractionOptions(track.id, null, { nbSamples: track.nb_samples });
    file.start();
  };
  file.onSamples = (id, user, arr) => {
    for (const s of arr) {
      samples.push({
        type: s.is_sync ? 'key' : 'delta',
        timestampUs: Math.round((s.cts / s.timescale) * 1e6),
        durationUs: Math.round((s.duration / s.timescale) * 1e6),
        bytes: s.data.length,
      });
    }
  };
  file.appendBuffer(ab);
  file.flush();
  if (error) throw new Error(`mp4box error: ${error}`);
  if (!track) throw new Error('mp4box onReady never fired');
  return { track, description, samples };
}

test('mp4box demuxes the fixture into a codec + description', () => {
  const { track, description } = demux(path.join(__dirname, 'fixtures', 'test-video.mp4'));
  assert.ok(track, 'a video track is found');
  assert.match(track.codec, /^avc1\./, 'codec is H.264 (avc1.*)');
  assert.strictEqual(track.track_width, 320);
  assert.strictEqual(track.track_height, 240);
  assert.strictEqual(track.nb_samples, 60, '60 samples for a 2s@30fps clip');
  assert.ok(description && description.length > 0, 'avcC decoder description extracted');
});

test('mp4box extracts all encoded samples with timestamps', () => {
  const { samples } = demux(path.join(__dirname, 'fixtures', 'test-video.mp4'));
  assert.strictEqual(samples.length, 60, 'all 60 samples extracted');
  assert.ok(samples.some((s) => s.type === 'key'), 'at least one keyframe');
  assert.ok(samples.every((s) => s.bytes > 0), 'every sample has data');
  assert.ok(samples.every((s) => Number.isFinite(s.timestampUs)), 'timestamps are finite');
  // Spans ~2 seconds (2,000,000us) of presentation time.
  const span = Math.max(...samples.map((s) => s.timestampUs + s.durationUs)) -
    Math.min(...samples.map((s) => s.timestampUs));
  assert.ok(span > 1_800_000 && span < 2_200_000, `presentation span ~2s (got ${span}us)`);
});
