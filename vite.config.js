import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';

// Build stamp shown in the console on boot (`TrackVis build …`) and anywhere
// APP_BUILD is surfaced. It was a hand-edited string that went stale for months.
// Now it is: the build's UTC timestamp plus the short commit SHA when one is
// available.
//
//  - Docker build: no .git in the build context; pass GIT_COMMIT as a build
//    arg if you want the SHA (see Dockerfile).
//  - Local `npm run build` / `npm run dev`: read it straight from git.
const BUILD_STAMP = (() => {
  let sha = (process.env.GIT_COMMIT || '').slice(0, 7);
  if (!sha) {
    try { sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no git — timestamp only */ }
  }
  const ts = new Date().toISOString().slice(0, 16).replace('T', ' ');
  return sha ? `${ts}Z ${sha}` : `${ts}Z`;
})();

export default defineConfig({
  root: 'public',
  define: {
    __APP_BUILD__: JSON.stringify(BUILD_STAMP),
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/convert': 'http://localhost:3000',
      // NOTE: these keys are REGEXES, anchored with (/|$) on purpose.
      // A plain '/icons' prefix also matches '/icons.js' — so six real modules
      // in public/ were being proxied to Express and served as raw files
      // instead of being transformed by Vite. Relative imports survive that;
      // BARE ones do not, which is why export-pipeline.js (import 'mp4-muxer')
      // was the only one to break.
      '/templates': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
      '^/telemetry(/|$)': 'http://localhost:3000',
      '^/pexels(/|$)': 'http://localhost:3000',
      '^/lottie(/|$)': 'http://localhost:3000',
      '/changelog.json': 'http://localhost:3000',
      '^/icons(/|$)': 'http://localhost:3000',
      '/masks': 'http://localhost:3000',
      '^/elements(/|$)': 'http://localhost:3000',
      '/favicon.ico': 'http://localhost:3000',
      '/source': 'http://localhost:3000',
      '/feedback': 'http://localhost:3000',
    },
  },
});
