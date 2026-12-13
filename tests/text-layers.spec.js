import { test, expect } from '@playwright/test';

// A fresh scene now starts EMPTY (just the waveform) — text1/text2/text3 are no
// longer default layers. A text layer gets a generated id (`text_<timestamp>`),
// not `text1`, and adding one opens its settings panel automatically, so
// `#<id>Input` / `#<id>Size` / `#<id>SizeVal` are live immediately.

const boot = async (page) => {
  await page.addInitScript(() => localStorage.setItem('trackvis-help-seen', '1'));
  await page.goto('/');
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('stage-booting'),
    { timeout: 10_000 }
  );
};

/**
 * Add one text layer and return its generated id. Uses the app API — the
 * delegated click handler on the Text-library panel binds lazily, which makes
 * driving it from a cold panel racy; the preset-card UI path has its own test
 * below.
 */
const addTextLayer = async (page) => {
  return page.evaluate(async () => {
    const app = window.__tvApp;
    const before = new Set(app.layerIds);
    app.addTextLayer();
    await new Promise((r) => setTimeout(r, 150));
    return app.layerIds.find((id) => !before.has(id));
  });
};

test.describe('Text layers', () => {
  test.beforeEach(async ({ page }) => { await boot(page); });

  test('a fresh scene has no text layers until one is added', async ({ page }) => {
    expect(await page.evaluate(() => window.__tvApp.layerIds)).toEqual([]);
    const id = await addTextLayer(page);
    expect(await page.evaluate(() => window.__tvApp.layerIds)).toEqual([id]);
    await expect(page.locator(`#${id}Input`)).toBeAttached();
  });

  test('typing in the text input updates the value', async ({ page }) => {
    const id = await addTextLayer(page);
    const input = page.locator(`#${id}Input`);
    await expect(input).toBeVisible({ timeout: 5000 });
    await input.fill('Hello TrackVis');
    await expect(input).toHaveValue('Hello TrackVis');
  });

  test('size slider and number input stay in sync', async ({ page }) => {
    const id = await addTextLayer(page);
    const slider = page.locator(`#${id}Size`);
    const numInput = page.locator(`#${id}SizeVal`);
    await expect(slider).toBeVisible({ timeout: 5000 });
    await expect(numInput).toBeVisible();

    await slider.fill('100');
    await slider.dispatchEvent('input');
    await expect(numInput).toHaveValue('100');
  });

  test('size number input accepts values beyond the slider max', async ({ page }) => {
    const id = await addTextLayer(page);
    const numInput = page.locator(`#${id}SizeVal`);
    await expect(numInput).toBeVisible({ timeout: 5000 });
    await numInput.fill('800');
    await numInput.dispatchEvent('input');
    await expect(numInput).toHaveValue('800');
    const sliderVal = await page.locator(`#${id}Size`).inputValue();
    expect(parseInt(sliderVal)).toBeLessThanOrEqual(400);
  });

  test('the Text rail preset cards add a layer', async ({ page }) => {
    await page.locator('#railText').click();
    const card = page.locator('.text-preset-card').first();
    await expect(card).toBeVisible();
    // The panel's click handler binds lazily after the cards render; retry the
    // click until a layer actually appears.
    await expect(async () => {
      await card.click();
      expect(await page.evaluate(() => window.__tvApp.layerIds.length)).toBeGreaterThan(0);
    }).toPass({ timeout: 5000 });
  });
});
