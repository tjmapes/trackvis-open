import { test, expect } from '@playwright/test';

test.describe('Smoke — app loads', () => {
  const errors = [];

  test.beforeEach(async ({ page }) => {
    errors.length = 0;
    page.on('pageerror', err => errors.push(err.message));
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.goto('/');
    // Wait for the app to boot (stage-booting class is removed on ready)
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
  });

  test('no JS errors on load', async () => {
    // Filter out known external noise (Supabase auth state = no session, etc.)
    const real = errors.filter(e =>
      !e.includes('No current user') &&
      !e.includes('supabase') &&
      !e.includes('favicon')
    );
    expect(real).toEqual([]);
  });

  test('canvas is present and sized', async ({ page }) => {
    const canvas = page.locator('#stage');
    await expect(canvas).toBeVisible();
    const size = await canvas.evaluate(el => ({ w: el.width, h: el.height }));
    expect(size.w).toBeGreaterThan(0);
    expect(size.h).toBeGreaterThan(0);
  });

  test('nav buttons render', async ({ page }) => {
    await expect(page.locator('#navPreviewBtn')).toBeVisible();
    await expect(page.locator('#navDownloadBtn')).toBeVisible();
  });

  test('/health returns ok', async ({ request }) => {
    const res = await request.get('/health');
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.ffmpeg).toBe(true);
  });
});
