import { migratePhotoFields } from './photo-field-migration.js';
import { declaredTextLayerIds } from './legacy-layer-ids.js';
import {
  logoLayerFromFlatSave, migrateLogoToImageLayer, remapRatioLayoutsToLogoLayer,
  decideLogoMigration, logoHasOwnArt,
  LOGO_LAYER_ID, LEGACY_LOGO_GEOMETRY, LEGACY_LOGO_STORAGE_KEY,
} from './logo-layer-migration.js';
import { migrateIntroTiming } from './intro-timing-migration.js';
import { resolveLayerMedia } from './layer-media-source.js';

// Settings serialization and restore — no globals, all arguments explicit.
// Exported and imported by main.js so the heavy function bodies live here.

export const INTRO_ANIM_STYLES = new Set([
  'fade', 'fade-up', 'fade-down', 'slide-left', 'slide-right',
  'zoom', 'rise', 'typewriter', 'bounce', 'burst', 'roll', 'split', 'skate', 'scramble',
]);

/**
 * Pure — returns `style` if valid, otherwise `fallback`.
 */
export function normalizeAnimStyle(style, fallback) {
  return INTRO_ANIM_STYLES.has(style) ? style : fallback;
}

/**
 * Pure — rebuilds a canonical layer order from a saved array, ensuring every
 * known layer id is included (except 'logo', which is optional).
 *
 * @param {string[]} order - The saved layerOrder array (may be stale / partial).
 * @param {{ layerIds: string[], imageLayerIds: string[], photoLayerIds: string[] }} ids
 */
export function normalizeLayerOrder(order, { layerIds, imageLayerIds, photoLayerIds }) {
  const vis = [...photoLayerIds, ...imageLayerIds, ...layerIds, 'wave', 'logo'];
  const hasSavedOrder = Array.isArray(order);
  const normalized = hasSavedOrder ? order.filter(id => vis.includes(id)) : [];
  for (const id of vis) {
    // 'logo' is in `vis` so that a saved order carrying it survives the filter
    // above — that is what lets applySettingsObject see it in the stack and hand
    // it to installMigratedLogo. It is never ADDED to an order that does not
    // already name it: re-adding it made the logo reappear after New Scene on
    // the next reload, because that path saves an order that deliberately leaves
    // it out. (Every live caller passes an array, so `hasSavedOrder` is always
    // true in practice; the guard stays because this function is exported.)
    if (id === 'logo') continue;
    if (normalized.includes(id)) continue;
    normalized.push(id);
  }
  return normalized;
}

/**
 * Serialises the current editor state into a plain JSON-safe object.
 *
 * @param {object} snap - Plain object assembled by main.js's saveSettings().
 *   Must contain all mutable state variables plus the imageLayers/photoLayers
 *   objects so this function can strip internal (non-serialisable) properties.
 * @returns {object} Serialised snapshot ready for JSON.stringify.
 */
export function buildSettingsSnapshot(snap) {
  return {
    waveStyle: snap.waveStyle,
    waveVisible: snap.waveVisible,
    waveColor: snap.waveColor,
    waveSize: snap.waveSize,
    waveHeight: snap.waveHeight,
    waveOpacity: snap.waveOpacity,
    waveGlow: snap.waveGlow,
    imgExposure: snap.imgExposure,
    imgBrightness: snap.imgBrightness,
    imgContrast: snap.imgContrast,
    imgSaturation: snap.imgSaturation,
    imgWarmth: snap.imgWarmth,
    imgMotion: snap.imgMotion,
    imgDriftSpeed: snap.imgDriftSpeed,
    imgTexture: snap.imgTexture,
    imgPixelBlock: snap.imgPixelBlock,
    imgReactAudio: snap.imgReactAudio,
    imgReactIntensity: snap.imgReactIntensity,
    sceneBeatFlash: snap.sceneBeatFlash,
    sceneBeatFlashIntensity: snap.sceneBeatFlashIntensity,
    waveX: snap.waveX,
    waveY: snap.waveY,
    waveLocked: snap.waveLocked,
    currentRatio: snap.currentRatio,
    clipStart: snap.clipStart,
    clipDuration: snap.clipDuration,
    // Only meaningful when the audio came from a video LAYER: a file's
    // audio is already recoverable from the session cache. Absent in
    // every save and template written before this existed, which is
    // exactly the pre-existing behaviour — see the restore side.
    audioOrigin: snap.audioOrigin?.kind === 'layer' ? snap.audioOrigin : null,
    bgColor: snap.bgColor,
    textAlignMode: snap.textAlignMode,
    textShadowEnabled: snap.textShadowEnabled,
    lastColor: snap.lastColor,
    textLayers: snap.textLayers,
    introOrder: snap.introOrder,
    layerOrder: snap.layerOrder,
    introAnimEnabled: snap.introAnimEnabled,
    imgIntroAnimate: snap.imgIntroAnimate,
    waveAnimate: snap.waveAnimate,
    introDurationMs: snap.introDurationMs,
    imgAnimStyle: snap.imgAnimStyle,
    // No logo* keys are written any more. The logo is not a layer type: every
    // load folds whatever legacy logo data a save carries into an ordinary
    // image-overlay layer (see applySettingsObject below), and re-emitting the
    // flat keys afterwards would migrate a fresh duplicate into the scene on
    // every single load. Reading them is still supported; writing them is not.
    introCharSplit: snap.introCharSplit,
    introCharDurationMs: snap.introCharDurationMs,
    introCharStagger: snap.introCharStagger,
    imgRotation: snap.imgRotation,
    ratioLayouts: snap.ratioLayouts,
    layerIds: snap.layerIds,
    bgVideoUrl: (snap.bgVideoUrl && !snap.bgVideoUrl.startsWith('blob:')) ? snap.bgVideoUrl : null,
    bgVideoDisplayName: snap.bgVideoDisplayName,
    imageLayerIds: snap.imageLayerIds,
    imageLayers: Object.fromEntries(
      Object.entries(snap.imageLayers).map(([k, v]) => {
        // bgColor used to be stripped here, on the reasoning that no UI set it
        // for overlay layers. The logo's color picker always did, so once the
        // logo lives in imageLayers that strip would silently discard it.
        const {
          imgEl, _gradeCache, _lottieAnim, _lottieCanvas, _imgBlob,
          _lottieContainer, ...rest
        } = v;
        return [k, rest];
      })
    ),
    photoLayerIds: [...snap.photoLayerIds],
    photoLayersData: Object.fromEntries(
      snap.photoLayerIds.map(id => {
        // A FIXED list, not a startsWith('_') filter — so anything runtime
        // added to a photo layer has to be named here or it lands in the
        // saved JSON. (_imgBlob is a pre-existing omission: a Blob serialises
        // to {}, so it bloats saves harmlessly rather than breaking them.)
        const {
          _imgEl, _videoEl, _gradeCache,
          _tornEdgeCache, _videoFrameCanvas, _decodeCanvas, _videoBlob, _hasAudio, ...rest
        } = snap.photoLayers[id] || {};
        return [id, rest];
      })
    ),
  };
}

