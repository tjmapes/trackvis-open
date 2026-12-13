import { test, expect } from '@playwright/test';

// De-risks the WebGL2 effect engine: it compiles the glitch shader, uploads a
// source canvas, renders, and returns a same-sized canvas with content. Visual
// correctness of the effect is owner playback QA; this proves the pipeline runs.
test.describe('GPU effects engine', () => {
  test('every effect compiles and renders a shaded canvas', async ({ page }) => {
    await page.goto('/?glfx=1');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const result = await page.evaluate(() => {
      if (!window.TrackVisGL || !window.TrackVisGL.isSupported()) return { supported: false };
      const src = document.createElement('canvas');
      src.width = 128; src.height = 128;
      const c = src.getContext('2d');
      c.fillStyle = '#123456'; c.fillRect(0, 0, 128, 128);
      c.fillStyle = '#ff3355'; c.fillRect(24, 24, 80, 80);

      const copy = document.createElement('canvas');
      copy.width = 128; copy.height = 128;
      const cc = copy.getContext('2d');

      const names = window.TrackVisGL.EFFECT_NAMES;
      const failed = [];
      const blank = [];
      for (const name of names) {
        const out = window.TrackVisGL.apply(src, name, { time: 5.0, intensity: 1 });
        if (!out) { failed.push(name); continue; }
        cc.clearRect(0, 0, 128, 128);
        cc.drawImage(out, 0, 0);
        const d = cc.getImageData(0, 0, 128, 128).data;
        let colored = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 8 || d[i + 1] > 8 || d[i + 2] > 8) colored++;
        if (colored === 0) blank.push(name);
      }
      return { supported: true, names, failed, blank };
    });

    expect(result.supported).toBe(true);
    expect(result.names.length).toBeGreaterThanOrEqual(9);
    expect(result.failed, `effects that failed to compile/apply: ${result.failed}`).toEqual([]);
    expect(result.blank, `effects that rendered blank: ${result.blank}`).toEqual([]);
  });

  // Guards the bug where effects turned a transparent PNG background opaque-black:
  // a transparent source region must stay transparent through every effect.
  test('effects preserve source alpha (no black on transparent pixels)', async ({ page }) => {
    await page.goto('/?glfx=1');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const result = await page.evaluate(() => {
      if (!window.TrackVisGL || !window.TrackVisGL.isSupported()) return { supported: false };
      const src = document.createElement('canvas');
      src.width = 128; src.height = 128;
      const c = src.getContext('2d');
      c.clearRect(0, 0, 128, 128);                 // transparent everywhere
      c.fillStyle = '#22c55e'; c.beginPath();
      c.arc(64, 64, 30, 0, Math.PI * 2); c.fill(); // opaque disc, transparent corners

      const copy = document.createElement('canvas');
      copy.width = 128; copy.height = 128;
      const cc = copy.getContext('2d');
      const opaqueCorners = [];
      for (const name of window.TrackVisGL.EFFECT_NAMES) {
        const out = window.TrackVisGL.apply(src, name, { time: 5.0, intensity: 1 });
        if (!out) continue;
        cc.clearRect(0, 0, 128, 128); cc.drawImage(out, 0, 0);
        const d = cc.getImageData(0, 0, 128, 128).data;
        // corners are transparent in the source — alpha must stay near 0
        const cornerAlpha = (x, y) => d[(y * 128 + x) * 4 + 3];
        const maxCorner = Math.max(cornerAlpha(2, 2), cornerAlpha(125, 2), cornerAlpha(2, 125), cornerAlpha(125, 125));
        if (maxCorner > 24) opaqueCorners.push(`${name}:${maxCorner}`);
      }
      return { supported: true, opaqueCorners };
    });

    expect(result.supported).toBe(true);
    expect(result.opaqueCorners, `effects that made transparent corners opaque: ${result.opaqueCorners}`).toEqual([]);
  });
});
