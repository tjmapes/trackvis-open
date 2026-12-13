// Applying a template, and telling you it can be taken back.
//
// Choosing a template used to be `location.href = '/?template=' + id` — a page
// navigation that overwrote the scene with no warning and no way back. Undo
// genuinely could not help there: the apply ran during boot, with
// bootingSettings true, before any checkpoint existed.
//
// Applying IN PLACE removes that problem rather than requiring a solution to
// it. It is an ordinary edit, so the app's existing undo stack checkpoints it
// like any other — media included, because each layer carries a mediaToken
// that _mediaRegistry resolves back to the live element.
//
// This module therefore does NOT implement undo. An earlier version did:
// it snapshotted settings plus media and held them for 12 seconds. That was
// a second undo system running beside the real one, with its own expiry, its
// own bugs, and a shorter memory. What it bought over `undo: performUndo` was
// nothing. The toast now drives the real stack, which means the way back lives
// exactly as long as any other undo — no timer, and the toolbar button and
// Cmd+Z work on it too.

import {
  makeRestorePoint, saveRestorePoint, loadRestorePoint,
  clearRestorePoint, describeRestorePoint,
} from './scene-restore.js';
import { templatePhotoLayerIds, startTemplateAssetLoads, templateAssetUrl } from './template-layers.js';
import { ratioLabel } from './template-filter.js';

const app = () => window.__tvApp;

const store = () => { try { return window.localStorage; } catch { return null; } };

/**
 * Offer the way back, visibly.
 *
 * The toast is the ANNOUNCEMENT, not the mechanism. It expires; the undo does
 * not. It exists because someone who has just watched their scene get replaced
 * needs to see that this is recoverable — a silent Cmd+Z affordance is
 * discovered only by the people who never needed telling.
 */
function showUndoToast(name, ratioChange = null) {
  const host = document.getElementById('tvToast');
  const body = document.getElementById('tvToastBody');
  if (!host || !body || !window.bootstrap) return;

  // A template carries its own canvas size, so applying one can resize the
  // scene. That used to happen in silence. It is recoverable either way, but
  // silence makes it read as a bug rather than as the template doing its job.
  const base = name ? `Applied "${name}"` : 'Template applied';
  body.textContent = ratioChange ? `${base} · canvas now ${ratioChange}` : base;
  // A prior danger toast (e.g. a failed publish) leaves these classes set —
  // #tvToast is shared, so this toast must reclaim the default look.
  host.classList.remove('text-bg-danger');
  host.classList.add('text-bg-dark');

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tv-toast-undo';
  btn.textContent = 'Undo';
  body.append(btn);

  const toast = window.bootstrap.Toast.getOrCreateInstance(host, { delay: 8000, autohide: true });
  btn.addEventListener('click', () => {
    app()?.undo?.();
    toast.hide();
  }, { once: true });
  toast.show();
}

/**
 * Apply a public template in place.
 *
 * @param {string} id
 * @param {object} [meta] - the catalog row, for the toast's name
 */
export async function applyTemplate(id, meta = {}, onProgress = null) {
  const tv = app();
  // Which templates actually get used — the question the template library has
  // never been able to answer. Fired on intent rather than completion: an
  // apply that fails is the more interesting event, not the less.
  window.tvCapture?.('template_applied', { templateId: id, source: meta.source || 'library' });
  // A personal template is a DIFFERENT apply: it merges the server copy with
  // locally bundled blobs and writes them into session IDB before applying.
  // Routing everything through applyTemplateFromCatalog made every My
  // Templates tile fail with "Template not found" — it knows public templates
  // only.
  const mine = meta.source === 'mine';
  const run = mine
    // A personal template fetches its assets in parallel, so there is no
    // honest running count — its bar stays a sweep rather than reporting a
    // number it made up.
    ? () => tv.applyMyTemplate?.(id)
    : () => tv.applyTemplateFromCatalog?.(id, { persist: true, onProgress });
  if (mine ? !tv?.applyMyTemplate : !tv?.applyTemplateFromCatalog) return;
  // Durable backup FIRST, because the apply persists immediately. The undo
  // stack covers this session; only this survives a reload.
  //
  // Taken before the apply and kept even if the apply fails: a failed apply
  // leaves the scene untouched, so a stale-but-identical restore point is
  // harmless, whereas skipping the write on the happy path is not.
  const ratioBefore = tv.currentRatio;
  let backed = { ok: false };
  try {
    backed = saveRestorePoint(store(), makeRestorePoint(tv.buildSettingsSnapshot(), { label: meta.name || id }));
  } catch (err) {
    console.error('[templates] could not save a restore point:', err?.message || err);
  }

  // Dip the artboard across the swap. Without it the scene changes in one
  // frame mid-apply, with layers landing as their images resolve, which reads
  // as flicker. Wrapped in try/finally below so a failed apply cannot leave the
  // stage dimmed permanently.
  const stage = document.getElementById('stageWrap');
  stage?.classList.add('is-template-swapping');
  // Pause first. The scene is rebuilt over several hundred milliseconds and
  // layers land as their images resolve, so playing through an apply means
  // watching the composition assemble itself in time with the song. Freeze at
  // the current position rather than rewinding — the clip selection is part of
  // what the user set up, and a template does not change it.
  // syncPreviewButtons is the single funnel for play-state UI — without it the
  // button keeps showing Stop and the preview interaction lock stays on.
  if (tv.isPlaying) {
    try { tv.stopAudio?.(tv.playheadSec); tv.isPlaying = false; tv.syncPreviewButtons?.(); } catch (_) {}
  }
  try {
    const applied = await run();
    // applyMyTemplate reports whether it found anything; a missing personal
    // template is not an exception, it just does nothing.
    if (applied === false) throw new Error(`template not applied: ${id}`);
  } catch (err) {
    // A failed apply leaves the scene untouched, so announcing an undo would
    // be offering to reverse something that never happened — and the restore
    // point written a moment ago now describes an apply that did not occur.
    // Left in place it would offer to "restore" the scene already on screen.
    if (backed.ok) clearRestorePoint(store());
    // `template_applied` already fired on intent, before this failure was
    // known, so without this an export afterward would attribute its diff to
    // a template that was never actually placed on screen.
    window.tvClearFailedTemplateAttempt?.();
    console.error('[templates] apply failed:', err?.message || err);
    return;
  } finally {
    // Next frame, so the browser has painted the new scene before it fades in
    // — clearing synchronously would reveal the artboard mid-build.
    requestAnimationFrame(() => stage?.classList.remove('is-template-swapping'));
  }
  // The settings the scene STARTS at, for measuring how much of it survives to
  // export (analytics.js diffs this against the export-time snapshot). Taken
  // here rather than at the `template_applied` capture above because that
  // fires on intent, before `run()` — the settings do not exist as "applied"
  // yet at that point, only as a request.
  window.tvSetTemplateBaseline?.(tv.buildSettingsSnapshot());

  const ratioAfter = tv.currentRatio;
  showUndoToast(meta.name || id, ratioAfter !== ratioBefore ? ratioLabel(ratioAfter) : null);
  if (!backed.ok) {
    // Say so rather than silently offering less than promised. Most likely
    // reasons: storage disabled, or a scene too large to back up safely.
    console.warn(`[templates] no durable restore point (${backed.reason}); undo is session-only`);
  }
}

