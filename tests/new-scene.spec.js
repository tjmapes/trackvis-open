import { test, expect } from '@playwright/test';
import path from 'path';

const FIXTURES = path.join(process.cwd(), 'tests/fixtures');

const boot = async (page) => {
  await page.addInitScript(() => {
    localStorage.setItem('trackvis-help-seen', '1');
  });
  await page.goto('/');
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('stage-booting'),
    { timeout: 10_000 }
  );
};

const confirmNewScene = async (page) => {
  await page.locator('#resetLayoutBtn').click();
  await page.locator('#newSceneConfirmBtn').click();
  await page.waitForTimeout(300);
};

test.describe('New scene', () => {
  // FIXME: `#dropHintImgInput` (the empty-state upload button) no longer
  // exists — the primary photo is added from the Media rail now. The
  // evicted-photoLayerIds recovery this guards is still worth a test; rewrite
  // against the Media-rail add flow. See tests/E2E-TRIAGE.md.
  test.fixme('photo upload renders after New Scene (evicted photoLayerIds)', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await boot(page);

    // Simulate the stale-save state: photoLayerIds:[] in localStorage
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('trackvis-settings') || '{}');
      raw.photoLayerIds = [];
      raw.layerOrder = ['wave'];
      localStorage.setItem('trackvis-settings', JSON.stringify(raw));
    });
    await page.reload();
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    // Upload a photo via the drop-hint empty-state button
    await page.locator('#dropHintImgInput').setInputFiles(path.join(FIXTURES, 'test-image.jpg'));
    await page.waitForTimeout(500);

    const state = await page.evaluate(() => {
      const app = window.__tvApp;
      return {
        hasImage: app.hasImage,
        photoInLayerIds: app.photoLayerIds.includes('photo'),
        photoInLayerOrder: app.layerOrder.includes('photo'),
        imgElSet: !!app.photoLayers?.photo?._imgEl,
      };
    });

    expect(errors.filter(e => !e.includes('supabase') && !e.includes('No current user'))).toEqual([]);
    expect(state.hasImage, 'hasImage true after upload').toBe(true);
    expect(state.imgElSet, 'photo._imgEl set').toBe(true);
    expect(state.photoInLayerIds, 'photo in photoLayerIds').toBe(true);
    expect(state.photoInLayerOrder, 'photo in layerOrder').toBe(true);
  });

  test('logo does not reappear after New Scene on reload', async ({ page }) => {
    await boot(page);
    await confirmNewScene(page);

    // Save state reflects the new scene (no logo in order)
    const savedOrder = await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem('trackvis-settings') || '{}');
      return raw.layerOrder || [];
    });
    expect(savedOrder, 'logo not in saved layerOrder').not.toContain('logo');

    // Reload and confirm logo stays absent from the layer order
    await page.reload();
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const orderAfterReload = await page.evaluate(() => window.__tvApp?.layerOrder || []);
    expect(orderAfterReload, 'logo absent from layerOrder after reload').not.toContain('logo');

    const logoRow = page.locator('.editor-nav-layer[data-layer="logo"]');
    await expect(logoRow, 'logo not in elements panel').toHaveCount(0);
  });

  // Was 'logo appears in elements panel only when a logo is uploaded'. The
  // singleton logo — and the `[data-layer="logo"]` row it owned — is gone, so
  // the behaviour worth guarding is the generic one it was a special case of:
  // an image layer shows up in the Layers list only once it has been added, and
  // it comes back after a reload with its picture intact.
  test('an image layer appears in the layers list only once added, and survives reload', async ({ page }) => {
    await boot(page);
    await confirmNewScene(page);

    // A new scene has no image overlay layers at all.
    await expect(page.locator('.editor-nav-layer[data-layer^="img_"]')).toHaveCount(0);
    expect(await page.evaluate(() => window.__tvApp.imageLayerIds)).toEqual([]);

    const id = await page.evaluate(() => {
      window.__tvApp.addImageLayer();
      return window.__tvApp.imageLayerIds[0];
    });
    expect(id, 'a generic id, not the retired "logo" singleton').not.toBe('logo');

    await page.locator(`#${id}FileInput`).setInputFiles(path.join(FIXTURES, 'test-image.jpg'));

    // The row appears, carrying the uploaded file's name.
    await expect(page.locator(`.editor-nav-layer[data-layer="${id}"]`))
      .toContainText('test-image', { timeout: 5000 });

    // Wait for the throttled save to actually land the layer before reloading —
    // reading localStorage straight after a mutation races the throttle.
    await page.waitForFunction(
      (lid) => {
        const raw = JSON.parse(localStorage.getItem('trackvis-settings') || '{}');
        return (raw.imageLayerIds || []).includes(lid);
      },
      id,
      { timeout: 10_000 }
    );

    await page.reload();
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );

    const after = await page.evaluate((lid) => ({
      ids: window.__tvApp.imageLayerIds,
      order: window.__tvApp.layerOrder,
      name: window.__tvApp.imageLayers[lid]?.imgDisplayName,
    }), id);
    expect(after.ids, 'the image layer survives reload').toContain(id);
    expect(after.order, 'and keeps its slot in the stack').toContain(id);
    expect(after.name, 'and keeps the uploaded file name').toBe('test-image');
    expect(after.order, 'nothing named "logo" comes back').not.toContain('logo');

    // NOT asserted: that the BITMAP comes back. A hand-uploaded image overlay
    // layer never writes its blob to the `img-<id>` session record — the change
    // handler only sets `layer._imgBlob` and saves a `blob:` URL that is dead on
    // the next load. Verified identical at 5903889 (pre-logo-decouple), so this
    // is a long-standing gap in the generic image-layer upload path, not
    // something this plan introduced. It went unnoticed because the ONE overlay
    // people actually uploaded was the logo, which had bespoke persistence
    // (`trackvis-logo` + `img-logo`). Migrated logos still keep their picture —
    // adoptLogoMedia re-keys the bitmap to `img-<newId>`, covered by
    // logo-migration.spec.js. Worth its own fix; deliberately not asserted here
    // so this test does not encode a bug as expected behaviour.
  });

  // FIXME: the Wave panel opens from the Waveform rail (#railWaveform) now, not
  // by clicking a nav-layer row, and #waveStyleSelect is a custom-styled
  // control that needs the panel active first. Rewrite the open sequence.
  // See tests/E2E-TRIAGE.md.
  test.fixme('steps waveform does not crash', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await boot(page);

    // Open the Wave layer panel then select Steps
    await page.locator('.editor-nav-layer[data-layer="wave"]').click();
    await page.locator('#waveStyleSelect').selectOption('steps');
    await page.waitForTimeout(600);

    const real = errors.filter(e =>
      !e.includes('supabase') && !e.includes('No current user') && !e.includes('favicon')
    );
    expect(real, 'no errors with steps waveform').toEqual([]);
  });

  test('New Scene clears text layers and keeps wave', async ({ page }) => {
    await boot(page);
    await confirmNewScene(page);

    const state = await page.evaluate(() => {
      const app = window.__tvApp;
      return {
        layerIds: app.layerIds,
        layerOrder: app.layerOrder,
      };
    });
    expect(state.layerIds, 'all text layers removed').toEqual([]);
    expect(state.layerOrder, 'layerOrder has wave').toContain('wave');
    expect(state.layerOrder, 'layerOrder has photo').toContain('photo');
    expect(state.layerOrder, 'no text layers in order').not.toContain('text1');
  });
});
