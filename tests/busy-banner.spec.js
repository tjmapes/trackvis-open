import { test, expect } from '@playwright/test';

// The busy banner must appear ONLY when the server reports load (queued jobs or
// all FFmpeg slots full), and stay hidden otherwise. It's the floodgate
// heads-up, so verify both states.
test.describe('Busy banner', () => {
  test('stays hidden when the server is idle', async ({ page }) => {
    await page.route('**/health', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, queue: 0, activeConverts: 0, maxConcurrent: 2 }),
      })
    );
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
    // Give the on-load health check a beat to run.
    await page.waitForTimeout(500);
    await expect(page.locator('#busyBanner')).toBeHidden();
  });

  test('appears when jobs are queued', async ({ page }) => {
    await page.route('**/health', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, queue: 3, activeConverts: 2, maxConcurrent: 2 }),
      })
    );
    await page.goto('/');
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting'),
      { timeout: 10_000 }
    );
    await expect(page.locator('#busyBanner')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#busyBanner')).toContainText('High demand');
    // The pulsing orange indicator is present.
    await expect(page.locator('#busyBanner .busy-dot')).toBeVisible();
  });
});
