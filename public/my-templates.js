// User-created template save/load/delete.
import { myTplSave, myTplGetAll, myTplDelete } from './storage-db.js';
import { bundleForLayer, asResolvableLayer } from './template-bundle.js';
import { lintScene } from './scene-lint.js';

const app = () => window.__tvApp;

async function saveCurrentAsMyTemplate(name) {
  const resolvedName = name || 'My template';
  const existing = await myTplGetAll();
  const match = existing.find(t => t.name === resolvedName);
  const id = match?.id ?? `mytpl_${Date.now()}`;
  const canvas = app().canvas;
  const thumbCanvas = document.createElement('canvas');
  const thumbScale = Math.min(1, 400 / canvas.width);
  thumbCanvas.width = Math.round(canvas.width * thumbScale);
  thumbCanvas.height = Math.round(canvas.height * thumbScale);
  thumbCanvas.getContext('2d').drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  const thumbnail = thumbCanvas.toDataURL('image/webp', 0.7);
  const settings = app().buildSettingsSnapshot();
  // What each layer needs in order to survive leaving this device. The decision
  // is resolveLayerMedia's — the same one restore makes — so the two cannot
  // drift apart again. Every "Some layers didn't upload" bug so far was this
  // walk knowing about fewer fields than the resolver did.
  const mediaBlobs = {};
  const collect = async (layerId, layerData, liveBlob, cacheKey) => {
    const cachedRecord = await app().sessionGet(cacheKey).catch(() => null);
    const out = bundleForLayer({ layerData, cachedRecord, liveBlob });
    if (out.kind === 'blob') mediaBlobs[layerId] = { blob: out.blob, name: out.name };
    else if (out.kind === 'url') mediaBlobs[layerId] = { sourceUrl: out.sourceUrl, name: out.name };
  };

  // The primary slot, skipped entirely when it holds a locally-uploaded video:
  // there is nothing image-related to bundle, and reading SESSION_IMAGE_KEY here
  // would grab stale leftover art from whatever was last a static photo rather
  // than the video (the "parachute" bug — unrelated old art baked in as if it
  // were this template's background).
  const primary = app().photoLayers?.photo;
  const isPrimaryVideo = !!app().bgVideo && !!primary?.bgVideoUrl?.startsWith('blob:');
  if (!isPrimaryVideo) {
    await collect('photo', primary || {}, primary?._imgBlob || null, app().SESSION_IMAGE_KEY);
  }

  for (const layerId of app().photoLayerIds) {
    if (layerId === 'photo') continue;
    const pl = app().photoLayers[layerId];
    if (!pl) continue;
    await collect(layerId, pl, pl._imgBlob || null, `img-${layerId}`);
  }

  for (const layerId of app().imageLayerIds) {
    const il = app().imageLayers[layerId];
    if (!il || il.isLottie || il.isVideo) continue;
    await collect(layerId, asResolvableLayer(il), il._imgBlob || null, `img-${layerId}`);
  }

  // A layer this template bundles its own bytes for is OURS now, not the
  // public template it was derived from. Saving "start from Beyond, customise,
  // save as mine" keeps Beyond's layer ids AND its `_templateAsset` URLs, and
  // resolveLayerMedia treats `_templateAsset` as authoritative — so leaving
  // the inherited one in place would load Beyond's original picture over the
  // customised one on every reload. Drop it; the bundled blob (and, for a
  // signed-in save, the asset_urls entry that replaces it) is the real source.
  for (const layerId of Object.keys(mediaBlobs)) {
    const pl = settings?.photoLayersData?.[layerId];
    if (pl) delete pl._templateAsset;
    const il = settings?.imageLayers?.[layerId];
    if (il) delete il._templateAsset;
  }

  // Refuse to store a scene that is already broken.
  //
  // This is the moment the bytes still exist: they are on screen, in memory,
  // in this tab. A layer that reaches storage with nothing fetchable behind it
  // is silently dead — it renders fine here and blank for anyone who opens it
  // later, which is exactly how 41 layers across 30 saved templates became
  // unrecoverable before anything noticed. Telling the user now, while they can
  // still re-add the picture, is the only cheap moment there will ever be.
  //
  // Only errors block. `empty-layer` and the ordering warnings are untidy, not
  // lossy, and a save that nags about those would just be clicked through.
  const coverage = Object.fromEntries(Object.keys(mediaBlobs).map(id => [id, 'https://pending/' + id]));
  const broken = lintScene(settings, { assetUrls: coverage })
    .filter(f => f.code === 'layer-without-source');
  if (broken.length) {
    const names = [...new Set(broken.map(f => f.detail.match(/^"([^"]+)"/)?.[1] || f.layerId))];
    throw new Error(`Can't save yet — ${names.length === 1 ? 'this layer has' : 'these layers have'} no image the template can keep: ${names.join(', ')}. Re-add the media on ${names.length === 1 ? 'that layer' : 'those layers'}, or delete ${names.length === 1 ? 'it' : 'them'}, then save.`);
  }

  // Templates live in this browser's IndexedDB.
  await myTplSave(id, { id, name: resolvedName, thumbnail, settings, mediaBlobs, savedAt: Date.now() });
}

function flushSessionUploads() {
  if (app().EMBED_MODE) return;
  const bgImage = app().bgImage;
  if (bgImage) {
    const primaryPl = app().photoLayers['photo'];
    void app().cacheImageForSession({
      img: bgImage,
      name: app().imageFileName || 'Image',
      blob: primaryPl?._imgBlob || null,
      sourceUrl: app().getImageSessionSourceUrl(bgImage),
    });
  }
  for (const id of app().photoLayerIds) {
    if (id === 'photo') continue;
    const pl = app().photoLayers[id];
    if (pl?._imgEl) {
      void app().cacheImageForSession({ img: pl._imgEl, name: pl._imgName || 'Image', blob: pl._imgBlob || null, sourceUrl: app().getImageSessionSourceUrl(pl._imgEl), layerId: id });
    }
  }
  for (const id of app().imageLayerIds) {
    const il = app().imageLayers[id];
    if (!il?.imgEl || il.isLottie || il.isVideo) continue;
    void app().cacheImageForSession({
      img: il.imgEl,
      name: il.imgDisplayName || 'Image',
      blob: il._imgBlob || null,
      sourceUrl: app().getImageSessionSourceUrl(il.imgEl),
      layerId: id,
    });
  }
  const sessionAudioCache = app().sessionAudioCache;
  if (sessionAudioCache) {
    void app().persistSessionAudio(sessionAudioCache.buffer, sessionAudioCache.name, sessionAudioCache.source || 'user');
  }
}

export function initMyTemplates() {
  window.addEventListener('pagehide', flushSessionUploads);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushSessionUploads();
    }
  });

  // Save as template
  document.getElementById('saveMyTemplateBtn')?.addEventListener('click', () => {
    const nameEl = document.getElementById('saveTemplateName');
    if (nameEl) nameEl.value = app().trackName || '';
    const isPrimaryVideo = !!app().bgVideo && !!app().photoLayers?.photo?.bgVideoUrl?.startsWith('blob:');
    const warningEl = document.getElementById('saveTemplateVideoWarning');
    if (warningEl) warningEl.hidden = !isPrimaryVideo;
    bootstrap.Modal.getOrCreateInstance(document.getElementById('saveTemplateModal')).show();
    setTimeout(() => document.getElementById('saveTemplateName')?.select(), 300);
  });
  document.getElementById('saveTemplateConfirmBtn')?.addEventListener('click', async () => {
    const name = document.getElementById('saveTemplateName')?.value.trim() || 'My template';
    const btn = document.getElementById('saveTemplateConfirmBtn');
    const errEl = document.getElementById('saveTemplateError');
    if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    if (btn) { btn.disabled = true; btn.dataset.prevLabel = btn.textContent; btn.textContent = 'Saving…'; }
    try {
      await saveCurrentAsMyTemplate(name);
      bootstrap.Modal.getInstance(document.getElementById('saveTemplateModal'))?.hide();
      const h = document.getElementById('hint');
      if (h) { const prev = h.textContent; h.textContent = `"${name}" saved to My templates`; setTimeout(() => { h.textContent = prev; }, 3000); }
    } catch (err) {
      // Keep the modal open so the user can fix the scene and hit Save again.
      console.error('Save template failed:', err);
      window.tvCaptureError?.(err, { where: 'saveCurrentAsMyTemplate' });
      if (errEl) { errEl.textContent = err.message || 'Save failed. Try again.'; errEl.hidden = false; }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = btn.dataset.prevLabel || 'Save'; }
    }
  });
  document.getElementById('saveTemplateName')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('saveTemplateConfirmBtn')?.click();
  });
}
