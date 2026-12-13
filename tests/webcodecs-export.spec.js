import { test, expect } from '@playwright/test';

// De-risks the core of the WebCodecs export path: that VideoEncoder + AudioEncoder
// + VideoFrame/AudioData actually encode canvas frames and audio into chunks in the
// browser. Uses codec fallback (avc1/aac → vp8/opus) because headless Chromium may
// lack proprietary codecs; the goal is to validate the API *mechanics* the export
// relies on. Real avc1/aac support is gated at runtime by canUseWebCodecsExport()'s
// isConfigSupported() checks + manual multi-browser QA.
test.describe('WebCodecs export pipeline', () => {
  test('encodes canvas frames and audio into chunks', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const result = await page.evaluate(async () => {
      if (typeof VideoEncoder === 'undefined' || typeof AudioEncoder === 'undefined'
        || typeof VideoFrame === 'undefined' || typeof AudioData === 'undefined') {
        return { supported: false };
      }

      // ── Video: try H.264, fall back to VP8 for the mechanics check ──
      const vCandidates = [
        { codec: 'avc1.64002A', avc: { format: 'avc' } },
        { codec: 'vp8' },
      ];
      let vChosen = null;
      for (const c of vCandidates) {
        const s = await VideoEncoder.isConfigSupported({ ...c, width: 320, height: 240, bitrate: 2_000_000, framerate: 24 });
        if (s.supported) { vChosen = c; break; }
      }
      if (!vChosen) return { supported: false };

      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 240;
      const cx = canvas.getContext('2d');
      let videoChunks = 0;
      const venc = new VideoEncoder({
        output: () => { videoChunks++; },
        error: () => {},
      });
      venc.configure({ ...vChosen, width: 320, height: 240, bitrate: 2_000_000, framerate: 24 });
      for (let i = 0; i < 12; i++) {
        cx.fillStyle = i % 2 ? '#fff' : '#000'; cx.fillRect(0, 0, 320, 240);
        cx.fillStyle = '#f00'; cx.fillRect(i * 12, 20, 40, 40);
        const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / 24), duration: Math.round(1e6 / 24) });
        venc.encode(frame, { keyFrame: i === 0 });
        frame.close();
      }
      await venc.flush();
      venc.close();

      // ── Audio: try AAC, fall back to Opus ──
      const aCandidates = ['mp4a.40.2', 'opus'];
      let aChosen = null;
      for (const codec of aCandidates) {
        const s = await AudioEncoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
        if (s.supported) { aChosen = codec; break; }
      }
      let audioChunks = 0;
      if (aChosen) {
        const aenc = new AudioEncoder({ output: () => { audioChunks++; }, error: () => {} });
        aenc.configure({ codec: aChosen, sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 });
        const frames = 4096;
        const data = new Float32Array(frames * 2);
        for (let n = 0; n < frames; n++) {
          const s = Math.sin(2 * Math.PI * 440 * n / 48000) * 0.5;
          data[n] = s; data[frames + n] = s;
        }
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: frames, numberOfChannels: 2, timestamp: 0, data });
        aenc.encode(ad); ad.close();
        await aenc.flush();
        aenc.close();
      }

      return { supported: true, videoCodec: vChosen.codec, videoChunks, audioCodec: aChosen, audioChunks };
    });

    expect(result.supported).toBe(true);
    expect(result.videoChunks).toBeGreaterThan(0);
    expect(result.audioChunks).toBeGreaterThan(0);
  });
});
