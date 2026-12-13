import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'path';

const FIXTURES = path.join(process.cwd(), 'tests/fixtures');

// Reported on production: replace a layer's media and the artboard keeps
// showing the OLD picture. The layer panel updates, the new media is selected,
// a reload shows it correctly — only the live canvas is stale.
//
// State assertions cannot catch that: the layer record is already right. The
// only honest check is the pixels, so these read the canvas.
test.describe('Replace media repaints the artboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trackvis-help-seen', '1'));
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
  });

  /** A cheap fingerprint of what is actually on the artboard. */
  const stageFingerprint = (page) => page.evaluate(() => {
    const c = document.getElementById('stage');
    const g = c.getContext('2d');
    // A grid of samples rather than one pixel: a single point can easily land
    // on the same colour in two different pictures.
    let acc = '';
    for (let y = 1; y < 8; y++) {
      for (let x = 1; x < 8; x++) {
        const d = g.getImageData(Math.floor(c.width * x / 8), Math.floor(c.height * y / 8), 1, 1).data;
        acc += `${d[0]},${d[1]},${d[2]} `;
      }
    }
    return acc;
  });

  test('replacing an image layer’s picture changes what is drawn', async ({ page }) => {
    const id = await page.evaluate(() => {
      window.__tvApp.addImageLayer();
      return window.__tvApp.imageLayerIds[0];
    });

    const input = page.locator(`#${id}FileInput`);
    await expect(input).toBeAttached({ timeout: 5000 });
    await input.setInputFiles(path.join(FIXTURES, 'test-image.jpg'));
    await page.waitForFunction((lid) => !!window.__tvApp.imageLayers[lid]?.imgEl, id, { timeout: 5000 });
    await page.waitForTimeout(400);
    const first = await stageFingerprint(page);

    // Replace with a DIFFERENT picture: a solid colour built here, so the two
    // cannot coincidentally sample alike.
    await page.evaluate(async (lid) => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = '#ff00ff';
      g.fillRect(0, 0, 64, 64);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      const url = URL.createObjectURL(blob);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const il = window.__tvApp.imageLayers[lid];
      il.imgEl = img;
      il.imgUrl = url;
      il.imgDisplayName = 'magenta.png';
      window.__tvApp.kickRender?.();
    }, id);
    await page.waitForTimeout(600);

    const second = await stageFingerprint(page);
    expect(second, 'the artboard still shows the previous picture').not.toBe(first);
  });

  test('replacing a photo layer’s video changes what is drawn', async ({ page }) => {
    // The reported case: a layer already holding a video, given a different one.
    const id = await page.evaluate(async () => {
      const a = window.__tvApp;
      const lid = a.addPhotoLayer();
      return lid;
    });

    // Photo layers own `<id>ImgInput`; `<id>FileInput` belongs to the overlay
    // image layers (see mountPhotoLayerPanel vs mountImageLayerPanel).
    const input = page.locator(`#${id}ImgInput`);
    await expect(input).toBeAttached({ timeout: 5000 });
    await input.setInputFiles(path.join(FIXTURES, 'test-video.mp4'));
    await page.waitForFunction((lid) => !!window.__tvApp.photoLayers[lid]?._videoEl, id, { timeout: 10_000 });
    await page.waitForTimeout(800);
    const withVideo = await stageFingerprint(page);

    // Now a still image over the same layer — a different kind of media, which
    // is the swap most likely to leave a stale frame behind.
    await input.setInputFiles(path.join(FIXTURES, 'test-image.jpg'));
    await page.waitForFunction(
      (lid) => !!window.__tvApp.photoLayers[lid]?._imgEl && !window.__tvApp.photoLayers[lid]?._videoEl,
      id,
      { timeout: 10_000 }
    );
    await page.waitForTimeout(800);

    const withImage = await stageFingerprint(page);
    expect(withImage, 'the artboard still shows the video frame').not.toBe(withVideo);
  });
});

