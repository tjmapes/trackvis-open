#!/usr/bin/env node
/**
 * Optional: capture static scene thumbnails for marketing/SEO.
 * Does NOT touch album-art files — outputs to public/templates/assets/scenes/.
 *
 * Waits until the preview clip is near its end, then exports the native canvas.
 * Usage:
 *   node scripts/capture-template-posters.mjs [baseUrl]           — skip existing
 *   node scripts/capture-template-posters.mjs [baseUrl] --force   — recapture all
 *   node scripts/capture-template-posters.mjs [baseUrl] edm jazz  — recapture named IDs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const baseUrl = (args.find(a => a.startsWith('http')) || 'http://localhost:3000');
const normalizedBaseUrl = baseUrl.replace(/\/$/, '');
const forceAll = args.includes('--force');
const forceIds = new Set(args.filter(a => !a.startsWith('http') && !a.startsWith('--')));
const assetsDir = path.join(root, 'public/templates/assets/scenes');

const manifestRes = await fetch(`${normalizedBaseUrl}/templates/index.json`);
if (!manifestRes.ok) {
  throw new Error(`Could not load template manifest from ${baseUrl}: ${manifestRes.status}`);
}
const manifest = await manifestRes.json();
const templates = manifest.templates || [];
const previewAudio = manifest.previewAudio || '/templates/assets/demo-loop.mp3';
const previewStart = Number(manifest.previewStart) || 0;
const previewDuration = Number(manifest.previewDuration) || 30;
const chromePath = process.env.CHROME_PATH || (
  process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : ''
);

if (!templates.length) {
  console.error('No templates in manifest.');
  process.exit(1);
}

await fs.mkdir(assetsDir, { recursive: true });

async function launchBrowser() {
  try {
    return await chromium.launch();
  } catch (err) {
    if (!chromePath) throw err;
    try {
      await fs.access(chromePath);
      return await chromium.launch({ executablePath: chromePath });
    } catch (_) {
      throw err;
    }
  }
}

const browser = await launchBrowser();
const page = await browser.newPage({
  viewport: { width: 405, height: 720 },
  deviceScaleFactor: 1,
});

for (const tpl of templates) {
  const jpegPath = path.join(assetsDir, `${tpl.id}.jpg`);
  const force = forceAll || forceIds.has(tpl.id);
  if (!force) {
    try {
      await fs.access(jpegPath);
      console.log(`Skipping ${tpl.id} — poster already exists`);
      continue;
    } catch (_) { /* doesn't exist, proceed */ }
  }

  const url = `${normalizedBaseUrl}/index.html?embed=1&template=${encodeURIComponent(tpl.id)}&snapshot=1`;
  console.log(`Capturing ${tpl.id} at clip end…`);

  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('stage-booting'),
    null,
    { timeout: 60000 },
  );

  const dataUrl = await page.evaluate(async ({ audioUrl, startSec, durationSec }) => {
    if (typeof window.__trackvisCaptureScene !== 'function') {
      throw new Error('Snapshot API missing — reload index.html with snapshot support');
    }

    return window.__trackvisCaptureScene({ audioUrl, startSec, durationSec });
  }, {
    audioUrl: previewAudio,
    startSec: previewStart,
    durationSec: previewDuration,
  });

  const base64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
  await fs.writeFile(jpegPath, Buffer.from(base64, 'base64'));

  try {
    await execFileAsync('cwebp', ['-q', '86', jpegPath, '-o', path.join(assetsDir, `${tpl.id}.webp`)]);
  } catch (_) {
    console.warn(`  WebP conversion skipped for ${tpl.id}`);
  }

  console.log(`  → public/templates/assets/scenes/${tpl.id}.jpg`);
}

await browser.close();
console.log('Done. /templates/index.json will use generated scene posters automatically.');