// ── Durable restore ──────────────────────────────────────────────────────
//
// No listener registry here on purpose. The first version had
// setRestorePointListener(fn) holding ONE callback, which meant any second
// caller silently replaced the panel's — a hidden coupling where the last
// registration wins and nothing reports the loss. The panel now refreshes its
// bar at the two moments it can change (opening the panel, finishing an
// apply), which is explicit and cannot be clobbered.

/** @returns {string|null} label for the restore control, or null if none. */
export function restorePointLabel() {
  return describeRestorePoint(loadRestorePoint(store()));
}

/**
 * Put back the scene from before the last template apply.
 *
 * Consumes the restore point: this is one slot, not a history, and leaving it
 * after use would offer to restore a scene the user is already looking at.
 *
 * Async because the images have to come back too. Restoring settings alone
 * produced a scene half in each template: a layer whose id existed in BOTH the
 * restored scene and the one being undone kept the newer template's image,
 * while layers unique to the restored scene happened to still hold theirs in
 * memory and looked right. Restoring "Electric summer" over "On tour" gave the
 * primary photo layer on-tour/photo.webp under Electric summer's type — correct
 * settings, wrong picture, and only for some layers.
 *
 * The snapshot keeps `_templateAsset` (the strip list in settings-snapshot only
 * drops runtime handles), so the URLs needed to fix that are already in the
 * record. Re-fetching them is nearly free after an apply — the browser cached
 * them minutes ago.
 */
export async function restorePreviousScene() {
  const tv = app();
  const rec = loadRestorePoint(store());
  if (!rec || !tv?.applySettings) return false;
  try {
    tv.applySettings(rec.settings);
    // Settings first: it decides which layers exist, and applyLoadedImage
    // below needs those layers already registered.
    const jobs = startTemplateAssetLoads(templatePhotoLayerIds(rec.settings), {
      dataFor: (id) => rec.settings?.photoLayersData?.[id],
      urlFor: templateAssetUrl,
      load: (url) => tv.loadImageFromUrl(url),
    });
    for (const { layerId, layerData, assetUrl, pending } of jobs) {
      const img = await pending;
      if (img instanceof Error) console.warn(`[templates] restore asset failed (${layerId}):`, img);
      else tv.applyLoadedImage?.(img, layerData._imgName || layerId,
        { resetFocus: false, sessionSourceUrl: assetUrl, layerId });
    }
    // Image-overlay layers (icons, logos, stickers) need the same explicit
    // reload the photo layers just got above — applyTemplateFromCatalog has
    // this exact loop (main.js), Restore never did. Layer ids repeat across
    // scenes (every scene's YouTube icon is "img_..." or similar), so a
    // layer that exists under the same id in both the current scene and the
    // one being restored to just kept whatever image was already loaded —
    // the historical "wrong Spotify logo" bug, on the one apply path it was
    // never patched for. Reported live: restoring left a stale icon layer's
    // image in place, and a duplicate of that layer from the scene being
    // undone never got cleaned up either.
    const imageLayersData = rec.settings?.imageLayers || {};
    for (const [layerId, layerData] of Object.entries(imageLayersData)) {
      if (!layerData._templateAsset || !tv.imageLayers?.[layerId]) continue;
      try {
        const assetUrl = templateAssetUrl(layerData._templateAsset);
        const img = await tv.loadImageFromUrl(assetUrl);
        tv.imageLayers[layerId].imgEl = img;
        tv.imageLayers[layerId].imgUrl = assetUrl;
      } catch (err) {
        console.warn(`[templates] restore overlay asset failed (${layerId}):`, err);
      }
    }
    tv.rebuildImageProxies?.();
    tv.kickRender?.();
    tv.saveSettings?.();
    clearRestorePoint(store());
    return true;
  } catch (err) {
    console.error('[templates] restore failed:', err?.message || err);
    return false;
  }
}