// The reported flow exactly: a stock video arriving as a URL through the
// same-origin proxy, replacing a video the layer already holds. That is three
// differences from a file upload — remote source, proxy latency, and an
// outgoing element that is mid-playback — and the report was that the artboard
// kept playing the OLD clip until a reload.
test.describe('Replace media from a proxied URL', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trackvis-help-seen', '1'));
    // Stand in for /pexels/video, serving two visually distinct clips.
    await page.route('**/pexels/video**', (route) => {
      const url = new URL(route.request().url());
      const which = url.searchParams.get('url') || '';
      const file = which.includes('magenta') ? 'test-video-magenta.mp4' : 'test-video.mp4';
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' },
        body: readFileSync(path.join(FIXTURES, file)),
      });
    });
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
  });

  const fingerprint = (page) => page.evaluate(() => {
    const c = document.getElementById('stage');
    const g = c.getContext('2d');
    let acc = '';
    for (let y = 1; y < 8; y++) {
      for (let x = 1; x < 8; x++) {
        const d = g.getImageData(Math.floor(c.width * x / 8), Math.floor(c.height * y / 8), 1, 1).data;
        acc += `${d[0]},${d[1]},${d[2]} `;
      }
    }
    return acc;
  });

  test('a second stock video replaces the first on the artboard', async ({ page }) => {
    const id = await page.evaluate(async () => {
      const a = window.__tvApp;
      const lid = a.addPhotoLayer();
      a.applyLoadedVideo('/pexels/video?url=https%3A%2F%2Fvideos.pexels.com%2Ffirst.mp4', 'Pexels · 1', { layerId: lid, revoke: false });
      return lid;
    });
    await page.waitForFunction(
      (lid) => (window.__tvApp.photoLayers[lid]?._videoEl?.readyState || 0) >= 2,
      id,
      { timeout: 15_000 }
    );
    await page.waitForTimeout(700);
    const first = await fingerprint(page);

    await page.evaluate((lid) => {
      window.__tvApp.applyLoadedVideo('/pexels/video?url=https%3A%2F%2Fvideos.pexels.com%2Fmagenta.mp4', 'Pexels · 2', { layerId: lid, revoke: false });
    }, id);
    await page.waitForFunction(
      (lid) => {
        const v = window.__tvApp.photoLayers[lid]?._videoEl;
        return !!v && (v.currentSrc || '').includes('magenta') && v.readyState >= 2;
      },
      id,
      { timeout: 15_000 }
    );
    await page.waitForTimeout(700);

    const second = await fingerprint(page);
    expect(second, 'the artboard is still showing the first clip').not.toBe(first);
  });
});

// Closer to the reported scene: TWO stacked full-bleed video layers, replacing
// the media on the upper one. The single-layer repro passes, so if the bug is
// real it needs the second layer — either the draw picks the wrong element, or
// the layer below keeps painting over the swap.
test.describe('Replace on a stacked scene', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('trackvis-help-seen', '1'));
    await page.route('**/pexels/video**', (route) => {
      const which = new URL(route.request().url()).searchParams.get('url') || '';
      const file = which.includes('magenta') ? 'test-video-magenta.mp4' : 'test-video.mp4';
      route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' },
        body: readFileSync(path.join(FIXTURES, file)),
      });
    });
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
  });

  const fingerprint = (page) => page.evaluate(() => {
    const c = document.getElementById('stage');
    const g = c.getContext('2d');
    let acc = '';
    for (let y = 1; y < 8; y++) for (let x = 1; x < 8; x++) {
      const d = g.getImageData(Math.floor(c.width * x / 8), Math.floor(c.height * y / 8), 1, 1).data;
      acc += `${d[0]},${d[1]},${d[2]} `;
    }
    return acc;
  });

  test('the upper of two video layers takes its new clip', async ({ page }) => {
    const ids = await page.evaluate(async () => {
      const a = window.__tvApp;
      const lower = a.addPhotoLayer();
      a.applyLoadedVideo('/pexels/video?url=lower.mp4', 'Pexels · lower', { layerId: lower, revoke: false });
      const upper = a.addPhotoLayer();
      a.applyLoadedVideo('/pexels/video?url=upper.mp4', 'Pexels · upper', { layerId: upper, revoke: false });
      return { lower, upper };
    });
    await page.waitForFunction(
      (o) => ['lower', 'upper'].every(k => (window.__tvApp.photoLayers[o[k]]?._videoEl?.readyState || 0) >= 2),
      ids,
      { timeout: 20_000 }
    );
    await page.waitForTimeout(800);
    const before = await fingerprint(page);

    // Replace only the upper layer's clip, exactly as the Pexels pick does.
    await page.evaluate((o) => {
      window.__tvApp.applyLoadedVideo('/pexels/video?url=magenta.mp4', 'Pexels · replaced', { layerId: o.upper, revoke: false });
    }, ids);
    await page.waitForFunction(
      (o) => {
        const v = window.__tvApp.photoLayers[o.upper]?._videoEl;
        return !!v && (v.currentSrc || '').includes('magenta') && v.readyState >= 2;
      },
      ids,
      { timeout: 20_000 }
    );
    await page.waitForTimeout(900);

    expect(await fingerprint(page), 'the upper layer is still showing its old clip').not.toBe(before);
  });
});
