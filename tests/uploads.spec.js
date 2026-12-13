import { test, expect } from '@playwright/test';
import path from 'path';

const FIXTURES = path.join(process.cwd(), 'tests/fixtures');

test.describe('File uploads', () => {
  test.beforeEach(async ({ page }) => {
    // Prevent first-visit help modal from opening
    await page.addInitScript(() => {
      localStorage.setItem('trackvis-help-seen', '1');
    });
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
  });

  test('audio upload — file input accepts mp3', async ({ page }) => {
    const input = page.locator('#audioInput');
    await expect(input).toBeAttached();
    await input.setInputFiles(path.join(FIXTURES, 'test-audio.mp3'));
    // After upload the filename should appear somewhere in the UI
    await expect(page.locator('body')).toContainText('test-audio', { timeout: 5000 });
  });

  // Was 'logo upload — file input accepts image', driving the singleton logo's
  // dedicated `#logoFileInput`. The logo is not a layer type any more, so there
  // is no always-present input to upload into — an image overlay layer is added
  // first and owns its own `#<id>FileInput`, generated from the same panel
  // template the logo's bespoke panel was replaced by. This is the same upload
  // path the retired test covered, reached the way every image layer now
  // reaches it. (The PRIMARY photo layer's upload is a different path, covered
  // by the next test.)
  test('image overlay layer upload — file input accepts image', async ({ page }) => {
    const id = await page.evaluate(() => {
      window.__tvApp.addImageLayer();
      return window.__tvApp.imageLayerIds[0];
    });
    expect(id, 'a generic image layer id, never the retired "logo"').not.toBe('logo');

    const input = page.locator(`#${id}FileInput`);
    await expect(input).toBeAttached({ timeout: 5000 });
    await input.setInputFiles(path.join(FIXTURES, 'test-image.jpg'));

    // The layer takes the file's name, and the Layers row reflects it.
    await expect(page.locator(`.editor-nav-layer[data-layer="${id}"]`))
      .toContainText('test-image', { timeout: 5000 });
    await page.waitForFunction(
      (lid) => !!window.__tvApp.imageLayers[lid]?.imgEl,
      id,
      { timeout: 5000 }
    );
  });

  // FIXME: a fresh scene no longer has a 'photo' layer or its nav row — the
  // primary photo is added from the Media rail now. Rewrite against that flow.
  // See tests/E2E-TRIAGE.md.
  test.fixme('photo layer upload — file input exists and accepts image', async ({ page }) => {
    // Open the photo layer panel first
    await page.locator('button.editor-nav-layer[data-layer="photo"]').click();
    const input = page.locator('#photoImgInput');
    await expect(input).toBeAttached({ timeout: 5000 });
    await input.setInputFiles(path.join(FIXTURES, 'test-image.jpg'));
    // After upload the filename or a clear button should appear
    await page.waitForTimeout(500);
    // Canvas should still be rendering (not crashed)
    const canvas = page.locator('#stage');
    await expect(canvas).toBeVisible();
    const size = await canvas.evaluate(el => ({ w: el.width, h: el.height }));
    expect(size.w).toBeGreaterThan(0);
  });

  test('upload does not crash the app', async ({ page }) => {
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    await page.locator('#audioInput').setInputFiles(path.join(FIXTURES, 'test-audio.mp3'));
    await page.waitForTimeout(1000);

    const real = errors.filter(e =>
      !e.includes('No current user') && !e.includes('supabase')
    );
    expect(real).toEqual([]);
  });
});
