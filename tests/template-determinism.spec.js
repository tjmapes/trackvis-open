import { test, expect } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';

// Playwright captures process.stdout, so progress goes to a file. Without it a
// long sweep is indistinguishable from a hung one — which cost real time.
const LOG = '/tmp/sweep-progress.txt';
const log = (line) => { try { appendFileSync(LOG, line + '\n'); } catch (_) {} };

// Does a template look the same regardless of which template preceded it?
//
// Every template bug this project has had was the same shape: apply is a
// PARTIAL overwrite, so whatever a template does not explicitly declare it
// inherits from the scene before it. Three carriers were found by hand, each
// only after a user noticed a wrong-looking artboard:
//
//   layer images   a previous template's photo stayed as the background
//   text layers    "KATE" and "GIGGLE FACTORY" sat on top of Lighthouse
//   derived frames Cyberspace drew its square photo full-bleed
//
// Finding those by eye does not scale, and "are the templates solid?" is not
// answerable by opinion. This applies every template after two DIFFERENT
// predecessors and compares a fingerprint of the result. Any difference means
// something carried over.
//
// The fingerprint deliberately covers more than the three known carriers —
// masks, fx, colours, logo, wave — because the point is to catch the NEXT one
// without waiting for a report.

const PREDECESSORS = ['space', 'lofi'];

/** Everything about a scene that a template is supposed to fully determine. */
function fingerprintFn() {
  const tv = window.__tvApp;
  const r3 = (n) => (typeof n === 'number' ? Number(n.toFixed(3)) : n ?? null);
  const file = (u) => (u || '').split('/').pop().split('?')[0] || null;
  const photo = (tv.photoLayerIds || []).map((id) => {
    const l = tv.photoLayers?.[id] || {};
    const f = l.frame || {};
    return {
      id,
      frame: f.w == null ? null : [r3(f.x), r3(f.y), r3(f.w), r3(f.h)],
      img: file(l._imgEl?.src),
      video: file(l.bgVideoUrl),
      visible: l.visible !== false,
      opacity: r3(l.opacity),
      maskShape: l.maskShape ?? null,
      fx: l.fx?.effect ?? null,
      motion: l.motion ?? l.imgMotion ?? null,
    };
  });
  const text = (tv.layerIds || []).map((id) => {
    const t = tv.textLayers?.[id] || {};
    return { id, text: t.text ?? null, visible: t.visible !== false, fx: t.fx?.effect ?? null };
  });
  return {
    photo, text,
    imageLayerIds: [...(tv.imageLayerIds || [])],
    layerOrder: [...(tv.layerOrder || [])],
    ratio: tv.currentRatio ?? null,
    bgColor: tv.bgColor ?? null,
    logo: { img: file(tv.logo?.imgEl?.src), visible: tv.logo?.visible !== false },
  };
}

async function apply(page, id) {
  // A template whose assets never resolve must cost that template, not the run.
  await page.evaluate(async (tid) => {
    await Promise.race([
      window.__tvApp.applyTemplateFromCatalog(tid, { persist: false, skipAudio: true }),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
  }, id);
  // Assets resolve after the call returns; the fingerprint must see the settled
  // scene, not one still filling in.
  await page.waitForTimeout(900);
}

test.describe('template determinism', () => {
  // 27 templates x 2 predecessors x 2 applies, each with a settle wait.
  test.setTimeout(15 * 60_000);

  // @slow — sweeps every template twice; minutes, not seconds. Excluded from
  // the PR gate (playwright.config.js grep), run with E2E_ALL=1.
  test('every template renders the same whatever preceded it @slow', async ({ page }) => {
    const failures = [];
    await page.goto('/');
    // The boot class clearing is not enough — the bridge is assigned later.
    await page.waitForFunction(
      () => !document.documentElement.classList.contains('stage-booting')
        && typeof window.__tvApp?.applyTemplateFromCatalog === 'function',
      { timeout: 30_000 },
    );

    const ids = await page.evaluate(async () => {
      const d = await (await fetch('/templates/index.json', { cache: 'no-store' })).json();
      return (d.templates || d).map((t) => t.id);
    });
    expect(ids.length).toBeGreaterThan(0);

    writeFileSync(LOG, `sweeping ${ids.length} templates\n`);
    for (const id of ids) {
      const t0 = Date.now();
      const seen = [];
      for (const before of PREDECESSORS) {
        await apply(page, before);
        await apply(page, id);
        seen.push(await page.evaluate(fingerprintFn));
      }
      const [a, b] = seen;
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        // Report the FIELD that differs, not two blobs of JSON — the whole
        // point is to name the carrier.
        const diffs = [];
        for (const key of Object.keys(a)) {
          if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) {
            diffs.push(`${key}: after ${PREDECESSORS[0]} ${JSON.stringify(a[key])}`
              + ` vs after ${PREDECESSORS[1]} ${JSON.stringify(b[key])}`);
          }
        }
        failures.push(`\n${id}\n  ${diffs.join('\n  ').slice(0, 1200)}`);
        log(`${id}  CARRIES OVER: ${diffs.map((d) => d.split(':')[0]).join(', ')}  (${Date.now()-t0}ms)`);
      } else {
        log(`${id}  ok  (${Date.now()-t0}ms)`);
      }
    }

    expect(failures.join(''), `${failures.length} template(s) depend on what preceded them:`)
      .toBe('');
  });
});
