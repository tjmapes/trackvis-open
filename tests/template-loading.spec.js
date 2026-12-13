import { test, expect } from '@playwright/test';

const bootWithTemplate = async (page, templateId) => {
  await page.addInitScript(() => {
    localStorage.setItem('trackvis-help-seen', '1');
  });
  await page.goto(`/?template=${templateId}`);
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('stage-booting'),
    { timeout: 10_000 }
  );
};

test.describe('Template loading', () => {
  test('catalog template loads artwork', async ({ page }) => {
    const errors = [];
    const warnings = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', msg => {
      if (msg.type() === 'warning') warnings.push(msg.text());
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await bootWithTemplate(page, 'album-release');

    // Wait up to 5s for the image to load (it's async after boot)
    await page.waitForFunction(
      () => window.__tvApp?.hasImage === true,
      { timeout: 8_000 }
    );

    const state = await page.evaluate(() => ({
      hasImage: window.__tvApp?.hasImage,
      bgImageSet: !!window.__tvApp?.photoLayers?.photo?._imgEl,
      photoLayerIds: window.__tvApp?.photoLayerIds,
    }));

    const relevantWarnings = warnings.filter(w =>
      w.includes('Template album art') ||
      w.includes('[settings] applySettingsObject') ||
      w.includes('Template') ||
      w.includes('failed')
    );

    console.log('State:', JSON.stringify(state));
    console.log('Relevant warnings:', JSON.stringify(relevantWarnings));

    expect(relevantWarnings, 'No template load warnings/errors').toEqual([]);
    expect(state.hasImage, 'hasImage should be true after template load').toBe(true);
    expect(state.bgImageSet, 'photo._imgEl should be set').toBe(true);

    const realErrors = errors.filter(e => !e.includes('supabase') && !e.includes('No current user'));
    expect(realErrors, 'No JS errors during template load').toEqual([]);
  });

  test('template settings apply correctly (ratio, wave color, layer order)', async ({ page }) => {
    await bootWithTemplate(page, 'album-release');

    await page.waitForFunction(
      () => window.__tvApp?.hasImage === true,
      { timeout: 8_000 }
    );

    const state = await page.evaluate(() => ({
      currentRatio: window.__tvApp?.currentRatio,
      waveColor: window.__tvApp?.waveColor,
      layerOrder: window.__tvApp?.layerOrder,
    }));

    expect(state.currentRatio, 'ratio applied from template').toBe('story');
    expect(state.waveColor, 'wave color applied from template').toBe('#f8e471');
    expect(state.layerOrder, 'layer order has wave and photo').toEqual(
      expect.arrayContaining(['wave', 'photo'])
    );
  });
});