/** A stored `{ dataUrl }` logo bitmap -> a Blob, so it can be re-keyed. */
function dataUrlToBlob(dataUrl) {
  const m = /^data:([^;,]*)(;base64)?,([\s\S]*)$/.exec(dataUrl || '');
  if (!m) return null;
  const type = m[1] || 'image/png';
  const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * Re-home the logo's picture onto the generic layer that replaced it.
 *
 * The logo kept its bitmap in IndexedDB under `img-logo` as a data URL, and its
 * template art in `assetUrl` — neither of which the generic image-layer restore
 * reads, because generic layers key their media off `imgUrl` and `img-<id>`.
 * Without this the migration would keep the position and lose the picture.
 *
 * Fire-and-forget, matching every other media restore in this file: a failure
 * leaves the scene otherwise intact rather than aborting the load.
 */
function adoptLogoMedia(id, ctx, fns, { localBitmap = true } = {}) {
  const layer = ctx.imageLayers[id];
  if (!layer || layer.imgEl) return;
  const finish = (img) => {
    const cur = ctx.imageLayers[id];
    if (!cur || cur.imgEl) return;
    cur.imgEl = img;
    fns.syncImageLayerPanel?.(id);
    fns.rebuildImageProxies?.();
    fns.kickRender?.();
    // AFTER syncImageLayerPanel, never before: the nav row's label and its
    // "empty" dimming are both read back out of `#<id>UploadLabel`, which only
    // syncImageLayerPanel paints. This adoption is async, so the panel was
    // mounted (and the nav built) while imgUrl was still null — without this the
    // migrated logo's row stays labelled "Image" and dimmed forever, even though
    // its picture is on screen.
    window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  };
  // Already URL-backed — a published template stores its wordmark as an
  // ordinary overlay asset. Loaded HERE and not by the generic restore loop,
  // which has already run by the time the migration mints this layer.
  if (layer.imgUrl) {
    if (!layer.imgUrl.startsWith('blob:')) {
      layer.imgDisplayName = layer.imgDisplayName || layer.fileName || 'Logo';
      fns.loadImageFromUrl?.(layer.imgUrl)?.then(finish)?.catch(() => {});
      return;
    }
    // A blob: URL from a session that has ended points at nothing. Drop it so
    // the storage fallbacks below can still find the picture.
    layer.imgUrl = null;
  }
  // Template art: a URL is all a generic layer needs, so this becomes a
  // completely ordinary URL-backed layer from here on.
  if (layer.assetUrl && fns.templateAssetUrl && fns.loadImageFromUrl) {
    const url = fns.templateAssetUrl(layer.assetUrl);
    layer.imgUrl = url;
    layer.imgDisplayName = layer.imgDisplayName || layer.fileName || 'Logo';
    fns.loadImageFromUrl(url).then(finish).catch(() => {});
    return;
  }
  // A CATALOG template apply stops here. `img-logo` holds whatever wordmark
  // this browser last had, which belongs to the previous scene, not to the
  // template being applied — adopting it would silently stamp someone else's
  // logo onto a shipped design. A template's art comes from its own asset URL
  // (the branch above) or not at all.
  if (!localBitmap) return;
  // A user-uploaded logo. TWO sources, and checking only the first one loses
  // the picture outright for everyone on the second: `loadLogoFromStorage`
  // reads `img-logo` from IndexedDB and then falls back to the pre-IndexedDB
  // localStorage key — which is also where the cloud pull writes a signed-in
  // user's logo on a new device. Migrating on the IndexedDB read alone left
  // those users with a blank layer, a bitmap nothing referenced, and no logo*
  // keys in the next save to ever trigger a retry.
  return (async () => {
    const rec = await Promise.resolve(fns.sessionGet?.(`img-${LOGO_LAYER_ID}`)).catch(() => null);
    let dataUrl = rec?.dataUrl;
    if (!dataUrl) {
      try { dataUrl = localStorage.getItem(LEGACY_LOGO_STORAGE_KEY); } catch (_) { dataUrl = null; }
    }
    if (!dataUrl) return;
    const cur = ctx.imageLayers[id];
    if (!cur || cur.imgUrl) return;
    const blob = dataUrlToBlob(dataUrl);
    if (!blob) return;
    const name = cur.imgDisplayName || cur.fileName || 'Logo';
    cur.imgDisplayName = name;
    // Copy the blob to `img-<newId>` — the key the generic restore looks under
    // on every load after this one — and READ IT BACK before pointing the layer
    // at it. cacheImageForSession swallows its own errors, quota included, so a
    // resolved write is not proof of a durable record; this is the same
    // confirm-before-you-rely-on-it rule loadLogoFromStorage already follows for
    // this exact bitmap.
    await Promise.resolve(fns.cacheImageForSession?.({ img: null, name, blob, layerId: id })).catch(() => {});
    const copied = await Promise.resolve(fns.sessionGet?.(`img-${id}`)).catch(() => null);
    if (copied?.blob) {
      cur.imgUrl = URL.createObjectURL(blob);
    } else {
      // The copy did not land. Point the layer at the record that DID survive
      // rather than saving it as media-less: `img-logo` is never deleted by this
      // migration, so the restore below can keep reading it (and a later load
      // can retry the copy) instead of the picture silently disappearing.
      cur.imgSessionKey = `img-${LOGO_LAYER_ID}`;
      console.warn('[settings] logo bitmap could not be re-keyed; layer reads img-logo');
    }
    const url = cur.imgUrl || URL.createObjectURL(blob);
    await Promise.resolve(fns.loadImageFromUrl?.(url)).then(finish).catch(() => {});
  })();
}

/**
 * Turn a resolved legacy logo into a real, freshly-id'd image-overlay layer.
 *
 * The only way a logo ever enters a scene. `imageLayers.logo` is never created,
 * not even for the instant it takes to convert it — a live 'logo' id is exactly
 * the thing every deleted special case used to key off.
 *
 * @returns {string|null} the new layer's id.
 */
function installMigratedLogo(logoObj, ctx, fns, { localBitmap = true } = {}) {
  const migrated = migrateLogoToImageLayer(logoObj, [
    ...ctx.imageLayerIds, ...ctx.layerIds, ...ctx.photoLayerIds,
  ]);
  if (!migrated) return null;
  const { id: newId, layer } = migrated;
  ctx.imageLayers[newId] = layer;
  ctx.imageLayerIds.push(newId);
  // In the exact slot 'logo' occupied, so the stack order the user arranged
  // survives. Front of the array is the TOP of the stack, which is also where a
  // logo with no slot of its own belongs — appending would put it behind the
  // background photo, present in the order and still invisible.
  const at = ctx.layerOrder.indexOf(LOGO_LAYER_ID);
  if (at >= 0) ctx.layerOrder.splice(at, 1, newId);
  else ctx.layerOrder.unshift(newId);
  // Per-format geometry is stored BY LAYER ID, and this layer's id is brand
  // new — so every "the logo sits here in 9:16 but there in 1:1" override the
  // user arranged stops resolving the instant this runs, and is destroyed
  // outright the next time that ratio is captured. ctx.ratioLayouts is already
  // populated by this point (it is restored near the top of the settings
  // apply), so re-key it here, in the one place that knows the new id.
  remapRatioLayoutsToLogoLayer(ctx.ratioLayouts, newId);
  fns.mountImageLayerPanel(newId);
  // Fire-and-forget, and it has to swallow its own rejection: the async branch
  // runs dataUrlToBlob over a value read straight out of storage, which throws on
  // a truncated/corrupt data URL. That is a lost picture, not a lost scene — the
  // same best-effort contract every other media restore in this file follows.
  Promise.resolve(adoptLogoMedia(newId, ctx, fns, { localBitmap })).catch(() => {});
  return newId;
}

/**
 * The very-old-save case: logo* keys, but no 'logo' in the saved layerOrder.
 *
 * Those saves predate the logo ever entering the order, so the usual gate
 * ("it is in the stack, therefore it has a picture") never fires for them — and
 * the loader that used to push 'logo' back in a load later, so they migrated on
 * the NEXT visit, is gone with the rest of the singleton. Without this they
 * would simply never migrate and their logo would be lost for good.
 *
 * The gate cannot be "the save has logo* keys": every pre-merge save has them,
 * including the ones belonging to people who never had a logo (they were
 * serialised unconditionally). The real signal is the same one the old loader
 * used — a bitmap actually exists in storage — which is only knowable async, so
 * this runs after the load rather than inside it.
 */
async function migrateLogoWhenBitmapExists(logoObj, ctx, fns) {
  const orderAtStart = ctx.layerOrder;
  let dataUrl = null;
  try {
    const rec = await Promise.resolve(fns.sessionGet?.(`img-${LOGO_LAYER_ID}`)).catch(() => null);
    dataUrl = rec?.dataUrl || null;
  } catch (_) { dataUrl = null; }
  if (!dataUrl) {
    try { dataUrl = localStorage.getItem(LEGACY_LOGO_STORAGE_KEY); } catch (_) { dataUrl = null; }
  }
  if (!dataUrl) return;
  // The scene can have moved on while that read was in flight (New Scene, a
  // template apply, a second load). applySettingsObject REPLACES layerOrder, so
  // a different array means a different scene — installing into it would drop a
  // stale logo into whatever the user is looking at now.
  if (ctx.layerOrder !== orderAtStart) return;
  const newId = installMigratedLogo(logoObj, ctx, fns);
  if (!newId) return;
  fns.rebuildImageProxies?.();
  fns.kickRender?.();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

/**
 * Applies a stored settings snapshot to editor state.
 *
 * @param {object} s - The raw snapshot (from localStorage or cloud).
 * @param {object} ctx - Context object created by main.js's makeSettingsCtx().
 *   Provides live getters/setters for every mutable variable, direct refs for
 *   mutable objects/arrays, function refs, and constants.
 */
export function applySettingsObject(s, ctx, opts = {}) {
  if (!s) return;
  // Undo/redo restores through this same function, but unlike a cold page
  // load or a template switch it can fire every second of active editing.
  // `preserveMedia` skips the "null it out, re-fetch from IndexedDB/network"
  // branches — that fetch-and-decode is what made undo visibly flash and take
  // the better part of a second.
  //
  // `opts.mediaByToken` (Map: mediaToken -> {imgEl, videoEl}) is the primary
  // mechanism. Each layer carries a `mediaToken` INSIDE the snapshot, so a
  // saved state and the elements it refers to cannot drift apart no matter
  // when the caller captured them — the token was written by the same pass
  // that serialised the layer. That is what covers locally uploaded and
  // Pexels photos, which have no stable URL to compare against.
  //
  // A layer whose token is absent from the map (evicted, or a snapshot from
  // a previous page load, where the registry is empty) falls back to
  // comparing bgVideoUrl / imgUrl against what is already live — narrower,
  // but safe, and it simply reloads when neither applies.
  //
  // Critical ordering point: this decision must be made HERE, synchronously,
  // at layer construction — not by reattaching the element after this
  // function returns. The reload-trigger loops below run in the same
  // synchronous pass and check `!pl._imgEl` to decide whether to schedule an
  // async IndexedDB fetch; reattaching too late doesn't stop that fetch from
  // firing and then clobbering the reattached element ~seconds later anyway.
  const preserveMedia = !!opts.preserveMedia;
  const mediaByToken = opts.mediaByToken || new Map();
  const knownMediaFor = layer => (layer?.mediaToken ? mediaByToken.get(layer.mediaToken) : null) || null;
  const { fns, C } = ctx;
  try {
    ctx.waveStyle = s.waveStyle ?? ctx.waveStyle;
    if (ctx.waveStyle === 'arc') ctx.waveStyle = 'dots';
    ctx.waveVisible = s.waveVisible ?? ctx.waveVisible;
    ctx.waveColor = s.waveColor ?? ctx.waveColor;
    ctx.waveSize = s.waveSize ?? ctx.waveSize;
    ctx.waveHeight = s.waveHeight ?? ctx.waveHeight;
    ctx.waveOpacity = s.waveOpacity ?? ctx.waveOpacity;
    ctx.waveGlow = s.waveGlow ?? ctx.waveGlow;
    ctx.waveX = s.waveX ?? ctx.waveX;
    ctx.waveY = s.waveY ?? ctx.waveY;
    ctx.waveLocked = s.waveLocked ?? false;
    ctx.imgFocusX = s.imgFocusX ?? ctx.imgFocusX;
    ctx.imgFocusY = s.imgFocusY ?? ctx.imgFocusY;
    ctx.clipStart = s.clipStart ?? ctx.clipStart;
    // BACKWARDS COMPATIBILITY, load-bearing: an old save or template has
    // no audioOrigin, and must keep behaving exactly as it did. Only a
    // stored LAYER origin is restored here; a missing one leaves the
    // field alone, so file-based audio continues to be whatever the
    // session cache or template preview supplies. The actual re-decode
    // happens in main.js once layers exist — the blob lives with the
    // layer, so nothing is stored twice.
    if (s.audioOrigin?.kind === 'layer') ctx.audioOrigin = s.audioOrigin;
    ctx.clipDuration = s.clipDuration ?? ctx.clipDuration;
    fns.setClipDuration(ctx.clipDuration, { persist: false });
    // The app's default aspect ratio, shared with main.js.
    //
    // 9:16, matching what the product is for and what people actually pick.
    // All 25 published templates are `story`; the marketing site sells "Reels,
    // TikTok & Shorts"; and of the 116 saved scenes that declare a ratio, 99
    // are already story against 15 square. The old 1:1 default was inherited
    // from the original inline script rather than chosen, and it silently
    // emptied the template panel for every new user because nothing in the
    // library matched it.
    //
    // This branch is only reached by settings saved before the ratio existed.
    // All 18 such rows are literally `{}`, so no arranged scene is reflowed.
    const savedRatio = C.ratioMap[s.currentRatio] ? s.currentRatio : 'story';
    fns.applyRatio(savedRatio, { saveCurrent: false });
    document.querySelectorAll('[data-ratio]').forEach(x => {
      x.classList.toggle('active', x.dataset.ratio === savedRatio);
    });
    if (s.ratioLayouts && typeof s.ratioLayouts === 'object') {
      ctx.ratioLayouts = s.ratioLayouts;
      fns.applyRatioLayout(savedRatio);
    }
    const waveStyleSelect = document.getElementById('waveStyleSelect');
    if (waveStyleSelect) waveStyleSelect.value = ctx.waveStyle;
    document.getElementById('sizeSlider').value = ctx.waveSize;
    document.getElementById('heightSlider').value = ctx.waveHeight;
    document.getElementById('opacitySlider').value = ctx.waveOpacity;
    document.getElementById('glowSlider').value = ctx.waveGlow;
    ctx.imgExposure = s.imgExposure ?? ctx.imgExposure;
    ctx.imgBrightness = s.imgBrightness ?? ctx.imgBrightness;
    ctx.imgContrast = s.imgContrast ?? ctx.imgContrast;
    ctx.imgSaturation = s.imgSaturation ?? ctx.imgSaturation;
    ctx.imgWarmth = s.imgWarmth ?? ctx.imgWarmth;
    ctx.imgMotion = window.TrackVisEffects?.normalizeImgMotion(s.imgMotion, ctx.imgMotion) ?? ctx.imgMotion;
    ctx.imgDriftSpeed = s.imgDriftSpeed ?? ctx.imgDriftSpeed;
    ctx.imgTexture = window.TrackVisEffects?.normalizeImgTexture(s.imgTexture, ctx.imgTexture) ?? ctx.imgTexture;
    ctx.imgPixelBlock = s.imgPixelBlock ?? ctx.imgPixelBlock;
    ctx.imgReactAudio = s.imgReactAudio ?? ctx.imgReactAudio;
    ctx.imgReactIntensity = s.imgReactIntensity ?? ctx.imgReactIntensity;
    ctx.sceneBeatFlash = s.sceneBeatFlash ?? ctx.sceneBeatFlash;
    ctx.sceneBeatFlashIntensity = s.sceneBeatFlashIntensity ?? ctx.sceneBeatFlashIntensity;
    fns.updateWaveColorSwatches();
    fns.updateBgSwatches();
    ctx.bgColor = s.bgColor ?? ctx.bgColor;
    fns.syncPhotoUI();
    ctx.textAlignMode = s.textAlignMode ?? ctx.textAlignMode;
    ctx.textShadowEnabled = s.textShadowEnabled ?? ctx.textShadowEnabled;
    ctx.lastColor = s.lastColor ?? ctx.lastColor;
    ctx.introAnimEnabled = s.introAnimEnabled ?? ctx.introAnimEnabled;
    ctx.imgIntroAnimate = s.imgIntroAnimate ?? ctx.imgIntroAnimate;
    ctx.waveAnimate = s.waveAnimate ?? true;
    ctx.introDurationMs = s.introDurationMs ?? ctx.introDurationMs;
    ctx.textAnimStyle = normalizeAnimStyle(s.textAnimStyle, ctx.textAnimStyle);
    ctx.imgAnimStyle = normalizeAnimStyle(s.imgAnimStyle, ctx.imgAnimStyle);
    if (s.introCharSplit !== undefined) ctx.introCharSplit = s.introCharSplit;
    if (s.introCharDurationMs !== undefined) ctx.introCharDurationMs = s.introCharDurationMs;
    if (s.introCharStagger !== undefined) ctx.introCharStagger = s.introCharStagger;
    ctx.imgRotation = s.imgRotation ?? ctx.imgRotation;
    // ── Legacy logo data, resolved but NOT installed ───────────────────────
    // Whichever shape the save carries it in — the generic `imageLayers.logo`
    // entry the intermediate merged build wrote, or the 21 flat logo* keys every
    // older save has — it lands in a DETACHED object here. It is never assigned
    // to `imageLayers.logo`: the logo is not a layer type any more, and a live
    // 'logo' id is precisely what every deleted special case keyed off. The
    // fold into a real, generically-id'd image layer happens far below, once
    // layerIds/imageLayerIds/layerOrder are final.
    //
    // Missing fields come from LEGACY_LOGO_GEOMETRY, which is what the retired
    // singleton's defaults were: an old save stored only what it stored, and
    // without those a restored logo would land centred in the middle of the
    // frame instead of top-anchored in the bottom third.
    const savedLogo = (s.imageLayers && s.imageLayers.logo)
      ? s.imageLayers.logo
      : logoLayerFromFlatSave(s, {});
    let pendingLogo = null;
    if (savedLogo) {
      const { imgEl, _gradeCache, ...safe } = savedLogo;
      pendingLogo = { ...C.IMAGE_LAYER_DEFAULTS, ...LEGACY_LOGO_GEOMETRY, ...safe };
      pendingLogo.introAnimStyle = normalizeAnimStyle(s.logoAnimStyle, pendingLogo.introAnimStyle);
      // A very old default put the logo at the top of the frame; it belongs at
      // the bottom. Preserved from the field-by-field restore this replaced.
      if (s.logoY === 0.06) pendingLogo.y = 0.775;
      if (s.logoFx && s.logoFx.effect && C.GL_FX_OPTIONS.some(o => o.value === s.logoFx.effect)) {
        pendingLogo.fx = { effect: s.logoFx.effect, params: { ...fns.glFxDefaultParams(), ...(s.logoFx.params || {}) } };
      } else if (s.logoFx === null) {
        pendingLogo.fx = null;
      }
      // Where the picture came from, so it can be re-fetched on a browser that
      // never stored the bitmap. The layer's own value wins; `logoAsset` is the
      // flat-save spelling of the same thing.
      if (pendingLogo.assetUrl == null) pendingLogo.assetUrl = s.logoAsset ?? null;
    }
    if (Array.isArray(s.layerOrder)) {
      ctx.layerOrder = normalizeLayerOrder(s.layerOrder, {
        layerIds: ctx.layerIds, imageLayerIds: ctx.imageLayerIds, photoLayerIds: ctx.photoLayerIds,
      });
      fns.syncIntroOrderFromLayerOrder();
    } else if (Array.isArray(s.introOrder)) {
      ctx.introOrder = fns.normalizeIntroOrder(s.introOrder);
      ctx.layerOrder = fns.layerOrderWithIntroOrder(ctx.introOrder);
    }
    if (s.textLayers) {
      const migrateLayer = (raw, id) => {
        const data = { ...raw };
        if ('enabled' in data && !('animate' in data)) {
          data.animate = data.enabled;
          delete data.enabled;
        }
        if (typeof data.font === 'string' && !data.family) {
          const m = C.FONT_PRESET_MAP[data.font] || C.FONT_PRESET_MAP.sans;
          data.family = m.family;
          if (!('bold' in data)) data.bold = m.bold;
          if (!('italic' in data)) data.italic = m.italic;
        }
        delete data.font;
        if (data.loopEffect) {
          data.loopEffect = window.TrackVisEffects?.normalizeLoopEffect(data.loopEffect, 'off') ?? 'off';
        }
        if (data.marqueeSpeed != null) {
          data.marqueeSpeed = window.TrackVisEffects?.normalizeMarqueeSpeed(data.marqueeSpeed, 100) ?? 100;
        }
        // Backward compat: inherit global textAnimStyle for old saves that lack per-layer introAnimStyle
        if (!data.introAnimStyle && s.textAnimStyle) {
          data.introAnimStyle = normalizeAnimStyle(s.textAnimStyle, 'fade-up');
        }
        // Every existing scene and template was saved with one global
        // introDurationMs and a layer's only timing input being its position
        // in introOrder — this gives it its own startSec/durationMs from
        // that same position, so nothing visibly shifts on load. Idempotent:
        // a layer already carrying startSec (saved after this shipped)
        // passes through unchanged.
        return migrateIntroTiming(data, id, { introOrder: ctx.introOrder, introDurationMs: ctx.introDurationMs });
      };
      // Migrate legacy field names (tagline→text1, artist→text2, title→text3)
      for (const [oldId, newId] of Object.entries(C.LEGACY_LAYER_MAP)) {
        if (s.textLayers[oldId] && !s.textLayers[newId]) {
          ctx.textLayers[newId] = { ...C.LAYER_DEFAULTS[newId], ...migrateLayer(s.textLayers[oldId], newId) };
        }
      }
      // Sync layerIds from saved state (all layers treated uniformly).
      //
      // Derived, not read straight off `s.layerIds`: four disk templates
      // (lighthouse, space, lofi, jazz) predate that field and carry only
      // `textLayers`. This used to skip the whole sync for them, so the
      // PREVIOUS scene's text layers survived — applying Lighthouse over Stand
      // Up loaded the lighthouse photo while KATE / AUSTIN / GIGGLE FACTORY
      // stayed on the artboard. See legacy-layer-ids.js.
      const declaredIds = declaredTextLayerIds(s, C.LEGACY_LAYER_MAP);
      if (declaredIds) {
        for (const id of declaredIds) {
          if (!ctx.layerIds.includes(id)) ctx.layerIds.push(id);
        }
        for (const id of [...ctx.layerIds]) {
          if (!declaredIds.includes(id)) ctx.layerIds.splice(ctx.layerIds.indexOf(id), 1);
        }
        // Re-normalize now that layerIds is complete — early normalization above
        // filtered out any new layer IDs that weren't in layerIds yet
        if (Array.isArray(s.layerOrder)) {
          ctx.layerOrder = normalizeLayerOrder(s.layerOrder, {
            layerIds: ctx.layerIds, imageLayerIds: ctx.imageLayerIds, photoLayerIds: ctx.photoLayerIds,
          });
          fns.syncIntroOrderFromLayerOrder();
        }
      }
      // Restore data for all saved layers
      for (const id of ctx.layerIds) {
        if (s.textLayers[id]) {
          ctx.textLayers[id] = {
            ...(C.LAYER_DEFAULTS[id] || C.LAYER_DEFAULTS.text1),
            ...migrateLayer(s.textLayers[id], id),
          };
        }
      }
    } else {
      if (s.artistName) ctx.textLayers.text2.text = s.artistName;
      if (s.songTitle) ctx.textLayers.text3.text = s.songTitle;
    }
    // Remove panels for any layers no longer in layerIds, then mount all active layers
    document.querySelectorAll('.layer-card[data-layer]').forEach(card => {
      if (fns.isTextLayer(card.dataset.layer) && !ctx.layerIds.includes(card.dataset.layer)) card.remove();
    });
    ctx.layerIds.forEach(id => fns.mountTextLayerPanel(id));
    // Restore image overlay layers. Prune any layer left over from whatever was
    // previously loaded but absent from this template/save, mirroring the
    // add+remove sync textLayers/photoLayerIds already do above.
    const newImageIds = (Array.isArray(s.imageLayerIds) && s.imageLayers) ? s.imageLayerIds : [];
    for (const id of [...ctx.imageLayerIds]) {
      if (!newImageIds.includes(id)) fns.removeImageLayer(id);
    }
    if (Array.isArray(s.imageLayerIds) && s.imageLayers) {
      for (const id of s.imageLayerIds) {
        const prevLayer = ctx.imageLayers[id];
        if (!ctx.imageLayerIds.includes(id)) ctx.imageLayerIds.push(id);
        ctx.imageLayers[id] = { ...C.IMAGE_LAYER_DEFAULTS, ...(s.imageLayers[id] || {}) };
        // Reuse the already-decoded element when preserveMedia is set and the
        // URL didn't change — see the comment on the `preserveMedia` param.
        // isVideo/isLottie still reload unconditionally; only the plain-image
        // case (the common one — photos, elements/stickers) is covered.
        const knownMedia = knownMediaFor(ctx.imageLayers[id]);
        const canReuse = preserveMedia && !ctx.imageLayers[id].isVideo && !ctx.imageLayers[id].isLottie && !!(
          knownMedia?.imgEl || (prevLayer?.imgEl && prevLayer.imgUrl === ctx.imageLayers[id].imgUrl)
        );
        ctx.imageLayers[id].imgEl = canReuse ? (knownMedia?.imgEl || prevLayer.imgEl) : null;
        if (!ctx.layerOrder.includes(id)) {
          const photoIdx = ctx.layerOrder.indexOf('photo');
          if (photoIdx >= 0) ctx.layerOrder.splice(photoIdx, 0, id);
          else ctx.layerOrder.unshift(id);
        }
        fns.mountImageLayerPanel(id);
        // Re-load media from URL if it's a non-blob URL
        const restoredLayer = ctx.imageLayers[id];
        if (!canReuse && restoredLayer.imgUrl && !restoredLayer.imgUrl.startsWith('blob:')) {
          if (restoredLayer.isVideo) {
            fns.applyVideoToImageLayer(id, restoredLayer.imgUrl, restoredLayer.imgDisplayName);
          } else if (restoredLayer.isLottie) {
            fns.applyLottieToImageLayer(id, restoredLayer.imgUrl, restoredLayer.imgDisplayName || '');
          } else {
            const expectedUrl = restoredLayer.imgUrl;
            fns.loadImageFromUrl(expectedUrl).then(img => {
              const cur = ctx.imageLayers[id];
              if (!cur || cur.imgUrl !== expectedUrl) return;
              cur.imgEl = img;
              fns.rebuildImageProxies?.(); // media size only known now — proxy can finally be built
              fns.kickRender();
            }).catch(() => {
              fns.sessionGet(`img-${id}`).then(rec => {
                if (!rec) return;
                const cur = ctx.imageLayers[id];
                if (!cur || cur.imgEl) return;
                const staleFlattened = !!rec.sourceUrl && rec.blob?.type === 'image/jpeg'
                  && /\.(png|webp|gif)(\?|$)/i.test(rec.sourceUrl);
                if (staleFlattened && rec.sourceUrl) {
                  fns.loadImageFromUrl(rec.sourceUrl).then(img => { cur.imgEl = img; fns.rebuildImageProxies?.(); fns.kickRender(); }).catch(() => {});
                  return;
                }
                if (rec.blob) {
                  const blobUrl = URL.createObjectURL(rec.blob);
                  fns.loadImageFromUrl(blobUrl).then(img => { cur.imgEl = img; fns.rebuildImageProxies?.(); fns.kickRender(); }).catch(() => {});
                } else if (rec.sourceUrl) {
                  fns.loadImageFromUrl(rec.sourceUrl).then(img => { cur.imgEl = img; fns.rebuildImageProxies?.(); fns.kickRender(); }).catch(() => {});
                }
              }).catch(() => {});
            });
          }
        } else if (!canReuse && !restoredLayer.imgUrl && restoredLayer.imgSessionKey) {
          // A migrated logo whose bitmap could not be copied to `img-<id>` — see
          // adoptLogoMedia. The source record it points at is never deleted, so
          // reading it here keeps the picture instead of leaving a blank layer.
          fns.sessionGet(restoredLayer.imgSessionKey).then(rec => {
            const cur = ctx.imageLayers[id];
            if (!cur || cur.imgEl) return;
            const src = rec?.dataUrl || (rec?.blob ? URL.createObjectURL(rec.blob) : null);
            if (!src) return;
            fns.loadImageFromUrl(src).then(img => { cur.imgEl = img; fns.rebuildImageProxies?.(); fns.kickRender(); }).catch(() => {});
          }).catch(() => {});
        } else if (!canReuse && restoredLayer.imgUrl?.startsWith('blob:') && !restoredLayer.isVideo && !restoredLayer.isLottie) {
          fns.sessionGet(`img-${id}`).then(rec => {
            if (!rec?.blob) return;
            const cur = ctx.imageLayers[id];
            if (!cur || cur.imgEl) return;
            const blobUrl = URL.createObjectURL(rec.blob);
            fns.loadImageFromUrl(blobUrl).then(img => { cur.imgEl = img; fns.rebuildImageProxies?.(); fns.kickRender(); }).catch(() => {});
          }).catch(() => {});
        }
      }
    }
    // Decide whether primary 'photo' layer should exist.
    // Old templates/saves have no photoLayerIds key → include 'photo' for compat.
    // New saves only include 'photo' if it was present when saved (supports intentional deletion).
    const savedPhotoIds = Array.isArray(s.photoLayerIds) ? s.photoLayerIds : null;
    const restorePrimary = savedPhotoIds === null || savedPhotoIds.includes('photo');
    ctx.photoLayerIds = [];
    if (restorePrimary) {
      // The primary layer is a special case: its live render reads module-level
      // globals (imgWarmth, …), not photoLayers.photo, so those globals
      // stay authoritative for the fields they mirror — see syncPrimaryPhotoGlobals
      // and drawPhotoLayer's `id === 'photo'` branch.
      //
      // Everything ELSE, though, only exists on the layer object, and used to be
      // dropped: this block rebuilt the layer field-by-field from the globals and
      // then copied back exactly two properties, opacity and blendMode. Anything
      // outside that hand-written list was silently lost on every load — most
      // visibly `fx`, so a template specifying a GPU effect (Space: 'sinewave')
      // loaded with fx: null and rendered without it. `visible` had the same
      // problem, pinned to true regardless of what was saved.
      //
      // Inverted here: start from the saved layer, let the globals win for the
      // fields they own, then attach runtime handles. A field added to the layer
      // model now round-trips automatically instead of needing to be remembered
      // in two places. Secondary layers already restored this way, which is why
      // they kept their fx and this one didn't.
      const fromGlobals = {
        // Placement fields are read straight from the SAVE, not from ctx: the
        // module globals that used to mirror them were deleted with Full/Inset.
        // They are migration input only — migrateToFrameContent turns them into
        // a frame the first time the layer's geometry is requested — but they
        // must still reach the layer object, or an old flat save (no
        // photoLayersData) would lose its framing and snap to full-bleed.
        imgFit: s.imgFit, imgInsetScale: s.imgInsetScale, imgCoverZoom: s.imgCoverZoom,
        imgFocusX: s.imgFocusX, imgFocusY: s.imgFocusY,
        imgMotion: ctx.imgMotion, imgDriftSpeed: ctx.imgDriftSpeed,
        imgReactAudio: ctx.imgReactAudio, imgReactIntensity: ctx.imgReactIntensity,
        imgTexture: ctx.imgTexture, imgPixelBlock: ctx.imgPixelBlock,
        imgExposure: ctx.imgExposure, imgBrightness: ctx.imgBrightness,
        imgContrast: ctx.imgContrast, imgSaturation: ctx.imgSaturation, imgWarmth: ctx.imgWarmth,
        imgIntroAnimate: ctx.imgIntroAnimate, imgAnimStyle: ctx.imgAnimStyle, imgRotation: ctx.imgRotation,
      };
      // Underscore-prefixed keys are runtime handles and caches (image elements,
      // grade canvases). They must never come from persisted data — a stale one
      // would point at a released object.
      // migratePhotoFields normalises the vocabulary: a save written before
      // Stage C step 2 carries imgWarmth/imgMotion/etc, a newer one carries
      // warmth/motion. Whichever arrives, the layer ends up canonical.
      // `_templateAsset` is kept: it is a URL, not a runtime handle, and the
      // blanket underscore filter was dropping it. Secondary layers restore
      // their whole record and kept theirs, so only the PRIMARY layer lost the
      // one field that says where its image came from — which is why restoring
      // a scene put every layer back except that one, leaving the previous
      // template's picture under the restored template's design.
      const savedPrimary = migratePhotoFields(Object.fromEntries(
        Object.entries(s.photoLayersData?.photo || {})
          .filter(([k]) => !k.startsWith('_') || k === '_templateAsset')
      ));
      // fromGlobals is now a FALLBACK, not an override.
      //
      // It used to win over the saved layer, which was right while the renderer
      // read the globals — but the draw path now reads photoLayers.photo (Stage
      // C step 1, slices 4a-4c), so letting the globals win means restoring a
      // scene from data the renderer no longer consults. Worse, a global that
      // failed to load (imgIntroAnimate has no `??` fallback in applySettings)
      // would be spread over a perfectly good saved value as `undefined`.
      //
      // Still needed for older saves and templates, which carry the flat
      // globals and no photoLayersData.photo at all — for those, savedPrimary
      // is empty and the globals are the only description of the scene.
      const hasSavedPrimary = Object.keys(savedPrimary).length > 0;
      ctx.photoLayers.photo = {
        ...C.PHOTO_LAYER_DEFAULTS,
        // migrated: fromGlobals is keyed by the LEGACY names (imgWarmth, …)
        // because that is the shape of the ctx accessors and of an old flat
        // save. Spreading it raw put legacy keys straight onto the layer, so
        // the canonical fields the renderer reads stayed at their defaults —
        // a template's grading, motion and texture silently did nothing.
        ...(hasSavedPrimary ? savedPrimary : migratePhotoFields(fromGlobals)),
        // The INCOMING scene decides what the primary shows — never the one
        // being replaced. This used to read `_imgEl: ctx.bgImage, _videoEl:
        // ctx.bgVideo, bgVideoUrl: ctx.bgVideoUrl, …`, carrying the outgoing
        // scene's media onto the new layer and then (via the sync below)
        // straight back out to the globals the renderer actually draws from.
        // Nothing downstream ever cleared them, so a template that declared
        // no primary media of its own simply kept showing the previous
        // template's background — the palm trees that survived every switch.
        //
        // `preserveMedia` is the one case that legitimately reuses the live
        // handles: an aspect-ratio switch or an undo re-applies the SAME
        // scene, and dropping decoded media there would refetch for nothing.
        // Mirrors what secondary layers already do with knownMediaFor().
        _imgEl: preserveMedia ? ctx.bgImage : null,
        _videoEl: preserveMedia ? ctx.bgVideo : null,
        _gradeCache: { key: '', canvas: null },
        _tornEdgeCache: null, _videoFrameCanvas: null,
        visible: savedPrimary.visible !== false,
      };
      // The layer is authoritative now, so push it back OUT to the globals it
      // mirrors, rather than the other way round. Keeps every remaining
      // global-reader (getPhotoIntroProgress) agreeing with the layer.
      fns.syncPrimaryPhotoGlobalsFromLayer?.();
      // Then hand the primary's media decision to the one function that owns
      // those globals. It clears first and applies second, so the window where
      // a stale background could still be on the canvas does not exist.
      //
      // The scene-level bgVideoUrl is the legacy home for the primary's video
      // (a flat save, or a template that predates photoLayersData) — fall back
      // to it so those keep working through the same single decision.
      const primaryForResolve = {
        ...ctx.photoLayers.photo,
        bgVideoUrl: ctx.photoLayers.photo.bgVideoUrl || s.bgVideoUrl || null,
        bgVideoDisplayName: ctx.photoLayers.photo.bgVideoDisplayName || s.bgVideoDisplayName || null,
      };
      fns.setPrimaryBackground?.(resolveLayerMedia({ layerData: primaryForResolve }), { preserveMedia });
      ctx.photoLayerIds.push('photo');
    }
    // Restore secondary photo layers
    if (savedPhotoIds && s.photoLayersData) {
      for (const id of savedPhotoIds) {
        if (id === 'photo') continue;
        const prevLayer = ctx.photoLayers[id];
        if (!ctx.photoLayerIds.includes(id)) ctx.photoLayerIds.push(id);
        const migrated = migratePhotoFields(s.photoLayersData[id] || {});
        // Video also falls back to a URL comparison when its token is
        // unknown; static images have no such field and rely on the token
        // alone — see the `preserveMedia`/`mediaByToken` comment above.
        const knownMedia = knownMediaFor(migrated);
        const canReuseVideo = preserveMedia && !!(
          knownMedia?.videoEl || (prevLayer?._videoEl && prevLayer.bgVideoUrl === migrated.bgVideoUrl)
        );
        const canReuseImg = preserveMedia && !!knownMedia?.imgEl;
        ctx.photoLayers[id] = {
          ...C.PHOTO_LAYER_DEFAULTS, ...migrated,
          _imgEl: canReuseImg ? knownMedia.imgEl : null,
          _videoEl: canReuseVideo ? (knownMedia?.videoEl || prevLayer._videoEl) : null,
          _decodeCanvas: null,
          _gradeCache: { key: '', canvas: null },
          _tornEdgeCache: null, _videoFrameCanvas: null,
          // A performance.now()-relative timestamp (see getLayerIntroProgress),
          // meaningless the moment the page reloads since that clock's epoch
          // resets — but nothing stripped it from the saved layer like the
          // primary photo's restore already does for every `_`-prefixed field.
          // A stale value here made `elapsed` permanently negative for the
          // whole play session (this session's origin hasn't caught up to a
          // multi-minute-old timestamp yet), clamping the layer's intro
          // progress to 0 — invisible for the entire clip, reappearing the
          // instant playback stopped and the idle "always full opacity" path
          // took back over. Reported live: a Pexels video layer with intro
          // animate on vanished for the whole 20s clip on a hard refresh.
          _introStartMs: null,
        };
        if (!ctx.layerOrder.includes(id)) {
          const photoIdx = ctx.layerOrder.indexOf('photo');
          if (photoIdx >= 0) ctx.layerOrder.splice(photoIdx, 0, id);
          else ctx.layerOrder.unshift(id);
        }
      }
    }
    // Prune photo-layer OBJECTS left over from a previously-loaded scene.
    // photoLayerIds is rebuilt from scratch above, and imageLayers already
    // does this (see removeImageLayer loop earlier) — but ctx.photoLayers,
    // the map, was never cleared, so a secondary or icon layer from the last
    // template survived in it. Invisible until rehydrateIconLayers started
    // walking the map and redrawing anything with an iconFile: that is how
    // one template's streaming icons bled onto another. The primary 'photo'
    // is exempt — it is a permanent slot, reset not deleted.
    for (const id of Object.keys(ctx.photoLayers)) {
      if (id === 'photo' || ctx.photoLayerIds.includes(id)) continue;
      delete ctx.photoLayers[id];
      const lo = ctx.layerOrder.indexOf(id);
      if (lo !== -1) ctx.layerOrder.splice(lo, 1);
    }
    // Remove stale panels then mount all active.
    //
    // Every layer kind, not just photo. This checked isPhotoLayer only, so a
    // TEXT layer belonging to a template that is no longer applied kept its
    // card forever. Applying four templates in a row left 16 orphan cards out
    // of 24, and because applySettingsObject walks and rebuilds the panel DOM,
    // each apply got slower than the last: measured 691ms on a 1-photo-layer
    // template early in a session against 2202ms later on, with the DOM having
    // grown from 46 cards to 70 in between. The scene was correct throughout —
    // the orphans are invisible, they just never left.
    const liveLayers = new Set([
      ...ctx.photoLayerIds, ...ctx.layerIds, ...ctx.imageLayerIds, 'wave',
    ]);
    document.querySelectorAll('.layer-card[data-layer]').forEach(card => {
      if (!liveLayers.has(card.dataset.layer)) card.remove();
    });
    ctx.photoLayerIds.forEach(id => fns.mountPhotoLayerPanel(id));
    // Re-normalize layerOrder now that all IDs are final. Use the original saved order so
    // custom positions (wave below an image, etc.) survive — earlier normalizations strip
    // image/photo IDs because those arrays aren't populated yet at that point.
    ctx.layerOrder = normalizeLayerOrder(
      Array.isArray(s.layerOrder) ? s.layerOrder : ctx.layerOrder,
      { layerIds: ctx.layerIds, imageLayerIds: ctx.imageLayerIds, photoLayerIds: ctx.photoLayerIds }
    );
    // ── The logo stops existing ────────────────────────────────────────────
    // `pendingLogo` (resolved much further up) is folded into an ordinary,
    // freshly-id'd image-overlay layer here, and any 'logo' left in the stack is
    // dropped — so no code path downstream of a load ever observes one.
    //
    // It runs HERE, and not next to the resolution above, because everything in
    // between would undo it: the imageLayers restore PRUNES any id the save
    // doesn't list (the new layer is by definition not listed), and the
    // normalizeLayerOrder call immediately above re-inserts 'logo' into the
    // order. This is the first point at which both are final.
    //
    // Gated on the logo being IN the stack, or having art of its own — not on
    // the save merely carrying logo* keys. Every pre-merge save has those,
    // including the ones written for people who never had a logo (they were
    // serialised unconditionally), so migrating on their presence alone
    // littered every scene with an empty image layer.
    //
    // A CATALOG template apply is the one case that can supply art from outside
    // the save: twelve shipped templates carry their wordmark in the template's
    // own `logo` column rather than in `imageOverlayAssets`. That URL is handed
    // in as `opts.template.logoUrl` and becomes the new layer's assetUrl, so the
    // art lands in a generic layer directly — the old two-step (skip the
    // migration, then fill a singleton, then migrate on the NEXT load) is gone,
    // along with the window in which a scene had a live `imageLayers.logo`.
    const tplLogoUrl = opts.template?.logoUrl || null;
    if (tplLogoUrl) {
      pendingLogo = pendingLogo || { ...C.IMAGE_LAYER_DEFAULTS, ...LEGACY_LOGO_GEOMETRY };
      pendingLogo.assetUrl = tplLogoUrl;
      if (opts.template.logoName) pendingLogo.fileName = opts.template.logoName;
    }
    // A catalog apply must never reach for this browser's `img-logo` record:
    // that bitmap belongs to the previous scene, not to the template.
    const localBitmapAllowed = !opts.template;
    // The rule itself is pure and unit-tested — see decideLogoMigration. It
    // lived inline here first, and the inline version tested `assetUrl` alone,
    // which silently discarded the wordmark of any published template row that
    // carries it in `imgUrl` instead.
    const verdict = decideLogoMigration({
      hasLogoData: !!pendingLogo,
      inLayerOrder: ctx.layerOrder.includes(LOGO_LAYER_ID),
      hasOwnArt: logoHasOwnArt(pendingLogo),
      isTemplateApply: !!opts.template,
      fromTemplate: !!opts.fromTemplate || !!opts.template,
    });
    if (verdict === 'migrate') installMigratedLogo(pendingLogo, ctx, fns, { localBitmap: localBitmapAllowed });
    // A scene that did NOT migrate must not be left holding an id nothing in
    // imageLayers answers to — a saved order can name 'logo' (normalizeLayerOrder
    // keeps it, deliberately, so the check above can see it) while the verdict
    // was 'skip' or 'check-storage'.
    if (ctx.layerOrder.includes(LOGO_LAYER_ID)) {
      ctx.layerOrder = ctx.layerOrder.filter(id => id !== LOGO_LAYER_ID);
    }
    // Old saves whose layerOrder predates the logo ever being in it — see
    // migrateLogoWhenBitmapExists. decideLogoMigration guarantees this is never
    // reached for a template apply, where the incoming design decides what is
    // in the scene, not this browser's storage.
    if (verdict === 'check-storage') void migrateLogoWhenBitmapExists(pendingLogo, ctx, fns);
    fns.syncLayerForm();
    fns.syncWaveUI();
    // The primary layer's video used to be restored here, with a guard that
    // had to be widened every time a new bleed shape was reported (the last
    // one: "open-mic's clip stayed on screen after applying Blitz"). It now
    // goes through fns.setPrimaryBackground above, along with the image and
    // the empty case — one decision, made once, that clears before it applies.
    // Restore Pexels / non-blob video URLs and cached images for secondary photo layers
    if (savedPhotoIds && s.photoLayersData) {
      for (const id of savedPhotoIds) {
        if (id === 'photo') continue;
        const pl = ctx.photoLayers[id];
        if (pl?.bgVideoUrl && !pl.bgVideoUrl.startsWith('blob:') && !pl._videoEl) {
          fns.applyLoadedVideo(pl.bgVideoUrl, pl.bgVideoDisplayName || 'Video', { revoke: false, persist: false, layerId: id, resetPlacement: false });
        } else if (pl?.bgVideoUrl?.startsWith('blob:') && !pl._videoEl) {
          fns.sessionGet(`vid-${id}`).then(vidRec => {
            if (!vidRec?.blob || ctx.photoLayers[id]?._videoEl) return;
            const url = URL.createObjectURL(vidRec.blob);
            fns.applyLoadedVideo(url, vidRec.name || 'Video', { revoke: false, persist: false, layerId: id, resetPlacement: false });
          }).catch(() => {});
        } else if (!pl?._imgEl && !pl?._videoEl) {
          const templateAsset = s.photoLayersData[id]?._templateAsset;
          fns.sessionGet(`img-${id}`).then(async (imgRec) => {
            if (ctx.photoLayers[id]?._imgEl || ctx.photoLayers[id]?._videoEl) return;
            const staleFlattened = !!imgRec?.sourceUrl && imgRec.blob?.type === 'image/jpeg'
              && /\.(png|webp|gif)(\?|$)/i.test(imgRec.sourceUrl);
            if (imgRec?.blob && !staleFlattened) {
              const blobUrl = URL.createObjectURL(imgRec.blob);
              const img = new Image();
              const animated = /gif|webp/i.test(imgRec.blob.type || '');
              if (animated) img.dataset.tvAnimated = '1';
              img.onload = () => {
                if (!animated) URL.revokeObjectURL(blobUrl);
                // sessionSourceUrl is passed even though the blob is what gets
                // used here: it backfills _imgSourceUrl onto the layer (see
                // applyLoadedImage) for scenes saved before that field existed.
                // The browser that originally loaded the image still has the
                // URL in its IndexedDB record, so opening the scene there once
                // is enough to sync it out to every other device.
                fns.applyLoadedImage(img, imgRec.name || 'Image', { layerId: id, resetFocus: false, skipSessionCache: true, sessionBlob: imgRec.blob, sessionSourceUrl: imgRec.sourceUrl || null });
              };
              img.src = blobUrl;
            } else if (imgRec?.sourceUrl) {
              try {
                const img = await fns.loadImageFromUrl(imgRec.sourceUrl);
                fns.applyLoadedImage(img, imgRec.name || 'Image', { layerId: id, resetFocus: false, skipSessionCache: true, sessionSourceUrl: imgRec.sourceUrl });
              } catch (_) {}
            } else if (/^https?:\/\//i.test(s.photoLayersData[id]?._imgSourceUrl || '')) {
              // Same situation as the _templateAsset branch below, for images
              // that never came from a template: the blob lives only in the
              // originating browser's IndexedDB, so a synced session has the
              // layer but no picture. _imgSourceUrl is the remote URL recorded
              // on the layer at load time (see applyLoadedImage) precisely so
              // it survives the sync that the blob cannot.
              try {
                const remoteUrl = s.photoLayersData[id]._imgSourceUrl;
                const img = await fns.loadImageFromUrl(remoteUrl);
                fns.applyLoadedImage(img, s.photoLayersData[id]?._imgName || 'Image', { layerId: id, resetFocus: false, sessionSourceUrl: remoteUrl });
              } catch (_) {}
            } else if (templateAsset) {
              // No cached blob for THIS browser/session — image blobs are never
              // cloud-synced (only the small settings JSON is), so a session that
              // received these settings via sync but never itself ran the original
              // "apply template" flow has nothing in IndexedDB. Re-fetch the
              // template's original asset from Supabase Storage instead of leaving
              // the layer permanently imageless (this is exactly what _templateAsset
              // is for — see the equivalent fallback in main.js's applyTemplate()).
              try {
                const assetUrl = fns.templateAssetUrl(templateAsset);
                const img = await fns.loadImageFromUrl(assetUrl);
                fns.applyLoadedImage(img, s.photoLayersData[id]?._imgName || id, { layerId: id, resetFocus: false, sessionSourceUrl: assetUrl });
              } catch (_) {}
            }
          }).catch(() => {});
        }
      }
    }
  } catch (err) {
    console.warn('[settings] applySettingsObject failed:', err);
  } finally {
    // `locked` is DATA, and it lands here — but the UI that enforces it was
    // built earlier, when every card mounted with locked still false. So a
    // scene restored with locked layers came back with the lock shown in the
    // nav and all ~90 controls per card live. Re-assert once the data is in.
    //
    // In `finally`, not on the happy path: a restore that threw half way must
    // not leave a locked layer editable. Ids come from the DOM so this cannot
    // drift from whatever cards actually exist.
    const relock = ctx?.applyLayerLockUI || window.__tvApp?.applyLayerLockUI;
    if (relock) {
      document.querySelectorAll('.layer-card[data-layer]').forEach(c => relock(c.dataset.layer));
      relock('wave');
    }
  }
}
