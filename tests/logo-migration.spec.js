import { test, expect } from '@playwright/test';

// Data-safety guard for the logo→image-layer decouple. A legacy saved scene stores
// the logo as flat logoX/logoY/logoWidth/logoRotation/logoAnimate/logoVisible fields.
// Loading such a scene must (a) not throw / wipe the scene, and (b) silently convert
// those flat fields into an ORDINARY image-overlay layer under a fresh generic id.
// The logo is no longer a concept: nothing may be left addressable as 'logo'.

// `__tvApp` alone is not enough: it is assigned while the module evaluates,
// BEFORE the async boot restores the saved scene. Reading state at that point
// measures an empty editor. revealStage() drops `stage-booting`, and that is the
// first moment the restore is complete.
const BOOTED = () => !!window.__tvApp
  && !document.documentElement.classList.contains('stage-booting');

// A 2x2 red PNG, in the `{ dataUrl }` shape saveLogoToStorage wrote.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';

/** Wait for the migrated layer's picture to finish decoding. */
const HAS_MEDIA = () => {
  const app = window.__tvApp;
  const id = app?.imageLayerIds?.[0];
  return !!(id && app.imageLayers[id]?.imgEl);
};

/** What the migrated layer ended up pointing at, and whether the copy landed. */
function readMigratedMedia(page) {
  return page.evaluate(async () => {
    const app = window.__tvApp;
    const id = app.imageLayerIds[0];
    const layer = app.imageLayers[id];
    const rec = await new Promise(resolve => {
      const req = indexedDB.open('trackvis-session', 2);
      req.onsuccess = e => {
        const tx = e.target.result.transaction('media', 'readonly');
        tx.objectStore('media').get(`img-${id}`).onsuccess = ev => resolve(ev.target.result);
      };
      req.onerror = () => resolve(null);
    });
    return {
      blobUrl: (layer.imgUrl || '').startsWith('blob:'),
      width: layer.imgEl?.naturalWidth,
      rekeyed: !!rec?.blob,
    };
  });
}

/**
 * Build a legacy-shaped settings blob out of the live scene, then arm it to be
 * written back at the START of the next document.
 *
 * addInitScript, not a plain localStorage write: the app saves on its way out of
 * the page, which silently overwrote a blob seeded before the reload — the scene
 * that came back was the app's own, and every assertion below was measuring
 * nothing. The seed self-disables so a SECOND reload loads what the app saved.
 */
async function seedLegacyLogoScene(page) {
  // A first-ever boot strips the starter text layers, so make one — the scene
  // needs something in it to prove the restore didn't wipe it.
  const textId = await page.evaluate(() => {
    const app = window.__tvApp;
    if (!app.layerIds.length) app.addTextLayer();
    app.saveSettings();
    return app.layerIds[0];
  });
  // saveSettings is throttled, so the blob catches up a beat later.
  await page.waitForFunction(
    tid => !!JSON.parse(localStorage.getItem('trackvis-settings') || '{}').textLayers?.[tid],
    textId,
    { timeout: 5_000 }
  );
  const json = await page.evaluate((tid) => {
    const raw = JSON.parse(localStorage.getItem('trackvis-settings'));
    // Written into the BLOB, not the live model: a freshly added text layer has
    // UI syncs still in flight that push the panel's value back over a direct
    // model write.
    raw.textLayers[tid].text = 'MIGRATE OK';
    Object.assign(raw, {
      logoX: 0.33, logoY: 0.71, logoWidth: 0.55, logoRotation: 12,
      logoAnimate: true, logoVisible: false, logoAnimStyle: 'zoom',
    });
    // A pre-merge save has the flat keys and NO imageLayers.logo, and lists the
    // logo in the order — so the migrated layer has a stack slot to inherit.
    raw.layerOrder = [tid, 'logo', 'wave', 'photo'];
    if (raw.imageLayers) delete raw.imageLayers.logo;
    return JSON.stringify(raw);
  }, textId);
  await page.addInitScript(blob => {
    if (localStorage.getItem('tv-legacy-seeded')) return;
    localStorage.setItem('trackvis-settings', blob);
    localStorage.setItem('tv-legacy-seeded', '1');
  }, json);
  return textId;
}

