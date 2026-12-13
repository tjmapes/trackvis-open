import { test, expect } from '@playwright/test';

// Validates the core technique behind deterministic export: sampling a real
// AnalyserNode at each frame time via OfflineAudioContext.suspend(). This is the
// novel/risky part — it must (a) be supported in the browser and (b) actually
// return DIFFERENT spectral data per frame (proving it samples time-varying
// audio, not a constant snapshot). Mirrors precomputeExportAudioAnalysis().
test.describe('Deterministic export — offline audio analysis', () => {
  test('OfflineAudioContext.suspend samples time-varying spectrum per frame', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const result = await page.evaluate(async () => {
      const sampleRate = 48000;
      const durationSec = 2;
      const EXPORT_FPS = 24;
      const totalFrames = Math.round(durationSec * EXPORT_FPS);
      const length = Math.ceil(durationSec * sampleRate);

      if (typeof OfflineAudioContext === 'undefined') return { supported: false };
      const offline = new OfflineAudioContext(1, length, sampleRate);
      if (typeof offline.suspend !== 'function') return { supported: false };

      // Synthetic frequency sweep 200→2200 Hz so the spectrum differs over time.
      const buf = offline.createBuffer(1, length, sampleRate);
      const data = buf.getChannelData(0);
      for (let n = 0; n < length; n++) {
        const t = n / sampleRate;
        const freq = 200 + 2000 * (t / durationSec);
        data[n] = Math.sin(2 * Math.PI * freq * t) * 0.8;
      }

      const src = offline.createBufferSource();
      src.buffer = buf;
      const an = offline.createAnalyser();
      an.fftSize = 2048;
      an.smoothingTimeConstant = 0.75;
      an.minDecibels = -85;
      an.maxDecibels = -10;
      src.connect(an);
      an.connect(offline.destination);
      src.start(0);

      const freqFrames = new Array(totalFrames);
      for (let i = 0; i < totalFrames; i++) freqFrames[i] = new Uint8Array(1024);

      for (let i = 0; i < totalFrames; i++) {
        const t = i / EXPORT_FPS;
        try {
          offline.suspend(t).then(() => {
            an.getByteFrequencyData(freqFrames[i]);
            offline.resume();
          }).catch(() => {});
        } catch (_) {}
      }

      await offline.startRendering();

      const energy = freqFrames.map(f => f.reduce((a, b) => a + b, 0));
      // Peak bin index per frame — should migrate upward as the sweep rises.
      const peakBin = freqFrames.map(f => {
        let max = -1, idx = 0;
        for (let b = 0; b < f.length; b++) if (f[b] > max) { max = f[b]; idx = b; }
        return idx;
      });

      return {
        supported: true,
        totalFrames,
        nonZeroFrames: energy.filter(e => e > 0).length,
        distinctEnergies: new Set(energy).size,
        firstPeak: peakBin[3],           // skip first few (analyser warm-up)
        lastPeak: peakBin[totalFrames - 2],
      };
    });

    expect(result.supported).toBe(true);
    // Most frames carry spectral energy (not silent / not stuck at zero).
    expect(result.nonZeroFrames).toBeGreaterThan(result.totalFrames * 0.7);
    // Frames differ from each other — proves per-frame time sampling works.
    expect(result.distinctEnergies).toBeGreaterThan(5);
    // The sweep's peak frequency bin rises over time — proves temporal ordering.
    expect(result.lastPeak).toBeGreaterThan(result.firstPeak);
  });
});
