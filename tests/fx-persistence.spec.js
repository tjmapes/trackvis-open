import { test, expect } from '@playwright/test';

// Regression guard for the bug that corrupted saved scenes: a transient
// `_decodeCanvas` (set during a Phase 2 export) must never be serialized into
// settings (it becomes `{}` on reload and hijacks the video source). A layer's
// `fx` must persist.
test.describe('FX / layer persistence', () => {
  test('save strips transient canvas fields and persists fx', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const armed = await page.evaluate(() => {
      const app = window.__tvApp;
      const pl = app?.photoLayers?.photo;
      if (!pl) return { ok: false, reason: 'no primary photo layer' };
      // Simulate post-export state + a chosen effect.
      pl._decodeCanvas = document.createElement('canvas');
      pl.fx = { effect: 'glitch', params: { seed: 7, intensity: 1, speed: 1, size: 0.5 } };
      app.saveSettings();
      return { ok: true };
    });
    expect(armed.ok, armed.reason).toBe(true);

    // saveSettings is THROTTLED, so reading localStorage in the same evaluate
    // returns the PREVIOUS save — which has no fx and made this spec pass or
    // fail on boot timing rather than on behaviour. Wait for the write to land.
    await page.waitForFunction(
      () => JSON.parse(localStorage.getItem('trackvis-settings') || '{}')
        .photoLayersData?.photo?.fx?.effect === 'glitch',
      undefined,
      { timeout: 10_000 }
    );

    const result = await page.evaluate(() => {
      const raw = localStorage.getItem('trackvis-settings') || '';
      const saved = JSON.parse(raw);
      const photo = saved.photoLayersData?.photo || {};
      return {
        ok: true,
        savedHasDecodeCanvas: '_decodeCanvas' in photo,
        rawHasDecodeCanvas: raw.includes('_decodeCanvas'),
        fxEffect: photo.fx?.effect,
        fxSeed: photo.fx?.params?.seed,
      };
    });

    expect(result.ok, result.reason).toBe(true);
    expect(result.savedHasDecodeCanvas, '_decodeCanvas must be stripped').toBe(false);
    expect(result.rawHasDecodeCanvas, 'no _decodeCanvas anywhere in the saved JSON').toBe(false);
    expect(result.fxEffect, 'fx effect persists').toBe('glitch');
    expect(result.fxSeed).toBe(7);
  });
});