test.describe('Logo migration (legacy scene → ordinary image layer)', () => {
  test('legacy flat logo fields become a generic image layer, and no logo survives', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(BOOTED, { timeout: 10_000 });

    const textId = await seedLegacyLogoScene(page);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });

    const state = await page.evaluate((tid) => {
      const app = window.__tvApp;
      // Identify the migrated layer by its distinctive position, not by id —
      // the id is minted at load time and is deliberately unpredictable.
      const id = app.imageLayerIds.find(lid => Math.abs(app.imageLayers[lid]?.x - 0.33) < 1e-6);
      const layer = id ? app.imageLayers[id] : null;
      return {
        id,
        layer: layer && {
          x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation,
          introAnimate: layer.introAnimate, visible: layer.visible,
          introAnimStyle: layer.introAnimStyle, anchorY: layer.anchorY,
        },
        hasLogoKey: 'logo' in app.imageLayers,
        logoInOrder: app.layerOrder.includes('logo'),
        order: app.layerOrder,
        text: app.textLayers[tid]?.text,
      };
    }, textId);

    expect(errors, `no page errors on legacy load: ${errors}`).toEqual([]);
    expect(state.text, 'text scene preserved (not wiped)').toBe('MIGRATE OK');

    // The logo concept is gone.
    expect(state.hasLogoKey, "imageLayers must not keep a 'logo' key").toBe(false);
    expect(state.logoInOrder, "layerOrder must not keep a 'logo' entry").toBe(false);

    // …and its data landed on an ordinary image layer instead.
    expect(state.id, 'a generic image layer was created for the old logo').toMatch(/^img_\d+$/);
    expect(state.layer.x).toBeCloseTo(0.33, 5);
    expect(state.layer.y).toBeCloseTo(0.71, 5);
    expect(state.layer.scale).toBeCloseTo(0.55, 5); // logoWidth → scale
    expect(state.layer.rotation).toBe(12);
    expect(state.layer.introAnimate).toBe(true);    // logoAnimate → introAnimate
    expect(state.layer.visible).toBe(false);        // logoVisible → visible
    expect(state.layer.introAnimStyle).toBe('zoom');
    // Carried over, NOT recomputed: converting the anchor needs the media's
    // aspect ratio, which is unknown at restore time, and getting it wrong
    // moves every migrated logo by half its height.
    expect(state.layer.anchorY, 'top-anchored position parity').toBe('top');
    // It took the slot 'logo' occupied in the stack.
    expect(state.order[1], 'migrated layer inherits the logo stack position').toBe(state.id);

    // Nothing in the UI can ask for 'logo' any more — the dedicated panel, its
    // Clear button and the mobile entry point are all gone. The call is kept as
    // a robustness check on the id itself: it used to walk
    // Object.keys(imageLayers.logo) unguarded and throw the moment that key
    // stopped existing, and removeImageLayer is now a plain generic delete that
    // must simply no-op for an id the scene does not have.
    const cleared = await page.evaluate(() => {
      try { window.__tvApp.removeImageLayer('logo'); return 'ok'; }
      catch (e) { return String(e); }
    });
    expect(cleared, 'removing a nonexistent logo id must not throw').toBe('ok');
    expect(errors, `no page errors after clearing the logo: ${errors}`).toEqual([]);
  });

  test('the logo keeps its picture — the bitmap is re-keyed onto the new layer', async ({ page }) => {
    // The one thing a position-only migration would silently destroy. The logo
    // kept its bitmap in IndexedDB under `img-logo` as a data URL; generic image
    // layers key their media off `imgUrl` + `img-<id>`, so the picture has to be
    // re-homed or the migrated layer comes back correctly placed and blank.
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await seedLegacyLogoScene(page);

    await page.evaluate(async (dataUrl) => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('trackvis-session', 2);
        req.onupgradeneeded = e => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
          if (!db.objectStoreNames.contains('my-templates')) db.createObjectStore('my-templates');
        };
        req.onsuccess = e => {
          const db = e.target.result;
          const tx = db.transaction('media', 'readwrite');
          tx.objectStore('media').put({ dataUrl }, 'img-logo');
          tx.oncomplete = resolve;
          tx.onerror = ev => reject(ev.target.error);
        };
        req.onerror = e => reject(e.target.error);
      });
    }, PNG);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    // The adoption is async (IndexedDB read + decode), like every other media
    // restore in settings-snapshot.js.
    await page.waitForFunction(HAS_MEDIA, undefined, { timeout: 10_000 });
    const media = await readMigratedMedia(page);

    expect(errors, `no page errors: ${errors}`).toEqual([]);
    expect(media.width, 'the logo bitmap decoded onto the migrated layer').toBe(2);
    expect(media.blobUrl, 'the layer points at its own blob URL now').toBe(true);
    expect(media.rekeyed, 'the bitmap was copied to img-<newId> so it survives the next load').toBe(true);
  });

  test('a logo that lives only in legacy localStorage keeps its picture too', async ({ page }) => {
    // The second live source, and the one that loses the most if it is missed:
    // anyone who has not opened the app since the IndexedDB move, plus every
    // signed-in user on a NEW DEVICE — the cloud pull writes `logo_data` to this
    // key. Migrating on the IndexedDB read alone left them with a blank layer,
    // an orphaned bitmap, and no logo* keys in the next save to retry from.
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await seedLegacyLogoScene(page);

    // Deliberately NOT in IndexedDB — localStorage is the only copy.
    await page.evaluate(dataUrl => localStorage.setItem('trackvis-logo', dataUrl), PNG);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await page.waitForFunction(HAS_MEDIA, undefined, { timeout: 10_000 });
    const media = await readMigratedMedia(page);

    expect(errors, `no page errors: ${errors}`).toEqual([]);
    expect(media.width, 'the localStorage logo decoded onto the migrated layer').toBe(2);
    expect(media.blobUrl, 'the layer points at its own blob URL now').toBe(true);
    expect(media.rekeyed, 'the bitmap was copied to img-<newId> so it survives the next load').toBe(true);
  });

  test('a scene that already migrated once reloads unchanged', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await seedLegacyLogoScene(page);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });

    // Save through the app, so the persisted blob is now a POST-migration one.
    const first = await page.evaluate(() => {
      window.__tvApp.saveSettings();
      const raw = JSON.parse(localStorage.getItem('trackvis-settings'));
      return {
        ids: window.__tvApp.imageLayerIds.slice(),
        hasFlatKeys: 'logoX' in raw,
        hasLogoLayer: !!raw.imageLayers?.logo,
      };
    });
    expect(first.ids.length, 'the legacy logo produced exactly one layer').toBe(1);
    expect(first.hasFlatKeys, 'a migrated save must not re-emit flat logo keys').toBe(false);
    expect(first.hasLogoLayer, "a migrated save must not re-emit a 'logo' layer").toBe(false);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    const second = await page.evaluate(() => ({
      ids: window.__tvApp.imageLayerIds.slice(),
      logoInOrder: window.__tvApp.layerOrder.includes('logo'),
    }));

    expect(errors, `no page errors on reload: ${errors}`).toEqual([]);
    // The migration is a clean no-op the second time: the same single layer
    // comes back, no duplicate is minted, and no logo re-enters the scene.
    // (The empty `imageLayers.logo` singleton main.js still declares at module
    // scope is not scene data — nothing saves it and nothing renders it — and
    // it goes away with the rest of the logo machinery in the next step.)
    expect(second.ids).toEqual(first.ids);
    expect(second.logoInOrder).toBe(false);
  });

  test("the migrated layer's nav row catches up when its picture lands", async ({ page }) => {
    // The adoption is ASYNC, and the nav row is built from the panel's DOM:
    // layerLabel() and isLayerEmpty() both read `#<id>UploadLabel`. The panel is
    // mounted (and the nav built) while imgUrl is still null, so without a
    // rebuildLayerNavItems AFTER syncImageLayerPanel the migrated logo's row
    // stays labelled "Image" and dimmed for the rest of the session — while its
    // picture is plainly on the canvas.
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));

    await page.goto('/');
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await seedLegacyLogoScene(page);

    await page.evaluate(async (dataUrl) => {
      await new Promise((resolve, reject) => {
        const req = indexedDB.open('trackvis-session', 2);
        req.onupgradeneeded = e => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains('media')) db.createObjectStore('media');
          if (!db.objectStoreNames.contains('my-templates')) db.createObjectStore('my-templates');
        };
        req.onsuccess = e => {
          const tx = e.target.result.transaction('media', 'readwrite');
          tx.objectStore('media').put({ dataUrl }, 'img-logo');
          tx.oncomplete = resolve;
          tx.onerror = ev => reject(ev.target.error);
        };
        req.onerror = e => reject(e.target.error);
      });
    }, PNG);

    await page.reload();
    await page.waitForFunction(BOOTED, { timeout: 10_000 });
    await page.waitForFunction(HAS_MEDIA, undefined, { timeout: 10_000 });

    const row = await page.evaluate(() => {
      const id = window.__tvApp.imageLayerIds[0];
      const el = document.querySelector(`[data-layer="${id}"].editor-nav-layer`);
      return {
        label: document.getElementById(`${id}UploadLabel`)?.textContent?.trim() || null,
        navText: el?.textContent?.trim() || null,
        empty: !!el?.classList.contains('is-layer-empty'),
      };
    });

    expect(errors, `no page errors: ${errors}`).toEqual([]);
    expect(row.label, 'the panel knows it has a picture').toBe('Logo');
    expect(row.empty, 'the nav row must not stay dimmed once the picture loaded').toBe(false);
    expect(row.navText, 'the nav row must not stay on the generic fallback').not.toBe('Image');
  });
});
