const { defineConfig } = require('@playwright/test');

const CI = !!process.env.CI;

module.exports = defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.js',
  timeout: 30_000,
  retries: CI ? 1 : 0,
  // The slow specs (template-determinism especially) are a nightly concern,
  // not a PR gate. `npm run test:e2e` runs the fast tier; add `--grep @slow`
  // or drop the grep to run everything.
  grep: process.env.E2E_ALL ? undefined : /^(?!.*@slow)/,
  use: {
    // Vite dev server, NOT the Express port. server.js serves dist/ whenever a
    // build exists, so pointing at :3000 silently tests whatever was last
    // built. Vite serves public/ directly and proxies API calls through to
    // Express, so this tests what's actually on disk.
    baseURL: 'http://localhost:5173',
    headless: true,
    viewport: { width: 1280, height: 800 },
  },
  webServer: {
    // reuseExistingServer is OFF so a stale/differently-configured dev
    // server can never be silently reused
    // (that trap wasted a full triage cycle — the suite ran against a
    // 16-hour-old server).
    command: 'npm run dev:test',
    url: 'http://localhost:5173',
    reuseExistingServer: false,
    timeout: 60_000,
  },
  reporter: [['list'], ['html', { open: 'never' }]],
});
