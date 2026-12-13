import { test, expect } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { fingerprintFn, diffFingerprints } from './helpers/scene-fingerprint.js';

// Does a template still look like itself after a browser refresh?
//
// template-determinism.spec.js already asks "does a template look the same
// whatever preceded it", by applying templates in-page. It never RELOADS —
// and reload is its own restore path (localStorage -> applySettingsObject ->
// the media resolver), separate from the apply path, with its own ways to go
// wrong. That gap is exactly what shipped as the reported bug: a template
// applied cleanly, then came back as a different scene on every refresh,
// because the primary background was carried forward from whatever the
// browser had before and nothing authoritatively cleared it.
//
// The owner's requirement, verbatim: "if someone refreshes the browser, they
// DO NOT CHANGE." This encodes that as a fact that can be re-checked, instead
// of an opinion someone has to re-earn by hand after every change.
//
// Read-only and self-contained: it drives the app through public URLs only,
// against `npm run dev:test`. Nothing here is served to users.

const LOG = '/tmp/reload-sweep.txt';
const log = (line) => { try { appendFileSync(LOG, line + '\n'); } catch (_) {} };

async function bootReady(page) {
  await page.waitForFunction(
    () => !document.documentElement.classList.contains('stage-booting')
      && typeof window.__tvApp?.applyTemplateFromCatalog === 'function',
    { timeout: 30_000 },
  );
}

// Assets resolve after boot returns, so the fingerprint must see the SETTLED
// scene. A fixed timeout cannot do that job: the heaviest templates took ~9s
// where most took ~3s, and every one of them reported a phantom `image`
// change simply because an overlay had decoded on one capture and not the
// other. Wait for the actual condition instead — every layer that declares
// media has media — and only fall back to a deadline so a genuinely broken
// asset costs that template rather than hanging the run.
async function settled(page) {
  await page.waitForFunction(() => {
    const tv = window.__tvApp;
    if (!tv) return false;
    const ready = (el) => !!el && ((el.naturalWidth || el.videoWidth || 0) > 0);
    for (const id of tv.imageLayerIds || []) {
      const l = tv.imageLayers?.[id];
      if (!l || l.isLottie) continue;
      // Declares a picture but hasn't got one yet.
      if ((l.imgUrl || l.assetUrl) && !ready(l.imgEl)) return false;
    }
    for (const id of tv.photoLayerIds || []) {
      const l = tv.photoLayers?.[id];
      if (!l) continue;
      // Wait for the media the layer DECLARES, not just any media. A video
      // layer also ships a poster as its _templateAsset, and the poster can
      // land first — so "has some media" is satisfied by the still while the
      // video is still loading, and the fingerprint catches a frame that
      // never survives. Settled means: a video layer has its video.
      if (l.bgVideoUrl && !l.bgVideoUrl.startsWith('blob:')) {
        if (!l._videoEl) return false;
        continue;
      }
      if (l.iconFile && !ready(l._imgEl)) return false;
      if (l._templateAsset && !ready(l._imgEl)) return false;
    }
    return true;
  }, { timeout: 15_000 }).catch(() => {});
  // A short tail so anything applied in the same tick as the last decode is in.
  await page.waitForTimeout(400);
}

test.describe('template reload stability', () => {
  test.setTimeout(20 * 60_000);

  // @slow — boots the app twice per template. Minutes, not seconds. Excluded
  // from the PR gate by playwright.config.js's grep; run with E2E_ALL=1.
  test('every template survives a refresh unchanged @slow', async ({ page }) => {
    await page.goto('/');
    await bootReady(page);

    const ids = await page.evaluate(async () => {
      const d = await (await fetch('/templates/index.json', { cache: 'no-store' })).json();
      return (d.templates || d).map((t) => t.id);
    });
    expect(ids.length).toBeGreaterThan(0);

    writeFileSync(LOG, `reload sweep over ${ids.length} templates\n`);
    const failures = [];

    for (const id of ids) {
      const t0 = Date.now();

      // Apply through the URL param — the same applyTemplateFromCatalog path a
      // picker click takes, and it persists, which is what a refresh restores.
      await page.goto(`/?template=${encodeURIComponent(id)}`);
      await bootReady(page);
      await settled(page);
      const applied = await page.evaluate(fingerprintFn);

      // The refresh. No param: this is the restore path, not the apply path.
      await page.goto('/');
      await bootReady(page);
      await settled(page);
      const restored = await page.evaluate(fingerprintFn);

      const diffs = diffFingerprints(applied, restored, 'applied ', 'reloaded');
      if (diffs.length) {
        failures.push(`\n${id}\n    ${diffs.join('\n    ').slice(0, 1500)}`);
        log(`${id}  CHANGED ON RELOAD: ${diffs.map((d) => d.split(':')[0]).join(', ')}  (${Date.now() - t0}ms)`);
      } else {
        log(`${id}  ok  (${Date.now() - t0}ms)`);
      }
    }

    expect(failures.join(''), `${failures.length} template(s) changed after a refresh:`).toBe('');
  });
});
