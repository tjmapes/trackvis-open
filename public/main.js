import { sessionPut, sessionGet, sessionDelete, myTplGet } from './storage-db.js';
import { initExportPipeline } from './export-pipeline.js';
import { initPexelsPicker, openPexelsPicker } from './pexels.js';
import { initStreamingIcons, initIconLayerPanel, rehydrateIconLayers } from './streaming-icons.js';
import { refreshIcons, setIcon } from './icons.js';
import { FONT_FAMILIES } from './fonts.js';
import { centeredPlacement } from './text-presets.js';
import {
  buildTextLayerPanelHTML,
  buildImageLayerPanelHTML,
  buildPhotoLayerPanelHTML,
} from './layer-panel-html.js';
import { initElementsPicker } from './elements-picker.js';
import { paintImageOverlayContent } from './shape-render.js';
import { initShapesPicker } from './shapes-picker.js';
import { mountShapeControls } from './shape-panel.js';
import { initMediaSourceChooser, openMediaSourceChooser } from './media-source.js';
import { syncMediaThumb, scheduleMediaThumb } from './media-thumb.js';
import { queueProxy, cancelProxy, recallProxy, rememberProxy, purgeOrphanVideoCache, cacheLayerVideo as storeLayerVideo } from './video-proxy.js';
import { initVideoTrim, openVideoTrim } from './video-trim-panel.js';
import { initAudioTransport, sync as syncAudioTransport, syncPlayIcon, syncClipHandles } from './audio-transport.js';
import { isSourceTooLong, MAX_SOURCE_SEC, effectiveVideoStart, hasAudibleSignal, shouldCacheOriginal, formatTime as fmtClock, videoSizeVerdict, MAX_VIDEO_MB } from './video-trim-math.js';
import { initAddLayerMenu } from './add-layer-menu.js';
import { photoInsertIndex } from './layer-order-math.js';
import { waveCount, waveGap, barCountFor } from './wave-density.js';
import { EXTRA_WAVE_STYLES, EXTRA_STYLE_BASE, CENTRED_EXTRA_STYLES } from './wave-extra.js';
import { WAVE_STYLES, TALL_STYLES } from './wave-styles.js';
import { layersMissingAssets } from './template-publish-check.js';
import { reportPublishSuccess, reportPublishFailure } from './publish-feedback.js';
import { scaleImageToDataUrl } from './image-scale.js';
import { proxiedMediaUrl } from './pexels-url.js';
import { reconcileGrid, deferIfHidden, flushGridBuilds } from './card-grid-dom.js';
import { templatePhotoLayerIds, startTemplateAssetLoads, templateAssetUrl, sameTemplateAsset, nextLayerProvenance } from './template-layers.js';
import { initLottiePicker } from './lottie-picker.js';
import { initMyTemplates } from './my-templates.js';
import { showToast } from './toast.js';
import {
  buildSettingsSnapshot,
  applySettingsObject,
  normalizeLayerOrder as _normalizeLayerOrder,
  normalizeAnimStyle,
} from './settings-snapshot.js';
import { LEGACY_LOGO_STORAGE_KEY } from './logo-layer-migration.js';
import { rectFromPhotoLayer, drawRectFromPhotoLayer, photoLayerFromRect, cropPhotoFrameFromRect, photoFrameFromRect, contentPhotoFromRect, applyMotionToRect, ensureFrameContent, MIN_REACH_PX } from './photo-rect-math.js';
import { frameRect, isFullFrame, clampFrame, migrateToFrameContent, clampContent, naturalFrame, fitFrameToMedia, FULL_FRAME, DEFAULT_CONTENT } from './frame-content-math.js';
import { migratePhotoFields, addLegacyPhotoFieldAliases } from './photo-field-migration.js';
import { buildTornEdgePoints, TORN_EDGE_FLUTTER_FPS_DEFAULT, TORN_EDGE_SPEED_MAX } from './torn-edge-math.js';
import {
  introStaggerMs as introStaggerMsFor,
  easedIntroProgress,
  layerIntroProgress,
  layerExitAlpha,
  introAnimTransform as introAnimTransformPure,
} from './intro-timing-math.js';
import { legacyFrameContent } from './legacy-frame.js';
import { mountTextDecorationControls, setDecoration as setTextDecoration, setBackgroundAvailable as setTextBgAvailable } from './text-decoration-panel.js';
import { mountMaskGrid, getMaskPath2D, maskHoverPreview } from './mask-panel.js';
import { maskTransform } from './mask-math.js';
import { isAnimatedSource, ANIMATION_SNIFF_BYTES } from './animated-media.js';
import { initFabricOverlay, onFrameGeometryChanged, onViewportScaleChanged, isFabricOverlayActive, rebuildTextProxies, rebuildPhotoProxies, rebuildImageProxies, repositionWaveProxy, rebuildAllProxies, exitCropMode, isCropMode } from './fabric-overlay.js';
import { createUndoStack } from './undo-stack.js';
import { computePeaks } from './waveform-peaks-math.js';
import { drawPeakBars } from './waveform-bars-draw.js';
import { initAutomationLane } from './automation-lane-view.js';
import { colorForLayer } from './automation-lane-math.js';

window.addEventListener('unhandledrejection', (e) => {
  console.error('[unhandled rejection]', e.reason);
});

const stageWrap = document.getElementById('stageWrap');
const canvas    = document.getElementById('stage');
// `ctx` is `let` (not const) so per-layer GPU effects can transiently redirect
// drawing to an offscreen buffer inside drawVisualLayer(). Outside that (flag
// off), it always points at the main canvas 2D context.
let ctx         = canvas.getContext('2d');
if (!ctx) {
  document.body.innerHTML = '<div style="padding:2rem;color:#fff;font-family:sans-serif">Your browser could not initialize the canvas. Try refreshing or using a different browser.</div>';
  throw new Error('canvas.getContext("2d") returned null');
}
const EMBED_MODE = document.documentElement.classList.contains('embed-mode');
const embedParams = new URLSearchParams(window.location.search);
const EMBED_TEMPLATE_ID = embedParams.get('template');
const SNAPSHOT_MODE = embedParams.get('snapshot') === '1';
const recBadge  = document.getElementById('recBadge');
const recLabel  = document.getElementById('recLabel');
const playBtn       = document.getElementById('playBtn');
const genBtn        = document.getElementById('genBtn');
const toolbarExportEl = document.getElementById('toolbarExport');
const navDownloadBtn  = document.getElementById('navDownloadBtn');
const saveFrameBtn  = document.getElementById('saveFrameBtn');
const exportAllBtn  = document.getElementById('exportAllBtn');
const hint          = document.getElementById('hint');
const exportPanelHint = document.getElementById('exportPanelHint');
if (exportPanelHint && hint) {
  new MutationObserver(() => { exportPanelHint.textContent = hint.textContent; })
    .observe(hint, { childList: true, characterData: true, subtree: true });
}
const timelineCanvas = document.getElementById('timeline');
const timelineCtx = timelineCanvas.getContext('2d');
const mobileTimelineCanvas = document.getElementById('mobileTimeline');
const mobileTimelineCtx = mobileTimelineCanvas?.getContext('2d');

const CONVERT_URL = '/convert';
const MIN_CLIP_SEC = 5;
const MAX_CLIP_SEC = 20;
const DEFAULT_CLIP_SEC = 10;
const STORAGE_KEY = 'trackvis-settings';
const THEME_KEY = 'trackvis-theme';
const LEGACY_STORAGE_KEYS = {
  'wave-visualizer-settings': STORAGE_KEY,
  'songvis-theme': THEME_KEY,
};

function migrateStorageKeys() {
  if (EMBED_MODE) return;
  for (const [oldKey, newKey] of Object.entries(LEGACY_STORAGE_KEYS)) {
    const val = localStorage.getItem(oldKey);
    if (val !== null && localStorage.getItem(newKey) === null) {
      localStorage.setItem(newKey, val);
    }
  }
  // Kept for the logo→image-layer migration, not for the logo. This is the
  // oldest of the three places a legacy logo bitmap can live, and
  // settings-snapshot.js's adoptLogoMedia reads the newer of the two keys — so
  // dropping this copy forward would lose the picture outright for anyone who
  // has not opened the app since that rename.
  const legacyLogo = localStorage.getItem(LEGACY_LOGO_KEY);
  if (legacyLogo && !localStorage.getItem(LEGACY_LOGO_STORAGE_KEY)) {
    localStorage.setItem(LEGACY_LOGO_STORAGE_KEY, legacyLogo);
  }
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('wa-dark', theme === 'dark');
  document.documentElement.classList.toggle('wa-light', theme === 'light');
  localStorage.setItem(THEME_KEY, theme);
}

function toggleTheme() {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  if (!localStorage.getItem(THEME_KEY)) setTheme(e.matches ? 'dark' : 'light');
});
// The pre-rename localStorage key for a legacy logo bitmap. Migration input
// only — see migrateStorageKeys() and settings-snapshot.js's adoptLogoMedia.
const LEGACY_LOGO_KEY = 'wave-visualizer-logo';
const SNAP_THRESHOLD = 0.028;
const CANVAS_TEXT_MARGIN = 0.06;
window.addEventListener('keydown', e => {
  // Escape leaves crop mode. Registered here rather than on the overlay canvas
  // because the canvas is not focusable, so it never receives key events.
  if (e.key === 'Escape' && isCropMode()) { exitCropMode(); e.stopPropagation(); }
});

let layerIds = ['text1', 'text2', 'text3'];
let imageLayerIds = [];
let imageLayers = {};
// bgColor was missing here even though drawImageOverlayLayer has always honoured
// it — the logo carried it as one of its bespoke fields. Declaring it makes the
// capability real for every image layer, which is what lets the logo merge in
// without keeping a special case.
const IMAGE_LAYER_DEFAULTS = { x: 0.5, y: 0.5, scale: 0.7, opacity: 1.0, motion: 'off', motionReact: true, motionIntensity: 50, driftSpeed: 1, brightness: 100, contrast: 100, saturation: 100, warmth: 0, visible: true, imgUrl: null, blendMode: 'normal', blendOpacity: 1.0, isVideo: false, rotation: 0, introAnimate: false, introAnimStyle: 'fade', anchorY: 'center', locked: false, bgColor: null, customLabel: null, shape: null };
const PHOTO_LAYER_DEFAULTS = {
  // Placement (Stage C step 3). `frame` is the mask in artboard fractions,
  // `content` is how the media sits inside it — see frame-content-math.js.
  // Both start null and are filled by the lazy migration in ensureFrameContent
  // the first time the layer's media size is known. Null rather than a literal
  // matters: these defaults are spread into every layer, so a shared object
  // here would alias one frame across all of them.
  frame: null, content: null,
  motion: 'off', driftSpeed: 1.0, motionReact: false, motionIntensity: 50,
  texture: 'off', pixelBlock: 12, fx: null,
  exposure: 0, brightness: 100, contrast: 100, saturation: 100, warmth: 0,
  introAnimate: true, introAnimStyle: 'fade',
  rotation: 0, visible: true, locked: false,
  bgVideoUrl: null, bgVideoDisplayName: null,
  // Where this layer's video starts playing within its own source, in
  // seconds. Per LAYER, not per scene: clipStart/clipDuration are the
  // song's window and there is only one song, but a scene can hold
  // several videos that each need their own in-point.
  videoStart: 0,
  opacity: 1.0, blendMode: 'normal',
  // Shape mask (mask-panel.js) and torn edge. Declared here even though both
  // are null/undefined by default, because this object is also used as an
  // ALLOW-LIST: applyDefaultLayout filters incoming fields by
  // `k in PHOTO_LAYER_DEFAULTS`, so a field missing from it is silently
  // dropped — a template that declared a mask lost it on that path.
  maskShape: null, maskFit: null, tornEdgeSpeed: null,
  customLabel: null,
  _introStartMs: null,
};
// A photo layer's non-serialised runtime state: the live media elements and the
// render caches. Underscore-prefixed by convention so the persistence layer
// strips them (see the `!k.startsWith('_')` filters in settings-snapshot.js).
//
// Factored out because the same literal was spelled out at four call sites, and
// an omitted cache field fails silently rather than loudly — a missing
// `_gradeCache` just means grading re-renders from scratch every frame.
function photoLayerRuntime() {
  return {
    _imgEl: null, _videoEl: null,
    _gradeCache: { key: '', canvas: null },
    _tornEdgeCache: null, _videoFrameCanvas: null,
  };
}

function makePhotoLayer(overrides = {}) {
  return { ...PHOTO_LAYER_DEFAULTS, ...photoLayerRuntime(), ...overrides };
}

let photoLayerIds = ['photo'];
// The primary layer exists from module init and is never removed (see
// removePhotoLayer's guard), so `photoLayers.photo` is always a real object.
//
// It used to start as `{}`, which is why every write to the primary layer is
// wrapped in `if (photoLayers.photo)` — those guards exist because the object
// was created lazily by whichever path happened to run first. That laziness is
// also what let the primary layer's data and its module-global mirror disagree:
// a write arriving before the object existed updated only the global. Making
// the object unconditional is the precondition for the mirror going away
// entirely.
let photoLayers = { photo: makePhotoLayer() };
const VISUAL_LAYER_IDS = ['photo', 'text1', 'text2', 'text3', 'wave'];
function isPhotoLayer(id) { return id === 'photo' || id.startsWith('photo_'); }
function getVisualLayerIds() { return [...photoLayerIds, ...imageLayerIds, ...layerIds, 'wave']; }
function isTextLayer(id) { return layerIds.includes(id); }
function isImageLayer(id) { return !!imageLayers[id]; }
const LEGACY_LAYER_ORDER = ['text3', 'text2', 'text1', 'wave', 'photo'];
const LEGACY_LAYER_MAP = { tagline: 'text1', artist: 'text2', title: 'text3' };
const LAYER_DEFAULTS = {
  text1: { text: 'New release', x: 0.5, y: 0.111, size: 64, color: '#fdd835', family: 'instrument-sans', bold: true,  italic: false, textTransform: '', animate: true, visible: true, locked: false, rotation: 0, loopEffect: 'off', marqueeSpeed: 100, breatheSpeed: 50, shakeIntensity: 50, glowIntensity: 50, shadow: 0, motion: 'off', motionIntensity: 50, motionReact: false, driftSpeed: 1, introAnimStyle: 'fade-up' },
  text2: { text: 'Artist name', x: 0.5, y: 0.165, size: 30, color: '#ffffff', family: 'instrument-sans', bold: false, italic: false, textTransform: '', animate: true, visible: true, locked: false, rotation: 0, loopEffect: 'off', marqueeSpeed: 100, breatheSpeed: 50, shakeIntensity: 50, glowIntensity: 50, shadow: 0, motion: 'off', motionIntensity: 50, motionReact: false, driftSpeed: 1, introAnimStyle: 'fade-up' },
  text3: { text: 'Song name',   x: 0.5, y: 0.218, size: 63, color: '#ffffff', family: 'instrument-sans', bold: false, italic: false, textTransform: '', animate: true, visible: true, locked: false, rotation: 0, loopEffect: 'off', marqueeSpeed: 100, breatheSpeed: 50, shakeIntensity: 50, glowIntensity: 50, shadow: 0, motion: 'off', motionIntensity: 50, motionReact: false, driftSpeed: 1, introAnimStyle: 'fade-up' },
};

// Baked-in starting layout for new visitors (no image or track).
//
// Genuinely blank, on purpose: white background, no wave, no starter text —
// the reset explicitly asked for over the previous placeholder-copy template
// ("New release" / "Artist name" / "Song name" plus a visible wave), for
// BOTH first boot and New Scene. bgColor and waveVisible are enough to fix
// this by themselves, since neither path overrides them afterward; the
// starter text needs stripStarterTextLayers() below because LAYER_DEFAULTS'
// three keys are structural (the layer model has exactly text1/text2/text3,
// not an arbitrary count — see the "unlimited layers" note elsewhere), so
// they cannot simply be left out of DEFAULT_LAYOUT the way bgColor can be
// changed in place.
const DEFAULT_LAYOUT = {
  currentRatio: 'story',
  bgColor: '#ffffff',
  lastColor: '#ffffff',
  imgExposure: 0,
  imgBrightness: 100,
  imgContrast: 100,
  imgSaturation: 100,
  imgWarmth: 0,
  imgMotion: 'pulse',
  imgTexture: 'grain',
  imgPixelBlock: 12,
  sceneBeatFlash: false,
  sceneBeatFlashIntensity: 50,
  imgReactAudio: true,
  imgReactIntensity: 100,
  textAlignMode: 'center',
  textShadowEnabled: true,
  introAnimEnabled: true,
  imgIntroAnimate: true,
  introDurationMs: 2500,
  textAnimStyle: 'fade-up',
  imgAnimStyle: 'fade',
  layerOrder: [...LEGACY_LAYER_ORDER],
  introOrder: ['text1', 'text3', 'text2'],
  textLayers: structuredClone(LAYER_DEFAULTS),
  rotation: 0,
  waveVisible: false,
  waveStyle: 'line',
  waveColor: '#fdd835',
  waveSize: 0.48,
  waveHeight: 140,
  waveOpacity: 0.95,
  waveGlow: 10,
  waveX: 0.5,
  waveY: 0.78,
};
const DEFAULT_FAMILY = 'instrument-sans';
const FONT_PRESET_MAP = {
  bold:    { family: 'instrument-sans',  bold: true,  italic: false },
  sans:    { family: 'instrument-sans',  bold: false, italic: false },
  serif:   { family: 'instrument-serif', bold: false, italic: true  },
  classic: { family: 'instrument-serif', bold: false, italic: false },
};
const WAVE_REF = 1080;
const EXPORT_CAPTURE_WIDTH = 1080;
const EXPORT_FPS = 24;
const EXPORT_AUDIO_BITRATE = 128000;
const EXPORT_VIDEO_BITRATE_MAX = 8000000;
const EXPORT_VIDEO_BITRATE_MIN = 1500000;
const EXPORT_UPLOAD_SAFETY = 0.70;
const EXPORT_MAX_RECORD_ATTEMPTS_TRIAL = 3;
const MIN_RECORDING_SIZE_RATIO = 0.5;
const MAX_UPLOAD_MB_DEFAULT = 100;
let serverMaxUploadMb = MAX_UPLOAD_MB_DEFAULT;
const MAX_IMAGE_MB = 15;
const MAX_IMAGE_PX = 8192;
const MAX_AUDIO_MB = 50;
const MAX_TRACK_MIN = 10;
// Injected by vite.config.js at build time (timestamp + short SHA). Falls back
// to 'dev' when the raw public/ is served without a Vite build.
const APP_BUILD = typeof __APP_BUILD__ !== 'undefined' ? __APP_BUILD__ : 'dev';
const SESSION_IMAGE_KEY = 'image';
const SESSION_AUDIO_KEY = 'audio';
const SESSION_VIDEO_KEY = 'video';

let trackName  = '';
let imageFileName = '';
let audioFileName = '';
let sessionAudioCache = null;
// Where audioBuf came from — the scene's audio SOURCE, as opposed to its
// provenance. null means silence.
//   { kind: 'file',  name }            an uploaded track (today's only case)
//   { kind: 'layer', layerId, name }   a video layer's own audio
//
// Deliberately NOT called `audioSource`: applyLoadedAudio already takes an
// option by that name meaning 'user' | 'preview' (which session-cache record
// this is), and the two would be indistinguishable at a glance.
//
// Absent from an old save or template means `{ kind: 'file' }` by construction
// — nothing reads this except the layer-audio path, so every existing scene
// behaves exactly as it did.
let audioOrigin = null;
let clipStart  = 0;
let clipDuration = DEFAULT_CLIP_SEC;
let timelinePeaks = [];
let clipEndTimer = null;
let clipDragging = false;
let clipDragStartX = 0;
let clipDragStartClip = 0;
let timelineWidth = 0;
let activeClipCanvas = timelineCanvas;
let activeClipWrap = null;

canvas.width  = 1080;
canvas.height = 1080;

let bgImage    = null;
let bgVideo    = null; // HTMLVideoElement when a video background is loaded
let bgVideoUrl = null; // URL/blob URL for session persistence
let bgVideoDisplayName = null;
// Phase 2 WebCodecs export: when a video layer is driven by a VideoDecoder, its
// decoded frame is painted to an offscreen canvas and set here so the draw path
// samples the canvas instead of seeking the <video>. Null everywhere else, so
// preview + the MediaRecorder path are completely unaffected.
let bgVideoFrameSource = null;
let audioCtx   = null;
let analyser   = null;
let audioSrc   = null;
let audioBuf   = null;
let gainNode   = null;
let isPlaying  = false;
let startedAt  = 0;
let pausedAt   = 0;
let animId     = null;
let appBootstrapping = true;
// Set inside bootApp() when this boot applied a template (gallery pick or
// embed) — the one signal that distinguishes that from a plain reload of an
// ongoing session, which restoreEditorNav needs to know.
let _bootAppliedTemplate = false;

function ensureRenderLoop() {
  if (!animId) loop();
}

function kickRender() {
  if (appBootstrapping) drawFrame();
  else ensureRenderLoop();
}

function revealStage() {
  appBootstrapping = false;
  document.documentElement.classList.remove('stage-booting');
  // Boot is done and every layer panel is built — safe to restore the last-active
  // nav now (doing it earlier left partially-built panels visible → stacked UI).
  if (!EMBED_MODE) window.__tvDesktopEditor?.restoreEditorNav?.({ skipLayer: _bootAppliedTemplate });
  drawFrame();
  ensureRenderLoop();
  if (EMBED_MODE && window.parent !== window) {
    window.parent.postMessage({
      type: 'trackvis-preview',
      action: 'ready',
      templateId: EMBED_TEMPLATE_ID || null,
    }, '*');
  }
}

let waveStyle  = 'dots';
let waveVisible = false;   // opt-in — see applyDefaultLayout
let waveColor  = '#ffffff';
let waveSize   = 0.65;
const _waveExtraState = {};   // per-style memory for the trailing wave styles
let _lastWaveCount = 32;   // the active style's count; the peak overlay matches it
let waveHeight = 140;
let waveOpacity= 0.95;
let _waveDrawAlpha = 0.95; // waveOpacity * introProgress, set per-frame in drawWaveform
let waveGlow   = 10;
let sceneBeatFlash = false;
let sceneBeatFlashIntensity = 50;
let _motionHoverPreview = null;  // { layerId, motion, t0 }
let _motionHoverRAF = null;
let _hoverAnimT = 0;  // seconds, advances during hover preview loop
let drawWaveH  = 140;
let tornEdgeCache = null;
let isGenerating = false;
let exportOverlayActive = false;
let exportAbortController = null;
let recordVideoTrack = null;
let recordCaptureStream = null;
let exportCaptureCanvas = null;
let exportCaptureCtx = null;
let exportKeepAliveOsc = null;
let exportAudioStopAt = 0;
let exportAudioStopTimer = null;
let exportFrameIndex = 0;
let exportFrameTimeSec = 0;
let exportFrameTimer = null;
let exportAudioEpoch = 0;
let exportSuppressRaf = false;
let exportWakeLock = null;
// Precomputed per-frame audio analysis for deterministic export. When set,
// drawFrame() reads freqData/timeData from these tables (indexed by frame)
// instead of the live analyser — decoupling the waveform + audio-reactive
// visuals from wall-clock so exports are identical on any machine / any load.
// Shape: { freqFrames: Uint8Array[], timeFrames: Uint8Array[] } or null.
let exportAudioFrames = null;
let ratioLayouts = {};
let bgColor = '#1a1918';
let textAlignMode = 'left';
let textShadowEnabled = false;
let lastColor = '#ffffff';
let textLayers = structuredClone(LAYER_DEFAULTS);
let introOrder = ['text1', 'text2', 'text3'];
let layerOrder = [...LEGACY_LAYER_ORDER];

// Moved up from their original declaration site (further down this file) so
// they're initialized before the initFabricOverlay() call below can close
// over them — see the TDZ note on that call.
let waveX = 0.5;
let waveY = 0.78;
let waveLocked = false;

// Deferred until here (rather than immediately after `canvas` is created above)
// because it needs `textLayers` — a `let` binding that isn't initialized until
// this line executes; passing it earlier would hit the temporal dead zone.
// Same reasoning applies to waveX/waveY/waveLocked above, which the
// waveAccessors getters/setters close over.
initFabricOverlay({
  realCanvas: canvas,
  textLayers,
  getVisualLayerIds,
  // The real paint order — `[...layerOrder].reverse().forEach(drawVisualLayer)`
  // draws layerOrder[0] LAST (topmost). A getter, not a direct reference:
  // layerOrder is a `let` binding reassigned wholesale by resets (New Scene,
  // ratio switches), so a captured array reference would go stale the same
  // way photoLayerIds already needed a getter for.
  getLayerOrder: () => layerOrder,
  isTextLayer,
  saveSettings,
  kickRender,
  updateRotateUI,
  updateTextSizeUI,
  getTextAlignMode: () => textAlignMode,
  // The real renderer's own text measurement (font family/weight/style,
  // uppercase/lowercase transform, line height) — the Fabric proxy must size
  // itself from this, not from Fabric's own font metrics (Fabric defaults to
  // a system serif with no family/weight set, which can measure a block's
  // width very differently from the actual custom font, especially at an
  // angle — the divergence compounds into a badly offset rotated selection
  // box, a real reported bug).
  measureLayerTextBlock,
  getLayerFontProps,
  photoLayers,
  // A getter, not a raw array reference: photoLayerIds is a `let` binding that
  // gets fully *reassigned* (not just mutated) by applySettingsObject's "New
  // scene" reset path (`photoLayerIds = ['photo']`) — a captured array
  // reference taken once at init time would go stale after that. textLayers
  // above is safe as a direct reference because it's never reassigned, only
  // mutated in place.
  getPhotoLayerIds: () => photoLayerIds,
  isPhotoLayer,
  // A getter, mirroring getPhotoLayerIds: layerIds is reassigned wholesale when
  // a scene loads, so a captured array would go stale. This is the list of text
  // layers the scene ACTUALLY has, which is not the same as the set of keys in
  // textLayers — see rebuildTextProxies.
  getTextLayerIds: () => layerIds,
  // ── Image-overlay layers (stickers, and any non-background image/video).
  // A getter, not a captured array: imageLayerIds is reassigned wholesale by
  // the "New scene" reset, same reason photoLayerIds needs one.
  getImageLayerIds: () => imageLayerIds,
  isImageLayer,
  imageLayerOf: imageOverlayLayerOf,
  // Shared with drawImageOverlayLayer — see imageOverlayNaturalSize.
  getImageLayerMediaSize: (id) => imageOverlayNaturalSize(imageOverlayLayerOf(id)),
  // Read off the control rather than hardcoded: a drag handle should honour the
  // bounds of the slider it stands in for. Same reasoning as getTextSizeRange.
  // (The logo used to declare its own narrower 0.12–0.75 range in hand-written
  // markup; its panel is generated from the shared template now, so it has the
  // same 0.05–1.5 range as every other image overlay.)
  getImageScaleRange: (id) => {
    const el = document.getElementById(`${id}Scale`);
    return el ? { min: parseFloat(el.min), max: parseFloat(el.max) } : { min: 0.05, max: 1.5 };
  },
  // Mirror of updateTextSizeUI for image layers — a corner drag rewrites
  // layer.scale every frame, and without this the Scale slider keeps showing
  // the pre-drag value (and typing in it snaps the layer back).
  updateImageLayerScaleUI: (id) => {
    const layer = imageOverlayLayerOf(id);
    if (!layer) return;
    const el = document.getElementById(`${id}Scale`);
    if (el) el.value = layer.scale;
    const badge = el?.parentElement?.querySelector('.slider-value');
    if (badge) badge.textContent = Math.round(layer.scale * 100) + '%';
  },
  // The same mirror for photo layers, which never had one — text has
  // updateTextSizeUI and image overlays have updateImageLayerScaleUI, both wired
  // into the live-drag and commit paths, and photo was simply missed. Reported
  // as "the slider doesn't move WHILE I'm dragging corners, and it doesn't
  // update when I stop either": a corner drag rewrites imgInsetScale every
  // frame, so without this the Inset slider keeps showing the pre-drag value
  // and the next touch of it snaps the layer back to that stale number.
  //
  // Deliberately narrow — just the one slider and its badge — because this runs
  // per animation frame during a drag. syncPhotoLayerUI rebuilds the whole panel
  // and is far too heavy for that.
  writePhotoLayerProp,
  getPhotoLayerMediaSize,
  rectFromPhotoLayer,
  drawRectFromPhotoLayer,
  photoLayerFromRect,
  cropPhotoFrameFromRect,
  photoFrameFromRect,
  contentPhotoFromRect,
  // window.__tvApp isn't assigned until much later in this file (its object
  // literal is built near the bottom), so it can't be passed here directly —
  // it wouldn't exist yet. This inline object is the live equivalent: plain
  // get/set closures over the same module-level `let` bindings, matching the
  // exact shape makeSettingsCtx() uses elsewhere for the same variables.
  waveAccessors: {
    get waveX() { return waveX; }, set waveX(v) { waveX = v; },
    get waveY() { return waveY; }, set waveY(v) { waveY = v; },
    get waveSize() { return waveSize; }, set waveSize(v) { waveSize = v; },
    get waveHeight() { return waveHeight; }, set waveHeight(v) { waveHeight = v; },
    get waveLocked() { return waveLocked; },
    // Read-only: the overlay uses this to take a hidden waveform's proxy out
    // of hit-testing, so it can't swallow clicks meant for whatever is
    // visible beneath it.
    get waveVisible() { return waveVisible; },
  },
  // waveWidthPx()/effectiveWaveHeight() (defined later in this file) are the
  // exact formulas drawWaveform() itself uses to size the waveform — the
  // overlay's wave proxy needs to match these precisely (not an arbitrary
  // guess), or its clickable/draggable hit box doesn't match what's actually
  // rendered (was a fixed 200x60 nominal box scaled by waveSize before this,
  // which had no relationship to the real width/height formulas at all).
  // Most waveform styles (bars, blocks, steps, spectrum, pills, spark, dots,
  // line, fill, blob) draw growing UP from (wx, wy) — wy is their bottom
  // edge, not their vertical center (see e.g. drawSteps: `y = wy - (s+1) *
  // segH...`). Only the symmetric styles (mirror/ridge/orb/comb — the same
  // grouping effectiveWaveHeight() already uses for its taller height cap)
  // actually grow both ways around wy. The proxy's box must match whichever
  // is true or its bottom half is empty air below the real bars — a real
  // reported bug.
  getWaveRenderSize: () => ({
    width: waveWidthPx(),
    height: effectiveWaveHeight(),
    anchorBottom: !(TALL_STYLES.has(waveStyle) || CENTRED_EXTRA_STYLES.has(waveStyle)),
  }),
  // waveSize/waveHeight's valid ranges live on their own sliders (#sizeSlider,
  // #heightSlider) — read them there so the drag handles are governed by the
  // exact same bounds as the sliders, not a second, independently-derived
  // range that can disagree with what the slider UI allows.
  getWaveSizeRange: () => {
    const el = document.getElementById('sizeSlider');
    return { min: parseFloat(el.min), max: parseFloat(el.max) };
  },
  getWaveHeightRange: () => {
    const el = document.getElementById('heightSlider');
    return { min: parseFloat(el.min), max: parseFloat(el.max) };
  },
  // Per-text-layer font-size slider (#<id>Size) — same reasoning: the size
  // drag handle's min/max should be the slider's own bounds, not a separate
  // guess.
  getTextSizeRange: (id) => {
    const el = document.getElementById(`${id}Size`);
    return el ? { min: parseFloat(el.min), max: parseFloat(el.max) } : { min: 12, max: 400 };
  },
  duplicatePhotoLayer,
  duplicateTextLayer,
  duplicateImageLayer,
  showDeleteLayerModal,
  // The primary photo layer's render path (getImageRect/getCoverLayout/
  // getInsetLayout) used to read module-level placement globals directly rather
  // than photoLayers.photo — a
  // legacy mirror PHOTO_SETTERS already keeps in sync on every committed
  // write. Live (mid-drag, uncommitted) overlay updates write photoLayers.photo
  // directly for speed and don't go through PHOTO_SETTERS, so without this the
  // primary layer's live drag would silently render from stale globals while
  // the data object itself was already correct — this closure is that missing
  // mirror for the live-update path specifically.
  syncPrimaryPhotoGlobals: () => syncPrimaryPhotoGlobalsFromLayer(),
  // window.__tvApp isn't assigned until much later in this file (same TDZ
  // reasoning as the waveAccessors comment above), so `window.__tvApp.
  // setLayerLocked` can't be captured by value here — it doesn't exist yet.
  // This thin wrapper defers the lookup until the toolbar's Lock button is
  // actually clicked, by which point __tvApp is fully built.
  setLayerLocked: (id, locked) => window.__tvApp.setLayerLocked(id, locked),
});
let introAnimEnabled = true;
let imgIntroAnimate = true;
let waveAnimate = true;
let introDurationMs = 2500;
// Migration-only: read from old saves → copied into each layer's introAnimStyle in applySettingsObject.
// Do NOT use this global for rendering or UI — use layer.introAnimStyle instead.
let textAnimStyle = 'fade-up';
let introAnimStart = null;
// True only while the animation timing lane's own scrubber is being dragged.
// Lets a scene preview a specific moment of its intro/exit timing without
// starting real audio playback — dragging the lane's playhead pins
// introAnimStart to "now minus the scrubbed position" for one render, the
// same trick real playback uses, just driven by a pointer instead of a clock.
let scrubbingIntro = false;
// Non-null freezes getAnimClockMs() at exactly this value — see its comment.
let scrubFrozenClockMs = null;
const INTRO_ANIM_STYLES = new Set(['fade', 'fade-up', 'fade-down', 'slide-left', 'slide-right', 'zoom', 'rise', 'typewriter', 'bounce', 'burst', 'roll', 'split', 'skate', 'scramble']);
const CHAR_ANIM_STYLES = new Set(['rise', 'typewriter', 'bounce', 'burst', 'roll', 'split', 'skate', 'scramble']);
const CHARS_ONLY_ANIMS = new Set(['typewriter', 'scramble']);
let introCharSplit = 'chars'; // 'chars' | 'words'
let introCharDurationMs = 400; // ms per char/word animation
let introCharStagger = 40; // ms between each char/word
// There is no logo layer. A logo is an ordinary image-overlay layer, added,
// renamed, reordered and deleted like any other; legacy scenes that still carry
// the old singleton's data are converted on load by logo-layer-migration.js.
let dragTextOffX = 0;
let dragTextOffY = 0;
let dragImageOffX = 0;
let dragImageOffY = 0;

// waveX/waveY/waveLocked now declared earlier (see the initFabricOverlay() call above).

let dragOffX   = 0;
let dragOffY   = 0;
const TOUCH_DRAG_THRESHOLD_PX = 10;
const MOUSE_DRAG_THRESHOLD_PX = 5;



// Fire layer selection when a canvas element is clicked (not dragged).
function selectLayerOnCanvas(target) {
  if (!target || target.type === 'none') {
    window.__tvSelect?.deselect?.();
    return;
  }
  const layerId = target.type === 'wave' ? 'wave' : target.id;  // text, image, photo all use their own ID
  window.__tvDesktopEditor?.selectLayerTab?.(layerId);
  if      (target.type === 'text')  window.__tvSelect?.selectText?.(target.id);
  else if (target.type === 'photo') window.__tvSelect?.selectPhoto?.();
  else if (target.type === 'wave')  window.__tvSelect?.selectWave?.();
}

const freqData = new Uint8Array(1024);
const timeData = new Uint8Array(1024);

async function persistSessionImage(blob, name, sourceUrl = null, key = SESSION_IMAGE_KEY) {
  try {
    await sessionPut(key, {
      blob: blob || null,
      name,
      sourceUrl: sourceUrl || null,
    });
  } catch (err) {
    console.warn('Could not cache image for this session:', err);
  }
}

// ─────────────────────────────────────────────────────────────────────────────

async function persistSessionAudio(buffer, name, source = 'user') {
  try {
    await sessionPut(SESSION_AUDIO_KEY, { buffer, name, source });
  } catch (err) {
    console.warn('Could not cache track for this session:', err);
  }
}

function imageElementToBlob(img, type = 'image/jpeg', quality = 0.92) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not serialize image'))),
      type,
      quality,
    );
  });
}

async function cacheImageForSession({ img, name, blob = null, sourceUrl = null, layerId = 'photo' }) {
  if (EMBED_MODE) return;
  const key = layerId === 'photo' ? SESSION_IMAGE_KEY : `img-${layerId}`;
  try {
    if (blob instanceof Blob) {
      await persistSessionImage(blob, name, sourceUrl, key);
      return;
    }
    if (sourceUrl) {
      // URL-sourced media (stickers, template art, Pexels): store the URL only.
      // Re-encoding through a canvas flattens animation and destroys alpha.
      await persistSessionImage(null, name, sourceUrl, key);
      return;
    }
    const derived = await imageElementToBlob(img, 'image/png');
    await persistSessionImage(derived, name, sourceUrl, key);
  } catch (err) {
    if (sourceUrl) {
      try {
        await persistSessionImage(null, name, sourceUrl, key);
      } catch (_) {}
    }
    console.warn('Could not cache image for this session:', err);
  }
}

function getImageSessionSourceUrl(img) {
  const src = img?.currentSrc || img?.src;
  if (!src || src.startsWith('blob:') || src.startsWith('data:')) return null;
  try {
    const url = new URL(src, window.location.origin);
    if (url.origin === window.location.origin) return `${url.pathname}${url.search}`;
    // Cross-origin media (stickers, Pexels) restores by refetch; loader sets crossOrigin.
    if (/^https?:$/.test(url.protocol)) return url.href;
  } catch (_) {}
  return null;
}

function truncateFileName(name, max = 28) {
  if (!name) return '';
  return name.length > max ? `${name.slice(0, max - 1)}…` : name;
}

function syncMobileMediaNames() {
  window.__tvSelect?.refreshMediaPanel?.();
}

function setupAudioChain() {
  if (!audioCtx) return;
  if (analyser) return;
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.75;
  analyser.minDecibels = -85;
  analyser.maxDecibels = -10;
  gainNode = audioCtx.createGain();
  gainNode.gain.value = 1;
  analyser.connect(gainNode);
  gainNode.connect(audioCtx.destination);
}

let audioPrimed = false;
let iosUnlockEl = null;

// Build a tiny silent WAV so we don't ship a binary asset.
function makeSilentWavUrl() {
  const sampleRate = 8000;
  const numSamples = Math.round(sampleRate * 0.4);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

// iOS mutes Web Audio when the ringer/silent switch is on. Playing a silent
// HTMLAudioElement during the user gesture flips iOS to the "playback" audio
// session, so the Web Audio preview plays through the speakers.
function unlockIOSAudio() {
  try {
    if (!iosUnlockEl) {
      iosUnlockEl = document.createElement('audio');
      iosUnlockEl.setAttribute('playsinline', '');
      iosUnlockEl.preload = 'auto';
      const silentUrl = makeSilentWavUrl();
      iosUnlockEl.src = silentUrl;
      iosUnlockEl.addEventListener('canplaythrough', () => URL.revokeObjectURL(silentUrl), { once: true });
    }
    iosUnlockEl.currentTime = 0;
    const p = iosUnlockEl.play();
    if (p && p.catch) p.catch(() => {});
  } catch (_) {}
}

function primeAudioContext() {
  return unlockPreviewAudio();
}

async function unlockPreviewAudio() {
  if (!audioBuf) return null;
  unlockIOSAudio();
  const ctx = ensureAudioContextSync();
  if (!ctx) return null;
  if (ctx.state === 'suspended') {
    try { await ctx.resume(); } catch (e) { console.warn('AudioContext resume failed:', e); }
  }
  if (!audioPrimed && ctx.state === 'running') {
    audioPrimed = true;
    try {
      const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
      const ping = ctx.createBufferSource();
      ping.buffer = silent;
      ping.connect(gainNode || ctx.destination);
      ping.start(0);
      ping.stop(ctx.currentTime + 0.001);
    } catch (_) {}
  }
  return ctx;
}

function ensureAudioContextSync() {
  if (!audioBuf) return null;
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    setupAudioChain();
  }
  return audioCtx;
}

async function loadImageFromUrl(url) {
  const animated = await sniffAnimated(null, url);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    if (animated) img.dataset.tvAnimated = '1';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${url}`));
    // Animated images must be in the DOM before src is set so the browser starts
    // animating from frame 1. _gifDomHolder is defined later in this module but
    // is always initialized before any loadImageFromUrl call happens at runtime.
    // Gated on real animation now, not the extension — appending a static image
    // here is harmless, but marking it animated is not: it costs grading.
    if (animated && typeof _gifDomHolder !== 'undefined') {
      img.style.cssText = 'pointer-events:none;';
      _gifDomHolder.appendChild(img);
    }
    img.src = url;
  });
}


async function loadAudioFromUrl(url) {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    setupAudioChain();
  }
  await primeAudioContext();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load audio: ${url}`);
  const buf = await res.arrayBuffer();
  const decoded = await audioCtx.decodeAudioData(buf.slice(0));
  const fileName = url.split('/').pop() || 'demo-loop.mp3';
  await applyLoadedAudio(decoded, fileName, { skipSessionCache: true, audioSource: 'preview' });
}

let _activeTemplateId = null;
let _activeTemplateName = null;


async function applyTemplateFromCatalog(id, {
  persist = true,
  skipAudio = false,
  loadPreviewAudio = false,
  previewAudioUrl = null,
  onProgress = null,
} = {}) {
  const tpl = await window.TrackVisTemplates.fetchTemplate(id);
  // Real progress, not a spinner. The assets below load one at a time, so the
  // count is known up front and every tick corresponds to an asset that
  // actually finished. Applies measured at 4-5s, which is far too long to show
  // nothing at all.
  const _assetTotal = ((tpl.albumArt ? 1 : 0)
    + Object.values(tpl.settings?.photoLayersData || {}).filter(l => l?._templateAsset).length
    + Object.values(tpl.settings?.imageLayers || {}).filter(l => l?._templateAsset).length) || 1;
  let _assetDone = 0;
  const _tick = () => { _assetDone += 1; onProgress?.(Math.min(_assetDone, _assetTotal), _assetTotal); };
  onProgress?.(0, _assetTotal);
  _activeTemplateId = id;
  _activeTemplateName = tpl.name || null;
  if (!EMBED_MODE) {
    // Clear the session cache for every layer this template supplies an asset
    // for — not just the primary photo, which is all this used to do.
    //
      // Session images are keyed by LAYER ID and templates reuse ids, so a cached
    // image from an earlier scene was restored over the template's declared asset
    // — reported repeatedly as "the Spotify logo is wrong".
    //
    // Scoped to layers the template actually declares: media the user uploaded
    // for layers it does NOT define is theirs, and is left alone.
    await sessionDelete(SESSION_IMAGE_KEY);
    const provided = [
      ...templatePhotoLayerIds(tpl.settings).map((id) => [id, tpl.settings?.photoLayersData?.[id]]),
      ...Object.entries(tpl.settings?.imageLayers || {}),
    ].filter(([, layer]) => layer?._templateAsset).map(([layerId]) => layerId);
    await Promise.all(provided.map((layerId) => sessionDelete(
      layerId === 'photo' ? SESSION_IMAGE_KEY : `img-${layerId}`,
    )));
  }
  // `template.logoUrl` routes a template's own wordmark — twelve shipped
  // templates carry it in the `logo` column rather than in imageOverlayAssets —
  // straight into a generic image layer as the settings are applied. There is
  // no logo slot to fill afterwards any more; see settings-snapshot.js.
  applySettingsObject(tpl.settings, makeSettingsCtx(), {
    fromTemplate: true,
    template: { logoUrl: tpl.logo || null, logoName: tpl.logo ? truncateFileName(`${tpl.name || id} logo`, 32) : null },
  });
  rebuildAllProxies(); // template settings can introduce/remove layer ids, and change waveX/waveY/waveSize in place
  syncPhotoUI();
  updateIntroOrderUI();
  // syncWaveUI, not just updateWaveColorSwatches: a template can turn the
  // wave on/off or toggle its animation, and the show/animate checkboxes are
  // painted DOM too — the same staleness applyDefaultLayout had for color.
  syncWaveUI();
  updateBgSwatches();
  resetIntroAnim();

  if (tpl.video) {
    try {
      applyLoadedVideo(templateAssetUrl(tpl.video), tpl.name || id, { revoke: false, persist, resetPlacement: false });
    } catch (err) {
      console.warn('Template video failed:', err);
    }
  } else if (tpl.albumArt) {
    try {
      const img = await loadImageFromUrl(templateAssetUrl(tpl.albumArt));
      applyLoadedImage(img, tpl.name || id, {
        resetFocus: false,
        sessionSourceUrl: templateAssetUrl(tpl.albumArt),
      });
      // Disk templates keep their layout in flat legacy fields rather than a frame.
      Object.assign(photoLayers.photo, legacyFrameContent(tpl.settings?.photoLayersData?.photo || tpl.settings, canvas.width, canvas.height, img) || {});
    } catch (err) {
      console.warn('Template album art failed:', err);
    }
  }

  // Per-layer assets, driven by photoLayerIds not every photoLayersData key:
  // an undeclared record returns as a full-bleed layer. Loads start together
  // and apply in declared order — see template-layers.js for both rules.
  const photoJobs = startTemplateAssetLoads(templatePhotoLayerIds(tpl.settings), {
    dataFor: (id) => tpl.settings?.photoLayersData?.[id],
    urlFor: templateAssetUrl,
    load: loadImageFromUrl,
  });
  for (const { layerId, layerData, assetUrl, pending } of photoJobs) {
    // A VIDEO layer still ships a webp poster as its `_templateAsset` (the
    // picker needs a thumbnail), but that poster is NOT the layer's content —
    // the video is. applySettingsObject already applied the video above, and
    // applyLoadedImage() nulls bgVideo/bgVideoUrl, so loading the poster here
    // as the layer image silently clobbers the video with a still frame.
    // Root cause of the recurring "template shows the wrong image / a video
    // renders as an image" bleed, seen when a layer is authored as a video in
    // a template derived from an image one (same layer id, different type):
    // the poster loader was the last writer and won. The primary layer's
    // video lives at scene level (bgVideoUrl); a secondary layer carries its
    // own bgVideoUrl in photoLayersData. Skip the poster for either.
    const layerVideoUrl = layerId === 'photo' ? tpl.settings?.bgVideoUrl : layerData?.bgVideoUrl;
    const isVideoLayer = layerVideoUrl && !layerVideoUrl.startsWith('blob:');
    if (isVideoLayer) { _tick(); continue; }
    const img = await pending;
    if (img instanceof Error) console.warn(`Template layer asset failed (${layerId}):`, img);
    else {
      applyLoadedImage(img, layerData._imgName || layerId, { resetFocus: false, sessionSourceUrl: assetUrl, layerId });
      Object.assign(photoLayers[layerId], legacyFrameContent(layerData, canvas.width, canvas.height, img) || {});
    }
    _tick();   // counted whether it loaded or failed: the wait is over either way
  }

  // Load image overlay layer assets (logos, PNGs stored in Supabase Storage)
  const imageLayersData = tpl.settings?.imageLayers || {};
  for (const [layerId, layerData] of Object.entries(imageLayersData)) {
    if (!layerData._templateAsset || !imageLayers[layerId]) continue;
    try {
      const assetUrl = templateAssetUrl(layerData._templateAsset);
      const img = await loadImageFromUrl(assetUrl);
      imageLayers[layerId].imgEl = img;
      imageLayers[layerId].imgUrl = assetUrl;
      rebuildImageProxies(); // media size just became known — this layer had no proxy yet
      kickRender();
    } catch (err) {
      console.warn(`Template overlay asset failed (${layerId}):`, err);
    }
    _tick();
  }

  if (!skipAudio && (loadPreviewAudio || tpl.previewAudio || previewAudioUrl)) {
    const audioUrl = previewAudioUrl || tpl.previewAudio;
    if (audioUrl) {
      try {
        await loadAudioFromUrl(audioUrl);
      } catch (err) {
        console.warn('Template preview audio failed:', err);
      }
    }
  }

  if (persist) saveSettings();
  startIntroAnimAt(performance.now());
  kickRender();
}

// Off-screen DOM holder so animated GIFs keep advancing frames.
// Browsers only animate GIF img elements that are in the document.
const _gifDomHolder = (() => {
  const el = document.createElement('div');
  // Must stay in the compositor layer so Chrome keeps animating GIF/WebP frames.
  // Rules: NO opacity:0/visibility:hidden (pauses animation), NO 1px size (blocks
  // frame decode → drawImage copies blank), NO overflow:hidden on holder/parents
  // (also blocks decode). transform:translateX(-9999px) keeps the element off-screen
  // while forcing GPU compositing — preventing Chrome's off-viewport animation throttle.
  el.style.cssText = 'position:fixed;top:0;left:0;transform:translateX(-9999px);pointer-events:none;';
  document.body.appendChild(el);
  return el;
})();
// Whether this element is animated media whose frames must keep advancing —
// which is what decides both DOM retention (_retainGif) and whether grading is
// skipped (grading snapshots one frame).
//
// Reads ONLY the flag now. It used to also test the file extension, treating
// every .webp as animated; WebP is only sometimes animated, and Supabase serves
// every template photo as .webp, so in practice every template silently lost
// contrast, saturation and warmth while exposure (a separate overlay pass) kept
// working. The flag is set at load time from the container bytes instead — see
// sniffAnimated.
function _isGifSrc(img) {
  return !!img && img.dataset?.tvAnimated === '1';
}

// Decide animation from the actual bytes rather than the file name. Reads at
// most the first 32 bytes: a WebP can only animate via the extended "VP8X"
// chunk, whose flags live at byte 20 (see animated-media.js).
//
// Must be awaited BEFORE the image's src is set: the result also decides
// whether the blob URL is revoked on load, and an animated image needs its URL
// to stay alive for later frames.
async function sniffAnimated(blob, url) {
  try {
    if (/\.gif(\?|$)/i.test(url || '') || /gif/i.test(blob?.type || '')) return true;
    let bytes = null;
    if (blob?.slice) {
      bytes = new Uint8Array(await blob.slice(0, ANIMATION_SNIFF_BYTES).arrayBuffer());
    } else if (url) {
      // A ranged request keeps this to a few bytes; if the host ignores Range
      // it just costs one extra cached fetch of an image we are loading anyway.
      const res = await fetch(url, { headers: { Range: `bytes=0-${ANIMATION_SNIFF_BYTES - 1}` } });
      if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
    }
    return isAnimatedSource(url || '', bytes);
  } catch (_) {
    return false; // unknown => static, so grading still applies
  }
}
function _retainGif(img) {
  if (!_isGifSrc(img)) return;
  if (_gifDomHolder.contains(img)) return; // re-inserting restarts animation from frame 1
  img.style.cssText = 'pointer-events:none;';
  _gifDomHolder.appendChild(img);
}
function _releaseGif(img) {
  if (img && _gifDomHolder.contains(img)) _gifDomHolder.removeChild(img);
}

function applyLoadedImage(img, displayName, {
  resetFocus = true,
  sessionBlob = null,
  sessionSourceUrl = null,
  skipSessionCache = false,
  layerId = 'photo',
} = {}) {
  const pl = photoLayers[layerId] || (photoLayers[layerId] = makePhotoLayer());
  // Re-register in the render pipeline if the layer was evicted (e.g. old "New scene"
  // saved photoLayerIds:[] to localStorage, so restorePrimary was false on reload).
  if (!photoLayerIds.includes(layerId)) {
    photoLayerIds.push(layerId);
    if (!layerOrder.includes(layerId)) {
      const waveIdx = layerOrder.indexOf('wave');
      layerOrder.splice(waveIdx >= 0 ? waveIdx : layerOrder.length, 0, layerId);
    }
    mountPhotoLayerPanel(layerId);
  }
  if (pl._videoEl) { pl._videoEl.pause(); if (pl.bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(pl.bgVideoUrl); pl._videoEl = null; }
  // The bytes of the OUTGOING media. Leaving them behind means a later "use
  // this audio" would decode the file that used to be here.
  pl._videoBlob = null;
  // A photo cannot supply audio, so if this layer was the scene's source, the
  // scene now has none. Silently keeping the previous video's sound is how the
  // source chip ended up naming one file while playing another.
  dropLayerAudioIfOwned(layerId, 'That video was replaced');
  _releaseGif(pl._imgEl);
  pl._imgEl = img;
  _retainGif(img);
  // Picking media is an intent to show it — an empty layer left invisible
  // by New Scene or a reset must not silently stay that way.
  pl.visible = true;
  pl._imgBlob = sessionBlob instanceof Blob ? sessionBlob : null;
  pl._imgName = displayName || null;
  pl.bgVideoUrl = null;
  pl.bgVideoDisplayName = null;
  // Place new media at its OWN proportions, centred, at 72% of the artboard.
  //
  // Nulling frame/content is not enough: ensureFrameContent then migrates from
  // absent legacy fields, takes the cover branch and produces a FULL frame. So
  // every newly loaded image arrived full-bleed and a landscape photo on a
  // portrait artboard was instantly cropped to a tall slice of its middle,
  // looking nothing like the file that was dropped in.
  // Only the FIRST media on a layer gets placed. Replacing media keeps the
  // existing frame: a layer someone has sized, moved and cropped is a slot in
  // their design, and swapping the picture inside it must not move the slot.
  // `pl.frame` is still the old frame at this point, so its presence IS the
  // signal that this layer has been placed before — no extra flag needed.
  //
  // The new picture is re-cropped to fit that slot, which is the intent.
  // "Fit to image" is the way out when the new media deserves a new shape.
  if (resetFocus && !pl.frame) {
    pl.frame = naturalFrame(canvas.width, canvas.height, img.naturalWidth || img.width, img.naturalHeight || img.height);
    pl.content = { ...DEFAULT_CONTENT };
  }
  pl._gradeCache = { key: '', canvas: null };
  pl._tornEdgeCache = null;
  // Sync primary-layer globals for backwards compat
  if (layerId === 'photo') { bgImage = img; bgVideo = null; bgVideoUrl = null; bgVideoDisplayName = null; syncPrimaryPhotoGlobalsFromLayer(); invalidateTornEdgeCache(); invalidateGradeCache(); }
  const btn = document.getElementById(`${layerId}ImgBtn`);
  if (btn) btn.classList.add('loaded');
  imageFileName = truncateFileName(displayName, 32);
  const imgLabelText = btn?.querySelector('.upload-label-text');
  if (imgLabelText) imgLabelText.textContent = imageFileName;
  const uploadIcon = document.getElementById(`${layerId}UploadIcon`);
  if (uploadIcon) uploadIcon.className = 'bi bi-image';
  const sub = btn?.querySelector('.upload-sub');
  if (sub) sub.textContent = `${img.width}×${img.height}`;
  const clearBtn = document.getElementById(`${layerId}ClearBtn`);
  if (clearBtn) clearBtn.hidden = false;
  syncMediaThumb(layerId, pl);
  syncMobileMediaNames();
  // Remember a REMOTE source on the layer itself, because the layer is what
  // gets cloud-synced. The same URL is already cached alongside the blob in
  // IndexedDB, but IndexedDB never leaves the device: open the same scene in
  // another browser and the settings arrive while the blob does not, leaving
  // the layer permanently imageless with nothing to refetch from. Confirmed
  // live on a synced scene — a Pexels photo layer restored with a name
  // ("Pexels · 32297817") and no picture, while the Pexels VIDEO layers beside
  // it came back fine, precisely because bgVideoUrl is a plain synced field.
  // This is the same role _templateAsset already plays for template images.
  //
  // http(s) only: a blob:/data: URL is either dead in the next session or
  // large enough to bloat every settings write and sync.
  Object.assign(pl, nextLayerProvenance({ imgSourceUrl: pl._imgSourceUrl, templateAsset: pl._templateAsset, incomingSourceUrl: sessionSourceUrl, hasFreshBlob: sessionBlob instanceof Blob && !skipSessionCache }));
  if (!skipSessionCache && !EMBED_MODE) {
    void cacheImageForSession({
      img,
      name: displayName,
      blob: sessionBlob,
      sourceUrl: sessionSourceUrl,
      layerId,
    });
  }
  saveSettings();
  updateGenerateState();
  updateHint();
  kickRender();
  // Whether grading can apply depends on the media that just loaded, so the
  // Adjust controls have to be re-evaluated here, not only on a full UI sync.
  syncPhotoLayerUI(layerId);
  rebuildPhotoProxies(); // image dimensions just became available — this layer may not have had a proxy yet
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

function applyLoadedVideo(url, displayName, { revoke = true, persist = true, layerId = 'photo', resetPlacement = true } = {}) {
  // Single choke point for picker / restore / template / duplicate: route
  // stock hosts through the same-origin proxy so a spotty Pexels CORS
  // response can't leave the layer blank in an export. proxiedMediaUrl is a no-op for blob:, data: and already-proxied URLs.
  url = proxiedMediaUrl(url);
  const pl = photoLayers[layerId] || (photoLayers[layerId] = makePhotoLayer());
  if (!photoLayerIds.includes(layerId)) {
    photoLayerIds.push(layerId);
    if (!layerOrder.includes(layerId)) {
      const waveIdx = layerOrder.indexOf('wave');
      layerOrder.splice(waveIdx >= 0 ? waveIdx : layerOrder.length, 0, layerId);
    }
    mountPhotoLayerPanel(layerId);
  }
  if (pl._videoEl) { pl._videoEl.pause(); if (pl.bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(pl.bgVideoUrl); }
  // "Different media" means a different NAME, not merely another call: this
  // same function re-attaches the SAME video when the background proxy swaps
  // in and when a session restores, and neither should disturb the audio.
  // Without the distinction, replacing a video kept the previous one's sound
  // — the source chip naming one file while the scene played another.
  if (pl.bgVideoDisplayName && pl.bgVideoDisplayName !== displayName) {
    pl._videoBlob = null; // bytes of the outgoing file
    pl._hasAudio = undefined; // the answer belonged to the previous file
    dropLayerAudioIfOwned(layerId, 'That video was replaced');
  }
  _releaseGif(pl._imgEl);
  pl._imgEl = null;
  pl._imgBlob = null;
  pl._gradeCache = { key: '', canvas: null };
  pl._tornEdgeCache = null;
  pl._videoFrameCanvas = null;
  pl.visible = true; // see applyLoadedImage
  // Read before the async loadeddata handler: it needs to know whether this
  // layer had already been placed, and by then the frame may have been set.
  const hadFrame = !!pl.frame;
  const vid = document.createElement('video');
  vid.muted = true;
  // Not `loop`: a looping element restarts at 0, which ignores the layer's
  // in-point. Wrapping by hand on `ended` is what makes a trimmed window
  // repeat from where it starts rather than from the top of the file.
  vid.loop = false;
  vid.playsInline = true;
  if (!url.startsWith('blob:')) vid.crossOrigin = 'anonymous';
  vid.addEventListener('ended', () => {
    const cur = photoLayers[layerId];
    const at = effectiveVideoStart(layerId, cur, audioOrigin, clipStart);
    try { vid.currentTime = at; vid.play().catch(() => {}); } catch (_) {}
  });
  vid.src = url;
  // Played once so a frame decodes and the layer has something to draw, then
  // parked — see parkVideosAtStart for why a free-running canvas is wrong.
  vid.play().catch(() => {});
  vid.addEventListener('loadeddata', () => {
    if (!isPlaying && !isGenerating) {
      try { vid.currentTime = effectiveVideoStart(layerId, photoLayers[layerId], audioOrigin, clipStart); vid.pause(); } catch (_) {}
    }
  }, { once: true });
  // A seek decodes asynchronously, so redrawing straight after setting
  // currentTime paints the OLD frame. While the video was always playing the
  // render loop hid that; parked on a still frame it does not — the canvas
  // simply stays blank. Redrawing on `seeked` is the only moment the new
  // frame is actually available.
  vid.addEventListener('seeked', () => {
    kickRender();
    scheduleMediaThumb(layerId, photoLayers[layerId]);
  });
  vid.addEventListener('loadeddata', () => {
    const _pl = photoLayers[layerId];
    // Same natural placement as images, but it has to wait for loadeddata:
    // videoWidth/videoHeight are 0 until then, and naturalFrame would fall back
    // to a full frame. Only for a fresh placement — a restore or template apply
    // already carries its own frame and must not be overwritten.
    // Same rule as images: place only the first media on a layer, so swapping a
    // video into an already-designed slot leaves the slot alone.
    if (_pl && resetPlacement && !hadFrame && vid.videoWidth > 0) {
      _pl.frame = naturalFrame(canvas.width, canvas.height, vid.videoWidth, vid.videoHeight);
      _pl.content = { ...DEFAULT_CONTENT };
    }
    // Only stamp when a video buffers in DURING a live play session, after its
    // own cascade slot has opened (`elapsed > 0`) — else it would snap to full
    // opacity. A template apply (not playing) and an export (deterministic
    // clock, video loaded before frame 0) both fall through to the shared
    // cascade, so editor playback and export match.
    if (_pl && introAnimStart !== null && isPlaying && !isGenerating) {
      const staggerIdx = Math.max(0, getIntroStaggerIndex(layerId));
      const elapsed = getAnimClockMs() - introAnimStart - staggerIdx * introStaggerMs();
      if (elapsed > 0 && elapsed < introDurationMs) {
        _pl._introStartMs = getAnimClockMs();
      }
    }
    kickRender();
    // loadeddata means SOME data arrived, not that a frame can be painted. That
    // single kick can land before the new video has a decodable frame, and on a
    // parked (paused) scene nothing repaints afterwards — so the canvas kept
    // showing the PREVIOUS video until you changed selection or reloaded.
    // Reported as "replace does nothing".
    //
    // requestVideoFrameCallback is the obvious answer and is WRONG here: it
    // fires when a frame is PRESENTED, and a paused video never presents one.
    // Measured — it did not fire at all on this path.
    //
    // A real seek does force a decode, and the 'seeked' listener above already
    // repaints. 1ms, so it cannot visibly move the playhead, and it is clamped
    // inside the media so it cannot seek past the end of a short clip.
    try {
      const t = vid.currentTime || 0;
      const end = Math.max(0.001, (vid.duration || 1) - 0.001);
      vid.currentTime = Math.min(t + 0.001, end);
    } catch (_) { /* a seek can throw if the media errored; the kick above stands */ }
    rebuildPhotoProxies(); // videoWidth/videoHeight (needed for the proxy's media size) aren't ready until now
  }, { once: true });
  pl._videoEl = vid;
  pl.bgVideoUrl = url;
  pl.bgVideoDisplayName = displayName || null;
  // A URL-based (Pexels/template) video replaces any previously-uploaded media on
  // this layer. Drop the stale upload blobs from the session cache so they can't
  // resurface on reload (the reported "old video/image comes back" bug). Only on
  // user actions (persist) — restore must not mutate the cache.
  if (persist && !url.startsWith('blob:')) {
    void sessionDelete(layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`);
    void sessionDelete(layerId === 'photo' ? SESSION_IMAGE_KEY : `img-${layerId}`);
  }
  // Sync primary-layer globals for backwards compat
  if (layerId === 'photo') { bgImage = null; bgVideo = vid; bgVideoUrl = url; bgVideoDisplayName = pl.bgVideoDisplayName; invalidateTornEdgeCache(); invalidateGradeCache(); }
  imageFileName = truncateFileName(displayName, 32);
  // Owned by updateGenerateState() — see the note in applyLoadedImage.
  const btn = document.getElementById(`${layerId}ImgBtn`);
  if (btn) btn.classList.add('loaded');
  const imgLabelText = btn?.querySelector('.upload-label-text');
  if (imgLabelText) imgLabelText.textContent = imageFileName;
  const uploadIcon = document.getElementById(`${layerId}UploadIcon`);
  if (uploadIcon) uploadIcon.className = 'bi bi-camera-video';
  const sub = btn?.querySelector('.upload-sub');
  // Duration, not the word "video" — the icon already says it is a video,
  // and the length is what you actually need before trimming it.
  if (sub) sub.textContent = Number.isFinite(vid?.duration) ? `Video · ${formatTime(vid.duration)}` : 'Video';
  scheduleMediaThumb(layerId, pl);
  void probeLayerAudio(layerId).then(() => window.__tvAudioTransport?.sync?.());
  const clearBtn = document.getElementById(`${layerId}ClearBtn`);
  if (clearBtn) clearBtn.hidden = false;
  if (revoke) URL.revokeObjectURL(url);
  if (persist) saveSettings();
  updateGenerateState();
  updateHint();
  kickRender();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

/**
 * Report proxy progress on the layer's media card.
 *
 * Deliberately quiet: the whole design of the background transcode is that
 * nobody has to wait for it, so it reads as a status line under the
 * filename, not a modal or a blocking spinner. A rejection is the exception
 * and gets a toast, because it is the one case where nothing happened and
 * the user has to do something about it.
 */
function setVideoProxyStatus(layerId, { phase, progress, message, reason } = {}) {
  const sub = document.getElementById(`${layerId}ImgBtn`)?.querySelector('.upload-sub');
  if (phase === 'rejected') {
    if (message) showToast(message, { severity: 'error', reason });
    if (sub) sub.textContent = 'Too long';
    return;
  }
  const bar = document.getElementById(`${layerId}Progress`);
  const busy = phase === 'queued' || phase === 'working';
  if (bar) {
    bar.hidden = !busy;
    // Queued has no number to report yet, so the rule sweeps instead of
    // sitting at zero, which reads as stalled.
    const pending = phase === 'queued' || (busy && !progress);
    bar.classList.toggle('is-pending', pending);
    bar.style.width = pending ? '100%' : (busy ? `${Math.round(progress * 100)}%` : '0%');
  }
  if (!sub) return;
  const el = photoLayers[layerId]?._videoEl;
  // Nothing on the layer and nothing in flight = no status to report. Bail
  // rather than stamping "Video" over a just-emptied card's label.
  if (!el && !busy) return;
  // The duration keeps its place whatever is happening — the spinner says
  // "working", so the text does not have to.
  sub.textContent = Number.isFinite(el?.duration) ? `Video · ${fmtClock(el.duration)}` : 'Video';
}

/** storeLayerVideo, plus the one thing it cannot do from a module: tell the user. */
const cacheLayerVideo = (key, blob, name) => storeLayerVideo(key, blob, name)
  .then(ok => { if (!ok) showToast('Ran out of space to save this video — it will be gone if you reload.', 'video-cache-space'); return ok; });

/**
 * Take an uploaded video from "playing" to "sustainable".
 *
 * Three jobs, in this order because each depends on the last: refuse a
 * source too long to be worth optimising, cache SOMETHING immediately so a
 * reload before the transcode finishes still finds the video, then swap in
 * the downscaled copy when it arrives.
 *
 * The original is cached first even though it is the thing we are trying not
 * to keep — a reload during the transcode would otherwise lose the video
 * entirely, which is worse than briefly storing too much. It is replaced by
 * the proxy the moment one exists.
 */
// A source video too big to hold, cache AND transcode in the browser is
// turned away before it loads; a merely-heavy one loads with a warning.
// Returns true when the caller should stop. Not applied to Pexels clips —
// those are our own, already sized for the web.
function rejectOversizeVideo(file) {
  const mb = Math.round((file?.size || 0) / (1024 * 1024));
  const verdict = videoSizeVerdict(file?.size);
  if (verdict === 'reject') {
    showToast(`That video is ${mb} MB. The limit is ${MAX_VIDEO_MB} MB — trim or compress it first.`,
      { severity: 'error', reason: 'video-too-large', extra: { sizeMb: mb } });
    return true;
  }
  if (verdict === 'warn') {
    showToast(`Large video (${mb} MB) — playback and export may be slow, more so on a phone.`,
      { severity: 'warn', reason: 'video-large', extra: { sizeMb: mb } });
  }
  return false;
}

async function startVideoProxy(layerId, file) {
  const vidKey = layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`;
  const setStatus = state => setVideoProxyStatus(layerId, state);

  // Already optimised this exact file? Adopt it. Checked before the duration
  // probe because a cached proxy has already passed the length cap — the
  // difference between a minute of re-encoding and none.
  const cached = await recallProxy(file).catch(() => null);
  if (cached && photoLayers[layerId]) {
    photoLayers[layerId]._videoBlob = cached;
    void cacheLayerVideo(vidKey, cached, file.name);
    applyLoadedVideo(URL.createObjectURL(cached), file.name, { revoke: false, persist: true, layerId, resetPlacement: false });
    setStatus({ phase: 'done' });
    return;
  }

  // The duration is only known once the element has metadata, and the cap
  // has to be checked before committing to any of this.
  const durationSec = await new Promise(resolve => {
    const el = photoLayers[layerId]?._videoEl;
    if (!el) return resolve(0);
    if (Number.isFinite(el.duration) && el.duration > 0) return resolve(el.duration);
    el.addEventListener('loadedmetadata', () => resolve(el.duration || 0), { once: true });
    setTimeout(() => resolve(el.duration || 0), 10000);
  });

  if (isSourceTooLong(durationSec)) {
    setStatus({ phase: 'rejected', reason: 'video-too-long', message: `That video is ${Math.round(durationSec / 60)} minutes. The limit is ${MAX_SOURCE_SEC / 60} — trim it before uploading.` });
    clearImage(layerId);
    return;
  }

  // Interim insurance, and only where it works: a measured 851MB original
  // never landed, so attempting it bought nothing and competed with the
  // transcode for disk. The proxy below is the copy that matters.
  if (shouldCacheOriginal(file.size)) void cacheLayerVideo(vidKey, file, file.name);
  // Held in memory as well as cached: the IndexedDB write above is
  // fire-and-forget and lands after the duration probe, so anything reading
  // only the cache sees nothing for a while — which is how "use this video's
  // audio" came to claim a video was still loading while it played on canvas.
  if (photoLayers[layerId]) photoLayers[layerId]._videoBlob = file;

  // The layer must still be showing THIS file when the proxy lands. Anything
  // else means the user moved on, and replacing their newer choice with an
  // optimised version of an older one would be worse than doing nothing.
  const stillWanted = () => photoLayers[layerId]?.bgVideoDisplayName === file.name;

  const result = await queueProxy({ layerId, file, durationSec, onState: setStatus, stillWanted });
  if (!result || !stillWanted()) return;

  const proxyUrl = URL.createObjectURL(result.blob);
  void cacheLayerVideo(vidKey, result.blob, file.name);
  // Under the file's own key too, so deleting this layer and re-adding the
  // same video costs nothing rather than a second full transcode.
  void rememberProxy(file, result.blob);
  if (photoLayers[layerId]) photoLayers[layerId]._videoBlob = result.blob;
  // resetPlacement:false — the layer has been framed against the original
  // and the proxy is the same picture at a different resolution, so its
  // placement must survive the swap.
  applyLoadedVideo(proxyUrl, file.name, { revoke: false, persist: true, layerId, resetPlacement: false });
  setStatus({ phase: 'done' });
}

/**
 * The ONE owner of the primary background. Clears, then applies.
 *
 * `bgImage`/`bgVideo` are what the renderer actually draws from
 * (`drawPhoto`: `if (!bgImage && !bgVideo) return`), and applySettingsObject
 * cannot write them — they are getter-only on its ctx by design. So before
 * this existed, the only thing that ever changed the primary background was
 * whichever loader happened to run afterwards, and a template declaring no
 * primary media of its own changed nothing at all: the previous scene's
 * background stayed on the canvas. That is the whole "palm trees survive
 * every template switch" bug.
 *
 * Clearing happens unconditionally and synchronously, so there is no window
 * where the old background is still up while the new one loads. A scene with
 * nothing to show goes to bgColor — honest, and what a cold session already
 * did.
 *
 * @param {{kind: string, url?: string, blob?: Blob, name?: string,
 *          iconFile?: string, iconColor?: string}} spec  from resolveLayerMedia()
 * @param {{preserveMedia?: boolean}} [opts]  re-applying the SAME scene
 *        (aspect switch, undo) keeps decoded media rather than refetching.
 */
function setPrimaryBackground(spec, { preserveMedia = false } = {}) {
  const pl = photoLayers.photo;
  const kind = spec?.kind || 'none';

  // Re-applying the same scene with its media already decoded: nothing to do.
  if (preserveMedia && (bgImage || bgVideo)) return;
  // Same video already playing — reloading it would restart the clip for no
  // reason on an aspect-ratio switch.
  if (kind === 'video' && bgVideo && bgVideoUrl === spec.url) return;

  if (bgVideo) { try { bgVideo.pause(); } catch (_) { /* already detached */ } }
  if (bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(bgVideoUrl);
  _releaseGif(bgImage);
  bgImage = null; bgVideo = null; bgVideoUrl = null; bgVideoDisplayName = null;
  if (pl) { pl._imgEl = null; pl._videoEl = null; pl._gradeCache = { key: '', canvas: null }; pl._tornEdgeCache = null; }
  invalidateTornEdgeCache(); invalidateGradeCache();

  if (kind === 'video') {
    applyLoadedVideo(spec.url, spec.name || 'Video', { revoke: false, persist: false, resetPlacement: false });
    return;
  }
  if (kind === 'none' || kind === 'cachedVideo') { kickRender(); return; }

  // Stills resolve to a URL or a cached blob; both end at applyLoadedImage,
  // which is still the only thing that sets bgImage. resetFocus:false — the
  // incoming scene's own frame was just applied and must not be recomputed.
  const applyStill = (url, blob) => {
    loadImageFromUrl(url).then((img) => {
      // A newer apply may have landed while this was in flight. Whatever the
      // primary layer points at now wins; this result is stale, drop it.
      if (photoLayers.photo !== pl) return;
      applyLoadedImage(img, spec.name || 'Image', {
        resetFocus: false, layerId: 'photo',
        sessionSourceUrl: /^https?:\/\//i.test(url) ? url : null,
        sessionBlob: blob || null,
        skipSessionCache: !!blob,
      });
    }).catch((err) => console.warn('Primary background failed to load:', err));
  };
  if (kind === 'cachedBlob' && spec.blob) applyStill(URL.createObjectURL(spec.blob), spec.blob);
  else if (spec.url) applyStill(templateAssetUrl(spec.url));
  else kickRender();
}

function clearImage(layerId = 'photo') {
  // First: a transcode outliving its media produces nothing, and its progress
  // callbacks re-light the spinner on the card the user just emptied.
  cancelProxy(layerId);
  setVideoProxyStatus(layerId, { phase: 'idle' });
  const pl = photoLayers[layerId];
  if (pl) {
    if (pl._videoEl) { pl._videoEl.pause(); if (pl.bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(pl.bgVideoUrl); pl._videoEl = null; }
    _releaseGif(pl._imgEl);
    pl._imgEl = null;
    pl._imgName = null;
    pl._imgBlob = null;
    pl.bgVideoUrl = null;
    pl.bgVideoDisplayName = null;
    pl._gradeCache = { key: '', canvas: null };
      pl._tornEdgeCache = null;
    pl._videoFrameCanvas = null;
    pl._introStartMs = null;
  }
  // Sync primary-layer globals for backwards compat
  if (layerId === 'photo') { bgImage = null; bgVideo = null; bgVideoUrl = null; bgVideoDisplayName = null; invalidateTornEdgeCache(); invalidateGradeCache(); }
  imageFileName = '';
  // Clearing the media removes the audio it was providing, same as deleting
  // the layer would.
  dropLayerAudioIfOwned(layerId, 'That video was cleared');
  const btn = document.getElementById(`${layerId}ImgBtn`);
  if (btn) btn.classList.remove('loaded');
  const imgLabelText = btn?.querySelector('.upload-label-text');
  if (imgLabelText) imgLabelText.textContent = 'Upload image or video';
  const uploadIcon = document.getElementById(`${layerId}UploadIcon`);
  if (uploadIcon) uploadIcon.className = 'bi bi-image';
  const sub = btn?.querySelector('.upload-sub');
  if (sub) sub.textContent = 'JPG · PNG · MP4 · max 15MB';
  syncMediaThumb(layerId, null);
  const clearBtn = document.getElementById(`${layerId}ClearBtn`);
  if (clearBtn) clearBtn.hidden = true;
  // hostMediaCard re-checks whether this layer still has media and hides
  // the drawer's borrowed "current media" card if not — without this, the
  // Replace panel's own upload dropzone is untouched by clearing (it moved
  // out of the layer's card into a separate container), so it stayed
  // visible showing the card's own now-empty state: two "Upload image or
  // video" prompts stacked instead of the one that belongs there. Reported.
  window.__tvDesktopNav?.hostMediaCard?.(layerId);
  const input = document.getElementById(`${layerId}ImgInput`);
  if (input) input.value = '';
  // Was `if (layerId === 'photo')`, which is also why clearing any OTHER
  // layer never brought the hint back. updateGenerateState() answers this for
  // every layer, from the actual media, so the special case is gone.
  void sessionDelete(layerId === 'photo' ? SESSION_IMAGE_KEY : `img-${layerId}`);
  void sessionDelete(layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`);
  saveSettings();
  updateGenerateState();
  updateHint();
  kickRender();
  rebuildPhotoProxies(); // media just cleared — drop the now-orphaned proxy so it's not a ghost hit target
  window.__tvDesktopNav?.syncLayerLabels?.();
}

function clearAudio() {
  // No event here made a null audioBuf at export time indistinguishable, in
  // PostHog, from "never uploaded" — the exact gap that made a real silent-
  // export bug look like nothing had gone wrong.
  window.tvCapture?.('audio_cleared');
  stopAudio();
  audioBuf = null;
  audioOrigin = null;
  audioFileName = '';
  sessionAudioCache = null;
  void sessionDelete(SESSION_AUDIO_KEY);
  playBtn.disabled = true;
  syncPreviewButtons();
  document.getElementById('audioBtn').classList.remove('loaded');
  const audioLabelText = document.getElementById('audioBtn').querySelector('.upload-label-text');
  if (audioLabelText) audioLabelText.textContent = 'Track';
  document.getElementById('audioBtn').querySelector('.upload-sub').textContent = 'MP3 · WAV · max 10 min';
  document.getElementById('audioClearBtn').hidden = true;
  document.getElementById('audioInput').value = '';
  document.getElementById('clipSection').classList.remove('visible');
  syncAudioTransport();
  saveSettings();
  updateGenerateState();
  updateHint();
  kickRender();
}

async function applyLoadedAudio(decoded, fileName, {
  sessionBuffer = null,
  skipSessionCache = false,
  audioSource = 'user',
  resetDuration = false,
} = {}) {
  stopAudio();
  audioBuf = decoded;
  // Every path through here is a real audio FILE (upload, template preview,
  // session restore). Layer audio sets its own origin in useLayerAudio.
  audioOrigin = { kind: 'file', name: fileName };
  trackName = fileName.replace(/\.[^.]+$/, '');
  audioFileName = truncateFileName(fileName, 32);
  const filenameInput = document.getElementById('exportFilename');
  if (filenameInput && !filenameInput.value.trim()) {
    filenameInput.value = trackName.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
  }
  syncLayerForm();
  document.getElementById('audioBtn').classList.add('loaded');
  document.getElementById('audioClearBtn').hidden = false;
  const audioLabelText = document.getElementById('audioBtn').querySelector('.upload-label-text');
  if (audioLabelText) audioLabelText.textContent = audioFileName;
  document.getElementById('audioBtn').querySelector('.upload-sub').textContent = formatTime(audioBuf.duration);
  syncMobileMediaNames();
  playBtn.disabled = false;
  syncPreviewButtons();
  // Reused clipDuration used to survive a genuinely NEW file (upload, or
  // switching which video's audio drives the scene) — correct for restoring
  // a saved scene (honor the trim the user picked, clamp only if the audio
  // turns out shorter), wrong for a fresh selection with no relationship to
  // whatever length the PREVIOUS track happened to be. Reported live: a 5s
  // upload clamped the trim window to 5s, and a longer file loaded right
  // after it stayed stuck at 5s — nothing ever asked for more.
  setClipDuration(resetDuration ? DEFAULT_CLIP_SEC : clipDuration, { persist: false });
  const maxStart = Math.max(0, audioBuf.duration - clipDuration);
  clipStart = Math.min(clipStart, maxStart);
  document.getElementById('clipSection').classList.add('visible');
  syncAudioTransport();
  buildTimelinePeaks();
  setClipStart(clipStart, { persist: false });
  if (!skipSessionCache && sessionBuffer) {
    sessionAudioCache = { buffer: sessionBuffer, name: fileName, source: audioSource };
    void persistSessionAudio(sessionBuffer, fileName, audioSource);
  }
  saveSettings();
  updateGenerateState();
  updateHint();
  kickRender();
}

/**
 * Make a video layer's own audio drive the scene.
 *
 * Everything downstream — the waveform, the analyser, the clip window, both
 * export paths — reads `audioBuf` and does not care where it came from, so
 * this is mostly decode-and-hand-over. What it adds is the ORIGIN, which is
 * the only thing that has to survive a reload, and the binding it implies:
 * from here on this layer's playback is `clipStart`, not its own videoStart
 * (see effectiveVideoStart).
 *
 * Decoded from whatever blob the layer currently holds — the downscaled proxy
 * once it exists, the original before that. Deliberately NOT gated on the
 * proxy finishing: that is ~65s on a five-minute source, and waiting that
 * long to hear the audio is worse than a transient read of the original.
 * decodeAudioData measured 627ms on an 851MB .mov.
 */
async function useLayerAudio(layerId, sourceBlob = null) {
  const pl = photoLayers[layerId];
  const key = layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`;
  // The caller's own bytes first, then memory, then cache, then network. The
  // cache write is fire-and-forget and lands well after the video starts
  // playing, so asking it first meant refusing to use audio from a video that
  // was on screen. The fetch covers remote sources (Pexels), never cached.
  let blob = sourceBlob || pl?._videoBlob || null;
  let rec = null;
  if (!blob) {
    rec = await sessionGet(key).catch(() => null);
    blob = rec?.blob || null;
  }
  // A blob: URL belongs to the page that made it. One that survived into a
  // restored scene is always dead, and fetching it only produces a confusing
  // ERR_FILE_NOT_FOUND in the console on every boot.
  if (!blob && pl?.bgVideoUrl && !pl.bgVideoUrl.startsWith('blob:')) {
    blob = await fetch(pl.bgVideoUrl).then(r => (r.ok ? r.blob() : null)).catch(() => null);
  }
  // "Gone", not "broken": a large source is uncached until its proxy lands, so
  // reloading mid-transcode leaves the layer pointing at a video never saved.
  if (!blob) {
    showToast(pl?.bgVideoDisplayName
      ? `“${pl.bgVideoDisplayName}” wasn’t saved before the reload — re-add it to get its sound back.`
      : 'Could not read that video’s audio.', 'audio-source-missing');
    return false;
  }

  let decoded;
  try {
    // Same shape as loadAudioFromUrl: the context may not exist yet, and
    // decodeAudioData needs one before any of the unlock dance matters.
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      setupAudioChain();
    }
    decoded = await audioCtx.decodeAudioData(await blob.arrayBuffer());
  } catch (_) {
    // A file with no audio track throws rather than returning silence.
    showToast('That video has no audio track.', 'video-no-audio-track');
    return false;
  }
  if (!decoded || decoded.duration <= 0) { showToast('That video has no audio track.', 'video-no-audio-track'); return false; }
  // A track can exist and still be nothing: a measured Pexels clip carried a
  // 253 kb/s stereo AAC track at -91 dB, which is digital silence. Adopting
  // it would swap a real soundtrack for nothing at all.
  if (!hasAudibleSignal(decoded.getChannelData(0))) {
    if (pl) pl._hasAudio = false;
    showToast('That video has no sound.', 'video-silent');
    return false;
  }
  if (pl) pl._hasAudio = true;

  const name = pl?.bgVideoDisplayName || rec?.name || 'Video';
  // Reuse the whole file path — clip re-clamp, peaks, labels, save — then
  // correct the origin, which is the one thing it gets wrong for a layer.
  await applyLoadedAudio(decoded, name, { skipSessionCache: true, resetDuration: true });
  audioOrigin = { kind: 'layer', layerId, name };
  // The layer's own in-point stops being consulted the moment it owns the
  // sound; clearing it keeps the stored data honest rather than leaving a
  // stale number that nothing reads.
  if (pl) pl.videoStart = 0;
  saveSettings();
  return true;
}

/**
 * Find out whether a video layer has audio worth offering, and remember it.
 *
 * Runs in the background on load so the source menu can leave out videos
 * that would give the user silence. Stock footage routinely ships a full but
 * silent audio track, so the presence of a track proves nothing.
 */
async function probeLayerAudio(layerId) {
  const pl = photoLayers[layerId];
  if (!pl || pl._hasAudio !== undefined) return;
  try {
    const blob = pl._videoBlob
      || (await sessionGet(layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`).catch(() => null))?.blob
      || (pl.bgVideoUrl ? await fetch(pl.bgVideoUrl).then(r => (r.ok ? r.blob() : null)).catch(() => null) : null);
    if (!blob) return;
    if (!audioCtx) { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); setupAudioChain(); }
    const decoded = await audioCtx.decodeAudioData(await blob.arrayBuffer());
    pl._hasAudio = !!decoded && decoded.duration > 0 && hasAudibleSignal(decoded.getChannelData(0));
  } catch (_) {
    pl._hasAudio = false; // no track at all, or undecodable
  }
}

/** True when this layer is the one currently supplying the scene's audio. */
function layerOwnsAudio(layerId) {
  return audioOrigin?.kind === 'layer' && audioOrigin.layerId === layerId;
}

/**
 * Audio was lost because its layer went away. Falling back to silence is the
 * honest outcome — the previous track, if any, is not recoverable from here.
 */
function dropLayerAudioIfOwned(layerId, reason = 'That video was removed') {
  if (!layerOwnsAudio(layerId)) return;
  clearAudio();
  showToast(`${reason} — the scene has no audio now.`, 'layer-audio-lost');
}

async function restoreSessionImage(layerId = 'photo') {
  const key = layerId === 'photo' ? SESSION_IMAGE_KEY : `img-${layerId}`;
  const imgRec = await sessionGet(key);
  const pl = photoLayers[layerId];
  if (!imgRec || pl?._imgEl) return;

  // A layer that holds or DECLARES a video is not waiting for a still.
  //
  // The session cache is keyed by layer id alone, and layer ids are reused
  // across templates — 21 of them share the id `photo`. So a still cached
  // under `img-<layerId>` by some other template would be applied over a
  // video layer here, and applyLoadedImage() nulls bgVideoUrl, permanently
  // replacing the video with someone else's picture. Confirmed by seeding
  // that cache key by hand: lion's video layer came back as the seeded still.
  // It is why lion and fire failed the reload sweep while passing in
  // isolation — the whole sweep shares one browser profile, so an earlier
  // template had already left a still under the same id.
  //
  // A blob: bgVideoUrl counts too: it is dead across sessions, but its bytes
  // are in the `vid-<id>` cache and restoreSessionVideo is what should serve
  // this layer, not us.
  if (pl?._videoEl || pl?.bgVideoUrl) return;

  // A template-sourced layer has a known-correct URL — a cached record whose
  // sourceUrl disagrees with it belongs to a DIFFERENT layer/image entirely.
  // Confirmed live: a wrong blob under one layer's cache key rendered wrong
  // forever, surviving reload and a full browser restart, because this
  // function used to trust whatever was cached with no check against what
  // SHOULD be there. Skip the mismatched cache and go straight to the real
  // source instead of silently rendering someone else's picture.
  if (pl?._templateAsset && imgRec.sourceUrl && !sameTemplateAsset(imgRec.sourceUrl, pl._templateAsset)) {
    console.warn(`[restore] cached image for "${layerId}" doesn't match its template asset — refetching`, { cached: imgRec.sourceUrl, expected: pl._templateAsset });
    try {
      const img = await loadImageFromUrl(pl._templateAsset);
      applyLoadedImage(img, imgRec.name || 'Image', {
        resetFocus: false,
        sessionSourceUrl: pl._templateAsset,
        skipSessionCache: true,
        layerId,
      });
    } catch (err) {
      console.warn('Template asset refetch failed:', err);
    }
    return;
  }

  // Stale caches from older builds may hold a JPEG-flattened copy of transparent or
  // animated source media — prefer refetching the original URL in that case.
  const staleFlattened = !!imgRec.sourceUrl && imgRec.blob?.type === 'image/jpeg'
    && /\.(png|webp|gif)(\?|$)/i.test(imgRec.sourceUrl);

  if (imgRec.blob && !staleFlattened) {
    try {
      const url = URL.createObjectURL(imgRec.blob);
      const img = new Image();
      const animated = await sniffAnimated(imgRec.blob, imgRec.sourceUrl || '');
      if (animated) img.dataset.tvAnimated = '1'; // keep blob URL alive so frames decode
      await new Promise((resolve, reject) => {
        img.onload = () => { if (!animated) URL.revokeObjectURL(url); resolve(); };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Image restore failed')); };
        img.src = url;
      });
      applyLoadedImage(img, imgRec.name || 'Image', {
        resetFocus: false,
        skipSessionCache: true,
        sessionBlob: imgRec.blob,
        layerId,
      });
      return;
    } catch (err) {
      console.warn('Session image blob restore failed:', err);
    }
  }

  if (imgRec.sourceUrl) {
    try {
      const img = await loadImageFromUrl(imgRec.sourceUrl);
      applyLoadedImage(img, imgRec.name || 'Image', {
        resetFocus: false,
        sessionSourceUrl: imgRec.sourceUrl,
        skipSessionCache: true,
        layerId,
      });
    } catch (err) {
      console.warn('Session image URL restore failed:', err);
    }
  }
}

async function restoreSessionVideo(layerId = 'photo') {
  const key = layerId === 'photo' ? SESSION_VIDEO_KEY : `vid-${layerId}`;
  const vidRec = await sessionGet(key);
  if (!vidRec?.blob) return false;
  const pl = photoLayers[layerId];
  if (pl?._videoEl) return false;
  const url = URL.createObjectURL(vidRec.blob);
  applyLoadedVideo(url, vidRec.name || 'Video', { revoke: false, persist: false, layerId, resetPlacement: false });
  return true;
}

async function restoreSessionUploads() {
  try {
    // Every photo-layer slot, not just the primary. cacheLayerVideo/persistSessionImage
    // already cache each secondary layer under its own `vid-${id}`/`img-${id}` key —
    // this loop is what was missing to ever read them back. Without it, a locally
    // uploaded video or image on any layer but the primary rendered fine for the
    // rest of the session it was uploaded in (the live <video>/<img> element was
    // still in memory) and then silently vanished — no error, no toast — the
    // instant that session ended, because the layer's `bgVideoUrl`/`imgUrl` is a
    // blob: URL, valid only in the tab that created it, and nothing ever
    // reconnected the layer to its IndexedDB-cached copy on the next load. That
    // included export: an export run in a later session composited every other
    // layer correctly and simply had nothing to draw for that one. Confirmed
    // against a real customer report — a secondary photo layer holding a
    // locally-uploaded video, `bgVideoUrl` a dead blob: URL in the saved settings.
    for (const layerId of photoLayerIds) {
      const videoRestored = await restoreSessionVideo(layerId);
      if (!videoRestored) await restoreSessionImage(layerId);
    }
    await restoreSessionAudio();
  } catch (err) {
    console.warn('Session restore failed:', err);
  }
}

function isUserSessionAudioRecord(audioRec) {
  if (!audioRec?.buffer) return false;
  if (audioRec.source === 'user') return true;
  if (audioRec.source === 'preview') return false;
  const name = String(audioRec.name || '').toLowerCase();
  return !name.includes('preview') && !name.includes('demo-loop');
}

async function restoreSessionAudio({ userOnly = false } = {}) {
  const audioRec = await sessionGet(SESSION_AUDIO_KEY);
  if (audioRec?.buffer && !audioBuf) {
    if (userOnly && !isUserSessionAudioRecord(audioRec)) return false;
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      setupAudioChain();
    }
    const decoded = await audioCtx.decodeAudioData(audioRec.buffer.slice(0));
    await applyLoadedAudio(decoded, audioRec.name || 'track.mp3', {
      skipSessionCache: true,
      audioSource: audioRec.source || 'user',
    });
    sessionAudioCache = {
      buffer: audioRec.buffer,
      name: audioRec.name || 'track.mp3',
      source: audioRec.source || 'user',
    };
    return true;
  }
  return !!audioBuf;
}

// imgClearBtn and imgInput are now inside the dynamically-built photo layer card;
// their handlers are wired in mountPhotoLayerPanel.

document.getElementById('audioClearBtn').addEventListener('click', e => {
  e.preventDefault();
  e.stopPropagation();
  clearAudio();
});

document.getElementById('audioInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const isUncompressed = /\.(wav|aiff?)$/i.test(file.name);
  const limitMB = isUncompressed ? 300 : MAX_AUDIO_MB;
  if (file.size > limitMB * 1024 * 1024) {
    showToast(`That track is too large. The limit is ${limitMB} MB — compress it or trim it first.`,
      { severity: 'error', reason: 'audio-too-large' });
    e.target.value = '';
    return;
  }

  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    setupAudioChain();
  }

  stopAudio();
  try {
    const buf = await file.arrayBuffer();
    const cacheBuf = buf.slice(0);
    audioBuf = await audioCtx.decodeAudioData(buf);

    if (audioBuf.duration > MAX_TRACK_MIN * 60) {
      const durationSec = audioBuf.duration;
      audioBuf = null;
      showToast(`That track is longer than ${MAX_TRACK_MIN} minutes — trim it to a shorter section first.`,
        { severity: 'error', reason: 'audio-too-long', extra: { durationSec: Math.round(durationSec) } });
      e.target.value = '';
      return;
    }

    window.tvCapture?.('audio_uploaded', {
      ext: (file.name.match(/\.([^.]+)$/)?.[1] || '').toLowerCase(),
      sizeMB: Math.round(file.size / 1024 / 1024),
      durationSec: Math.round(audioBuf.duration),
    });
    await applyLoadedAudio(audioBuf, file.name, { sessionBuffer: cacheBuf, resetDuration: true });
  } catch {
    showToast('Could not read that audio file — try an MP3 or WAV.',
      { severity: 'error', reason: 'audio-decode-failed' });
    e.target.value = '';
  }
});

function clearClipTimer() {
  if (clipEndTimer) {
    clearTimeout(clipEndTimer);
    clipEndTimer = null;
  }
}

const ICON_PLAY = '/icons/play.svg';
const ICON_PAUSE = '/icons/pause.svg';

function previewIconMarkup(playing, className = 'btn-icon', size = 16) {
  const src = playing ? ICON_PAUSE : ICON_PLAY;
  return `<img src="${src}" alt="" class="${className}" width="${size}" height="${size}" aria-hidden="true">`;
}

let previewCountdownTimer = null;
let previewPlayStartMs = 0;

function formatPreviewCountdown(remainingSec) {
  const s = Math.ceil(Math.max(0, remainingSec));
  const m = Math.floor(s / 60);
  return m > 0
    ? `${m}:${String(s % 60).padStart(2, '0')}`
    : `${String(s).padStart(2, '0')}s`;
}

function updatePreviewCountdown() {
  const playBtnEl = document.getElementById('playBtn');
  if (!playBtnEl || !isPlaying) return;
  const elapsed = (performance.now() - previewPlayStartMs) / 1000;
  const remaining = Math.max(0, clipDuration - elapsed);
  const countdownText = `Preview  ${formatPreviewCountdown(remaining)}`;
  const label = playBtnEl.querySelector('.btn-label');
  if (label) label.textContent = countdownText;
  const navLabel = document.getElementById('navPreviewBtn')?.querySelector('.nav-preview-label');
  if (navLabel) navLabel.textContent = countdownText;
}

function syncPreviewButtons() {
  const playing = isPlaying;
  clearInterval(previewCountdownTimer);
  previewCountdownTimer = null;
  // Preview should be look-only — dragging/selecting a layer while it's
  // actively playing was explicitly reported as unwanted. Every isPlaying
  // start/stop path already funnels through this one function, so hooking
  // it here covers all of them instead of touching each call site.
  window.__fabricOverlaySetInteractionLocked?.(playing);

  if (playing) {
    previewPlayStartMs = performance.now();
    previewCountdownTimer = setInterval(updatePreviewCountdown, 250);
  }

  const playBtnEl = document.getElementById('playBtn');
  if (playBtnEl) {
    setIcon(playBtnEl, playing ? 'square' : 'play');
    const label = playBtnEl.querySelector('.btn-label');
    if (label) label.textContent = playing ? `Preview  ${formatPreviewCountdown(clipDuration)}` : 'Preview';
    playBtnEl.setAttribute('aria-label', playing ? 'Stop preview' : 'Preview');
    playBtnEl.classList.toggle('is-playing', playing);
  }

  document.querySelectorAll('[data-preview-btn]').forEach(btn => {
    btn.innerHTML = previewIconMarkup(playing, 'tb-btn-icon', 16) +
      (btn.dataset.showLabel !== 'false' ? `<span>${playing ? 'Pause' : 'Preview'}</span>` : '');
    btn.setAttribute('aria-label', playing ? 'Pause' : 'Preview');
    btn.classList.toggle('is-playing', playing);
  });

  // Nav Preview button — mirrors playBtn state
  const navPrev = document.getElementById('navPreviewBtn');
  if (navPrev) {
    setIcon(navPrev, playing ? 'square' : 'play');
    const navLabel = navPrev.querySelector('.nav-preview-label');
    if (navLabel) navLabel.textContent = playing ? `Preview  ${formatPreviewCountdown(clipDuration)}` : 'Preview';
    navPrev.setAttribute('aria-label', playing ? 'Stop preview' : 'Preview');
    navPrev.classList.toggle('is-playing', playing);
    navPrev.disabled = playBtn.disabled; navPrev.title = playBtn.disabled ? 'Add a track to preview' : 'Preview';
  }
}

async function ensureAudioContext() {
  if (!audioBuf) return false;
  const ctx = await unlockPreviewAudio();
  return ctx?.state === 'running';
}

async function startAudio(offset = 0, { loop = true, clipEnd = null, loopSegment = null } = {}) {
  if (!audioBuf || !audioCtx) return;
  setupAudioChain();
  if (!analyser) return;
  if (audioCtx.state === 'suspended') {
    try { await audioCtx.resume(); } catch (e) { console.warn('AudioContext resume failed:', e); }
  }
  if (audioCtx.state !== 'running') return;
  clearClipTimer();
  if (audioSrc) { try { audioSrc.stop(); } catch(e){} }
  audioSrc = audioCtx.createBufferSource();
  audioSrc.buffer = audioBuf;
  const startAt = Math.max(0, Math.min(offset, audioBuf.duration));
  if (clipEnd !== null) {
    const endAt = Math.min(clipEnd, audioBuf.duration);
    const segment = endAt - startAt;
    audioSrc.loop = loopSegment !== null ? loopSegment : segment > 0.15;
    if (audioSrc.loop) {
      audioSrc.loopStart = startAt;
      audioSrc.loopEnd = Math.max(startAt + 0.2, endAt - 0.002);
    } else {
      audioSrc.loop = false;
    }
  } else {
    audioSrc.loop = loop;
  }
  audioSrc.connect(analyser);
  audioSrc.start(0, startAt);
  startedAt = audioCtx.currentTime - startAt;
  pausedAt = startAt;
  isPlaying = true;
  syncPlayIcon();
  syncPreviewButtons();

  if (clipEnd !== null && !audioSrc.loop) {
    const playMs = Math.max(0, (Math.min(clipEnd, audioBuf.duration) - startAt) * 1000);
    clipEndTimer = setTimeout(() => {
      if (isPlaying) {
        stopAudio(clipStart);
        if (EMBED_MODE && window.parent !== window) {
          window.parent.postMessage({ type: 'trackvis-preview', action: 'ended' }, '*');
        }
      }
    }, playMs);
  } else if (clipEnd !== null && audioSrc.loop) {
    const playMs = Math.max(0, (Math.min(clipEnd, audioBuf.duration) - startAt) * 1000);
    clipEndTimer = setTimeout(() => {
      if (isPlaying) stopAudio(clipStart);
    }, playMs);
  }
}

function stopAudio(freezeAt = null) {
  clearClipTimer();
  if (audioSrc) { try { audioSrc.stop(); } catch(e){} audioSrc = null; }
  pausedAt = freezeAt !== null ? freezeAt : clipStart;
  isPlaying = false;
  syncPlayIcon();
  // Park every video on the frame the scene starts from. A canvas that keeps
  // playing on its own is the odd one out — Canva, CapCut and Premiere all
  // show a still until you press play — and it makes a still composition
  // impossible to judge, besides burning battery on an idle tab.
  // isGenerating guards the export path, which drives the videos itself.
  if (!isGenerating) parkVideosAtStart();
  if (!isGenerating) introAnimStart = null;
  syncPreviewButtons();
}

function isAudioReactive() {
  return analyser && (isPlaying || isGenerating);
}

function nextAnimationFrame() {
  return new Promise(resolve => requestAnimationFrame(resolve));
}

async function togglePreview() {
  if (!audioBuf) return;
  if (isPlaying) {
    window.tvCapture?.('preview_toggled', { action: 'pause' });
    stopAudio(clipStart);
    return;
  }
  window.tvCapture?.('preview_toggled', { action: 'play' });
  const ctx = await unlockPreviewAudio();
  if (!ctx || ctx.state !== 'running') return;
  await nextAnimationFrame();
  // Pressing Play with the animation timing lane's scrubber parked somewhere
  // resumes from THERE, not from the top — the same expectation any video
  // scrubber sets. Read directly off the frozen value rather than
  // reconstructing it via getAnimClockMs() - introAnimStart: that
  // subtraction is only exact at the instant the scrub was set, and drifts
  // by however long you wait before pressing Play, since a pinned scrub's
  // introAnimStart never gets refreshed again on its own — reported live as
  // "jumps 2 seconds and change" after pausing before hitting Play.
  const resumeOffsetSec = scrubbingIntro && scrubFrozenClockMs != null
    ? Math.max(0, Math.min(clipDuration, scrubFrozenClockMs / 1000))
    : 0;
  scrubbingIntro = false;
  scrubFrozenClockMs = null;
  if (!hasAnyIntroAnim()) introAnimStart = null;
  else introAnimStart = performance.now() - resumeOffsetSec * 1000;
  // Line every video up with the moment the audio is about to start from —
  // including a resumed scrub offset, or a video layer would keep starting
  // over from the top while the audio and every text layer correctly picked
  // up from where the scrubber was pinned.
  syncVideosToClipStart({ extraOffsetSec: resumeOffsetSec });
  await startAudio(clipStart + resumeOffsetSec, { loop: false, clipEnd: clipStart + clipDuration });
}

/**
 * Seek every video to where the scene is about to begin.
 *
 * Aligns the START. It cannot hold them in lockstep afterwards: a <video>
 * runs on its own clock and the audio runs on the AudioContext's, so long
 * clips still drift. The export path does not have this problem — it seeks
 * every frame deterministically (seekExportVideosToTime).
 */
function syncVideosToClipStart({ play = true, extraOffsetSec = 0 } = {}) {
  const seek = (el, id, layer) => {
    if (!(el instanceof HTMLVideoElement)) return;
    try {
      el.currentTime = effectiveVideoStart(id, layer, audioOrigin, clipStart) + extraOffsetSec;
      if (play) el.play().catch(() => {});
      else { el.pause(); kickRender(); }
    } catch (_) {}
  };
  for (const id of photoLayerIds) seek(photoLayers[id]?._videoEl, id, photoLayers[id]);
  for (const id of imageLayerIds) seek(imageLayers[id]?.imgEl, id, imageLayers[id]);
}

/** Show the still frame the scene begins on, rather than free-running video. */
function parkVideosAtStart() {
  syncVideosToClipStart({ play: false });
}

async function startEmbedPreview(startSec, durationSec) {
  if (!audioBuf) return;
  const ctx = await unlockPreviewAudio();
  if (!ctx || ctx.state !== 'running') return;
  if (isPlaying) stopAudio(clipStart);
  const maxStart = Math.max(0, audioBuf.duration - 0.1);
  clipStart = Math.max(0, Math.min(startSec, maxStart));
  const maxDur = audioBuf.duration - clipStart;
  clipDuration = Math.max(0.15, Math.min(durationSec, maxDur));
  await nextAnimationFrame();
  startIntroAnimAt(performance.now());
  await startAudio(clipStart, { loop: false, clipEnd: clipStart + clipDuration, loopSegment: false });
}

async function captureSceneSnapshot({ audioUrl, startSec, durationSec }) {
  await unlockPreviewAudio();

  const staggerCount = getIntroSequence().length;
  introAnimStart = performance.now() - introDurationMs - staggerCount * introStaggerMs() - 50;

  if (!audioBuf && audioUrl) {
    try { await loadAudioFromUrl(audioUrl); } catch (_) {}
  }

  const maxStart = audioBuf ? Math.max(0, audioBuf.duration - 0.1) : 0;
  const start = Math.max(0, Math.min(startSec, maxStart));
  const dur = audioBuf
    ? Math.max(0.15, Math.min(durationSec, audioBuf.duration - start))
    : Math.max(0.15, durationSec);
  const endSec = start + dur;
  const seekSec = Math.max(start, endSec - 1);

  clipStart = start;
  clipDuration = dur;

  if (audioBuf) {
    stopAudio(seekSec);
    await nextAnimationFrame();
    startIntroAnimAt(performance.now() - 99999);
    await startAudio(seekSec, { loop: false, clipEnd: endSec, loopSegment: false });
    await new Promise(resolve => setTimeout(resolve, 700));
    stopAudio(Math.max(start, endSec - 0.05));
  }

  introAnimStart = performance.now() - 99999;
  drawFrame();
  await nextAnimationFrame();
  return canvas.toDataURL('image/jpeg', 0.92);
}

function bindPreviewControl(el) {
  if (!el) return;
  let lastToggle = 0;
  let touchHandled = false;
  const run = async (e) => {
    if (el.disabled) return;
    const now = Date.now();
    if (now - lastToggle < 900) {
      e.preventDefault();
      return;
    }
    lastToggle = now;
    e.preventDefault();
    await togglePreview();
  };
  el.addEventListener('touchend', (e) => {
    touchHandled = true;
    void run(e);
    setTimeout(() => { touchHandled = false; }, 1000);
  }, { passive: false });
  el.addEventListener('click', (e) => {
    if (touchHandled) return;
    void run(e);
  });
}

bindPreviewControl(playBtn);
bindPreviewControl(document.getElementById('toolbarPreview'));
bindPreviewControl(document.getElementById('navPreviewBtn'));

document.getElementById('getJsonBtn')?.addEventListener('click', async () => {
  const json = JSON.stringify(window.__tvApp.buildSettingsSnapshot(), null, 2);
  try {
    await copyTextToClipboard(json);
  } catch (_) {
    copyTextWithExecCommand(json);
  }
  showToast('Settings JSON copied to clipboard.');
});

document.getElementById('undoBtn')?.addEventListener('click', performUndo);
document.getElementById('redoBtn')?.addEventListener('click', performRedo);

document.addEventListener('keydown', e => {
  if (e.code === 'Escape' && exportOverlayActive) {
    e.preventDefault();
    exportAbortController?.abort();
    return;
  }
  // Space used to toggle preview playback from here. It is deliberately gone:
  // the shortcut fired when the visible Preview button (#navPreviewBtn) still
  // held focus after a click, so a keystroke meant for anything else restarted
  // the song. Playback is now click-only, which is what it should have been —
  // there is no keyboard binding for it at all.
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable;
  if (typing) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) performRedo(); else performUndo();
  }
});

stageWrap.addEventListener('dblclick', e => {
  if (!bgImage && !bgVideo) return;
  const { cx, cy } = canvasCoords(e);
  if (inWaveRegion(cx, cy)) {
    waveX = 0.5;
    waveY = 0.78;
  } else {
    if (photoLayers.photo) { photoLayers.photo.frame = null; photoLayers.photo.content = null; }
    syncPrimaryPhotoGlobalsFromLayer();
  }
  saveSettings();
});

// Historically "is there a background photo/video" — the only thing a scene
// could contain besides text. A scene is now closer to a blank canvas (any
// mix of text/shapes/images/photos, no privileged background slot), so the
// export gate needs to ask "is there ANYTHING visible to render" instead of
// just checking for artwork. Reported live: a text-only or shape-only scene
// with a song loaded couldn't download at all, with no way to tell why
// ("Add artwork to download" on a scene that had no artwork BY DESIGN).
function anyPhotoMedia() {
  return !!(bgImage || bgVideo)
    || photoLayerIds.some(id => id !== 'photo' && (photoLayers[id]?._imgEl || photoLayers[id]?._videoEl))
    // .imgEl covers stickers/uploaded images; .shape covers vector shapes,
    // which never have an imgEl at all — omitting this meant a shape-only
    // scene still read as "no media".
    || imageLayerIds.some(id => !!(imageLayers[id]?.imgEl || imageLayers[id]?.shape))
    || Object.values(textLayers).some((t) => t.text?.trim());
}

function updateGenerateState() {
  const hasMedia = anyPhotoMedia();
  const ready = !!(hasMedia && audioBuf);
  genBtn.disabled = !ready;
  saveFrameBtn.disabled = !ready;
  exportAllBtn.disabled = !ready;
  if (!ready) {
    genBtn.title = !audioBuf && !hasMedia ? 'Add a track and something to the scene to download' : !audioBuf ? 'Add a track to download' : 'Add something to the scene to download';
  } else {
    genBtn.title = 'Download';
  }
  if (toolbarExportEl) {
    toolbarExportEl.disabled = !ready;
    toolbarExportEl.title = genBtn.title;
  }
  if (navDownloadBtn) {
    navDownloadBtn.disabled = !ready;
    navDownloadBtn.title = genBtn.title;
  }
}

function canvasCoords(e) {
  const r  = canvas.getBoundingClientRect();
  const sx = canvas.width  / r.width;
  const sy = canvas.height / r.height;
  const cx = ((e.clientX ?? e.touches[0].clientX) - r.left) * sx;
  const cy = ((e.clientY ?? e.touches[0].clientY) - r.top)  * sy;
  return { cx, cy };
}

function inWaveRegion(cx, cy) {
  // The Fabric overlay's own Rect proxy now owns wave drag/scale (see
  // fabric-overlay.js); short-circuit the legacy native hit-test the same
  // way hitTextLayer does, so the same drag isn't processed twice. This is
  // the single choke point for all native wave-drag entry points (hover
  // cursor, mousedown, touchstart, dblclick-to-reset).
  if (isFabricOverlayActive()) return false;
  if (!waveVisible) return false;
  const wx = waveX * canvas.width;
  const wy = waveY * canvas.height;
  const b = getWaveBounds(wx, wy, waveWidthPx());
  return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
}

function hitPhoto(cx, cy) {
  if (!bgImage && !bgVideo) return false;
  // 'photo' explicitly: this runs outside the draw tree, where _photoDrawId
  // still names whichever layer was painted last.
  const layout = getImageLayout('photo');
  if (!layout) return false;
  const { dx, dy, dw, dh } = getImageRect(layout, 'photo');
  return cx >= dx && cx <= dx + dw && cy >= dy && cy <= dy + dh;
}

function scaleRef() {
  return canvas.width / 1080;
}

function layerFontSize(layer) {
  return Math.round(layer.size * scaleRef());
}

function layerFontCss(layer) {
  const fam = FONT_FAMILIES[layer.family] || FONT_FAMILIES[DEFAULT_FAMILY];
  const weight = layer.bold ? 700 : 400;
  const style = layer.italic ? 'italic ' : '';
  return `${style}${weight} ${layerFontSize(layer)}px ${fam.stack}`;
}

// fabric.Text takes fontFamily/fontWeight/fontStyle as separate properties
// (not a CSS shorthand string) — same source values as layerFontCss above,
// exposed for the Fabric overlay proxy so ITS own live-gesture box tracks
// the real custom font's metrics instead of Fabric's system-font default.
function getLayerFontProps(layer) {
  const fam = FONT_FAMILIES[layer.family] || FONT_FAMILIES[DEFAULT_FAMILY];
  return {
    fontFamily: fam.stack,
    fontWeight: layer.bold ? 700 : 400,
    fontStyle: layer.italic ? 'italic' : 'normal',
  };
}

function layerDisplayText(layer) {
  const t = layer.text.trim();
  if (layer.textTransform === 'upper') return t.toUpperCase();
  if (layer.textTransform === 'lower') return t.toLowerCase();
  return t;
}

// Greedy word-wrap of a single line to maxWidth px. Assumes ctx.font is
// already set to the layer's real font (callers set it before wrapping, not
// here, so a caller wrapping many lines only pays for one ctx.font write).
// Word-wrap first; when a single word is wider than maxWidth on its own,
// drop to character-level breaking for just that word instead of letting
// it overflow past the container — matches Canva exactly (drag the box
// narrower than a word and it breaks mid-word, down to one letter per line
// at the extreme). Previously words-only, so a container dragged narrower
// than the longest word just overflowed instead of collapsing — a real
// reported gap ("doesn't collapse to the letter"), fixed here rather than
// clamping the container's minimum width, since character wrap makes any
// width achievable.
function wrapTextLine(line, maxWidth) {
  if (!line) return [line];
  const words = line.split(' ');
  const out = [];
  let cur = '';
  const fits = s => ctx.measureText(s).width <= maxWidth;

  for (const word of words) {
    const attempt = cur ? cur + ' ' + word : word;
    if (fits(attempt)) { cur = attempt; continue; }
    if (cur) out.push(cur);
    cur = '';
    if (fits(word)) { cur = word; continue; }
    // Word alone is still too wide — character-split it.
    let chunk = '';
    for (const ch of word) {
      const test = chunk + ch;
      if (!fits(test) && chunk) { out.push(chunk); chunk = ch; }
      else chunk = test;
    }
    cur = chunk;
  }
  if (cur) out.push(cur);
  return out;
}

// layer.wrapWidth (fraction of canvas width, same convention as x/y) is set
// by dragging a text proxy's left/right handle — when present, text reflows
// to fit it (soft wrap) on top of the user's own explicit "\n" line breaks
// (hard wrap), matching how the validated prototype's Textbox-based left/
// right handles behaved. Left unset (the default for every existing layer),
// nothing changes — full backward compatible, auto-width as before.
function layerTextLines(layer) {
  const text = layerDisplayText(layer);
  if (!text) return [];
  const hardLines = text.split('\n');
  if (!layer.wrapWidth) return hardLines;
  ctx.font = layerFontCss(layer);
  const maxWidth = layer.wrapWidth * canvas.width;
  return hardLines.flatMap(line => wrapTextLine(line, maxWidth));
}

function layerLineHeight(layer) {
  return layerFontSize(layer) * (layer.lineHeight ?? 1.15);
}

function measureLayerTextBlock(layer) {
  const lines = layerTextLines(layer);
  if (!lines.length) return null;

  ctx.font = layerFontCss(layer);
  const lineH = layerLineHeight(layer);
  // Widest actual line — the INK, as opposed to the wrap FRAME.
  let inkW = 0;
  for (const line of lines) {
    inkW = Math.max(inkW, ctx.measureText(line).width);
  }
  // The box IS the ink, always — the selection border, the hover border and
  // the rotation pivot all hug the glyphs, which is what every reference
  // editor does and what was asked for directly ("the purple border should
  // wrap the text perfectly... I should be able to drag the left/right
  // handles and it should still tightly wrap the glyphs").
  //
  // layer.wrapWidth stays exactly what it always was — the constraint the
  // text WRAPS at, set by dragging a side handle. It is simply no longer the
  // box: a wrapWidth wider than the text (routine — corner-scaling multiplies
  // it, and one live layer had 1.119, a 1209px wrap box on a 1080px artboard)
  // used to inflate the selection border to match, so selection ballooned
  // while hover hugged. Dragging a side handle still sets wrapWidth from the
  // drag, the text re-wraps, and the box then re-measures onto the new
  // longest line — so it keeps hugging instead of freezing at the dragged
  // width.
  //
  // This was previously the other way round, and the reason is worth keeping:
  // capping the box to ink HERE while the live Fabric proxy stayed at the
  // full drag width gave the box and the text block two different centres,
  // so a rotated layer visibly broke out of its box. That bug was a
  // MISMATCH, not the tight width itself — the proxy and the renderer both
  // read this one function, so moving them to ink together keeps the two
  // centres identical. The symmetry that matters is textCenterFromLayer <->
  // textLayerFromCenter (text-box-math.js), which is width-agnostic and
  // holds for any consistent w; align keeps meaning the same edge, so no
  // rendered text moves.
  const w = inkW;
  // Vertical extent, measured RELATIVE TO the 'top' baseline the renderer
  // draws each line at (fillText y = i*lineH, textBaseline='top'). Canvas
  // metrics are baseline-relative, so measuring against any other baseline
  // mis-places the box — the old version used alphabetic-baseline probe
  // extents positioned from this same origin, two mismatched frames, so the
  // box (and the selection border and rotation pivot derived from it) sat
  // tight at the top and floated well below the text, reserving descender
  // depth all-caps never uses. `aTop` is how far the ink reaches ABOVE the
  // draw origin (ascenders/caps poke up past it), `dTop` how far below. Max
  // across lines so every line shares one tight height — the SAME extents the
  // text-background fill measures (visual-effects textDecorationFor), so the
  // border and the background can't disagree.
  //
  // Per-string, not a fixed font probe: this hugs the actual glyphs (what was
  // asked for), matching the background, at the cost of the box adjusting
  // slightly as a descender is typed — the background already does exactly
  // that, so the two stay consistent.
  const prevBaseline = ctx.textBaseline;
  ctx.textBaseline = 'top';
  let aTop = 0;
  let dTop = 0;
  for (const line of lines) {
    if (!line) continue;
    const m = ctx.measureText(line);
    aTop = Math.max(aTop, m.actualBoundingBoxAscent || 0);
    dTop = Math.max(dTop, m.actualBoundingBoxDescent || 0);
  }
  ctx.textBaseline = prevBaseline;
  // All-blank/space block: fall back to a plausible cap-to-descender split so
  // a box still appears (and topInsetFrac stays finite).
  if (aTop === 0 && dTop === 0) { aTop = layerFontSize(layer) * 0.1; dTop = layerFontSize(layer) * 0.9; }
  const ascent = aTop;
  const descent = dTop;
  const h = (lines.length - 1) * lineH + aTop + dTop;
  // The box's TOP sits aTop ABOVE the draw origin (the layer.y anchor). As a
  // fraction of h so it survives a uniform corner-scale unchanged — the
  // proxy round-trip (textCenterFromLayer/textLayerFromCenter) reads this.
  const topInsetFrac = h > 0 ? -aTop / h : 0;
  // `w` is the FRAME, and stays the one value geometry and persistence use.
  // `inkW` is for drawing around the glyphs instead — see the hover outline.
  return { lines, w, h, lineH, ascent, descent, inkW, topInsetFrac };
}


/**
 * Apply one of the user's OWN saved templates.
 *
 * Extracted from the `?mytpl=` boot path so the Templates panel can apply a
 * personal template in place instead of navigating. It was the only apply that
 * still required a page load, which made every personal tile in the new panel
 * dead — applyTemplateFromCatalog knows public templates only, so clicking one
 * failed with "Template not found".
 *
 * Stays in main.js deliberately: it reaches for a dozen module locals (session
 * IDB keys, applySettingsObject's ctx, the UI resyncs). Passing
 * those to an external module would be the injected-dependency smell, for one
 * call site.
 *
 * @returns {Promise<boolean>} whether a template was actually applied.
 */
async function applyMyTemplate(id) {
  const tpl = await myTplGet(id).catch(() => null);
  if (!tpl?.settings) return false;

  // A locally-uploaded primary video was never bundled at save time (only its
  // stale SESSION_IMAGE_KEY cache slot was, if anything happened to be in it —
  // see saveCurrentAsMyTemplate). Loading that stale image as if it were the
  // primary asset silently shows unrelated leftover art instead of the user's
  // actual video. Detect that case and skip it rather than restore garbage.
  const primaryVideoUnrecoverable = typeof tpl.settings.bgVideoUrl === 'string'
    && tpl.settings.bgVideoUrl.startsWith('blob:');
  // Write bundled image blobs into session IDB first so the stale-blob-URL
  // restore path in applySettingsObject finds them (makes templates portable).
  // Always clear primary photo session key first — prevents bleed from prior template
  await sessionDelete(SESSION_IMAGE_KEY);
  if (tpl.mediaBlobs && typeof tpl.mediaBlobs === 'object') {
    await Promise.all(
      Object.entries(tpl.mediaBlobs).map(([lid, entry]) => {
        if (lid === 'photo' && primaryVideoUnrecoverable) return Promise.resolve();
        const blob = entry?.blob ?? (entry instanceof Blob ? entry : null);
        const srcUrl = entry?.sourceUrl || null;
        const name = entry?.name || tpl.settings?.imageLayers?.[lid]?.imgDisplayName || 'Image';
        const key = lid === 'photo' ? SESSION_IMAGE_KEY : `img-${lid}`;
        // Provenance matters now: resolveLayerMedia only accepts a cached blob
        // for a template-owned layer when its sourceUrl proves it came from
        // that layer's own asset. A blob stored with a null sourceUrl is
        // unmatchable and gets refused in favour of refetching.
        if (blob instanceof Blob) return persistSessionImage(blob, name, srcUrl, key);
        if (srcUrl) return persistSessionImage(null, name, srcUrl, key);
        return Promise.resolve();
      })
    );
  }
  applySettingsObject(tpl.settings, makeSettingsCtx(), { fromTemplate: true });
  rebuildAllProxies(); // template settings can introduce/remove layer ids
  await restoreSessionImage();
  await rehydrateIconLayers(); // icon layers rebuild from iconFile, not from stored bytes
  // syncWaveUI (not just updateWaveColorSwatches): a saved template can flip
  // the wave's visible/animate state, and those checkboxes are painted DOM
  // too — the same staleness applyDefaultLayout had for color.
  syncPhotoUI(); updateIntroOrderUI(); syncWaveUI(); updateBgSwatches(); resetIntroAnim();
  if (!EMBED_MODE) {
    const restoredAudio = await restoreSessionAudio({ userOnly: true });
    if (!restoredAudio) clearAudio();
  }
  if (primaryVideoUnrecoverable && !EMBED_MODE) {
    hint.textContent = 'This template’s video wasn’t saved (only photos carry over) — re-upload it to restore the background.';
  }
  saveSettings();
  return true;
}

function getVisibleIntroOrder() {
  return introOrder.filter(id => {
    const tl = textLayers[id];
    if (tl) return tl.animate && tl.text.trim();
    return false; // image layers don't participate in text intro stagger
  });
}

// Ordered intro participants: the animating text cascade plus the non-text
// layers (waveform, media layers), each slotted in by its layer-stack
// (layerOrder) position — so everything staggers in by stack order instead of
// the wave leading. The single source of truth for every layer's stagger index.
function getIntroSequence() {
  let out = getVisibleIntroOrder();
  const extras = [];
  if (waveVisible && waveAnimate) extras.push('wave');
  // Photo/video layers stagger in by stack order too (previously all faded at once).
  for (const id of photoLayerIds) {
    const pl = photoLayers[id];
    if (pl && pl.visible !== false && pl.introAnimate && (pl._imgEl || pl._videoEl)) extras.push(id);
  }
  // Generic image layers (stickers, logo-as-image, shapes) were never added
  // here at all, so getIntroStaggerIndex(id) always fell through to -1 ->
  // clamped to 0 -> every one of them started at t=0 with zero stagger delay
  // no matter where it sat in the stack, while a staggered photo/video layer
  // a few slots later was still mid-delay. Read as "the shape appears
  // instantly, the photo takes forever" even though both share the same
  // introDurationMs and easing curve — reported live right after shapes were
  // given a working intro at all.
  for (const id of imageLayerIds) {
    const il = imageLayers[id];
    if (il && il.visible && il.introAnimate) extras.push(id);
  }
  for (const id of extras) {
    const stackIdx = layerOrder.indexOf(id);
    let insertAt = out.length;
    for (let i = 0; i < out.length; i++) {
      if (layerOrder.indexOf(out[i]) > stackIdx) { insertAt = i; break; }
    }
    out = [...out.slice(0, insertAt), id, ...out.slice(insertAt)];
  }
  return out;
}

function getIntroStaggerIndex(id) {
  return getIntroSequence().indexOf(id);
}

// Layout/rect for the photo layer CURRENTLY BEING DRAWN.
//
// These were four separate functions (getImageLayout, getCoverLayout,
// getInsetLayout, getImageRect) computing exactly the same geometry as
// getPhotoLayerLayout/getPhotoLayerRect, differing only in reading the module
// globals instead of taking a layer. Two implementations of one transform is
// how the logo's rect and hitImageLayer drifted apart, and it is the duplication
// Stage C exists to remove.
//
// `id` defaults to the layer being drawn: drawPhotoLayer sets _photoDrawId
// before swapping a secondary layer's values into the globals, so inside the
// draw tree this resolves to whichever layer is actually being painted.
// OUTSIDE a draw — hit-testing, panning — _photoDrawId is whatever was painted
// last, so those callers pass 'photo' explicitly.
//
// Media comes from getPhotoLayerMediaSize(id), which reads the globals for the
// primary and the layer's own element for a secondary. That is exactly what the
// old globals-based versions did, so this is a refactor and not a behaviour
// change.
function drawingPhotoLayerOf(id) {
  return photoLayers[id] || photoLayers.photo;
}

function getImageLayout(id = _photoDrawId) {
  const pl = drawingPhotoLayerOf(id);
  if (!pl) return null;
  return getPhotoLayerLayout(pl, getPhotoLayerMediaSize(id));
}

function getImageRect(layout, id = _photoDrawId) {
  const pl = drawingPhotoLayerOf(id);
  if (!pl || !layout) return null;
  return getPhotoLayerRect(pl, layout);
}

// Derived from frame/content, NOT from imgFit/imgInsetScale/imgCoverZoom.
//
// This was a second, independent copy of the fit math. Leaving it reading the
// legacy fields would have made it silently stale the moment a drag committed,
// since gestures now write the frame and leave those fields at their pre-drag
// values — motion and pan would have run on pre-drag geometry.
function getPhotoLayerLayout(pl, mediaSize) {
  const w = mediaSize?.width, h = mediaSize?.height;
  if (!w || !h) return null;
  const fc = ensureFrameContent(pl, canvas.width, canvas.height, w, h);
  if (!fc) return null;
  const draw = drawRectFromPhotoLayer(pl, canvas.width, canvas.height, w, h);
  const f = frameRect(fc.frame, canvas.width, canvas.height);
  const dw = draw.width, dh = draw.height;
  // `frame` and `draw` are both carried, because they are genuinely different
  // rectangles: the frame is the clip, the draw rect is the media painted into
  // it, and the part of the draw rect outside the frame IS the crop. Callers
  // that conflated them are what made the selection box and the image disagree.
  const common = { dw, dh, frame: f, draw: { dx: draw.left, dy: draw.top, dw, dh } };
  if (!isFullFrame(fc.frame)) {
    // Inset: the mask is what moves, so pan room is the space left around it.
    return { ...common, inset: true, maxPanX: Math.max(0, canvas.width - f.w), maxPanY: Math.max(0, canvas.height - f.h) };
  }
  // Full frame: the media moves inside a fixed mask, so pan room is its overhang.
  return { ...common, inset: false, maxPanX: Math.max(0, dw - f.w), maxPanY: Math.max(0, dh - f.h) };
}

// Where the media is PAINTED. Comes straight from the layout's draw rect, which
// is derived from frame+content.
//
// This used to position from imgFocusX/imgFocusY. Those no longer change when a
// gesture commits — the frame does — so the drawn image kept its pre-drag
// position while its size tracked the new frame, and the selection box drifted
// away from the picture.
function getPhotoLayerRect(pl, layout) {
  return { ...layout.draw };
}

// captureStream(0) only advances on an explicit request, but WHERE that method
// lives differs per browser: Chromium puts requestFrame() on the video track
// (spec-compliant), Firefox puts it on the MediaStream itself. Calling only the
// track-level form silently no-ops in Firefox, freezing the exported video on
// its first frame while audio keeps recording normally.
function requestExportVideoFrame() {
  if (recordVideoTrack?.requestFrame) recordVideoTrack.requestFrame();
  else if (recordCaptureStream?.requestFrame) recordCaptureStream.requestFrame();
}

function getAnimClockMs() {
  // isGenerating (export) must win over everything else — it is the one
  // case where the clock MUST advance deterministically per rendered frame,
  // never freeze. Checking a lingering scrub first was a real regression:
  // scrubbing the lane, then hitting Download without ever pressing
  // Play/Stop or closing the lane (both of which clear it), left
  // scrubFrozenClockMs stuck non-null — every exported frame then read the
  // SAME frozen instant instead of its own exportFrameTimeSec, so any
  // photo/video/text layer whose intro progress depended on the clock
  // actually advancing got the same (often 0) alpha for the entire export.
  // Reported live as "photo and video layers don't render in exports."
  if (isGenerating) return exportFrameTimeSec * 1000;
  // A pinned lane scrub freezes the clock at exactly that instant, for the
  // EDITOR preview only. Without this, elapsed = getAnimClockMs() -
  // introAnimStart kept growing with real time even while "paused" on a
  // scrub (introAnimStart was only ever set ONCE, at scrub time) — the scene
  // silently kept animating underneath a marker that looked frozen, and
  // pressing Play however many seconds later resumed from wherever the
  // scene had actually drifted to, not from the second the marker showed.
  if (scrubFrozenClockMs != null) return scrubFrozenClockMs;
  return performance.now();
}

function getExportElapsedSec() {
  if (!isGenerating) return null;
  return exportFrameTimeSec;
}

function getClipAnimT() {
  const exportElapsed = getExportElapsedSec();
  if (exportElapsed !== null) {
    return (exportElapsed % clipDuration) / clipDuration;
  }
  if (isPlaying && audioCtx) {
    return ((audioCtx.currentTime - startedAt) % clipDuration) / clipDuration;
  }
  if (exportOverlayActive) return 0;
  return ((performance.now() / 1000) % clipDuration) / clipDuration;
}

function getLoopTimeSec() {
  const exportElapsed = getExportElapsedSec();
  if (exportElapsed !== null) return exportElapsed;
  if (isPlaying && audioCtx) return Math.max(0, audioCtx.currentTime - startedAt);
  if (exportOverlayActive) return 0;
  return performance.now() / 1000;
}

function resetExportPlayback() {
  window.__tvApp?.stopExportFrameLoop?.();
  stopExportAudio();
  void window.__tvApp?.releaseExportWakeLock?.();
  if (audioSrc) { try { audioSrc.stop(); } catch (_) {} audioSrc = null; }
  isGenerating = false;
  isPlaying = false;
  syncPlayIcon();
  recordVideoTrack = null;
  recordCaptureStream = null;
  exportCaptureCanvas = null;
  exportCaptureCtx = null;
  introAnimStart = null;
  exportAudioStopAt = 0;
  pausedAt = clipStart;
}

function stopExportAudio() {
  if (exportAudioStopTimer) {
    clearTimeout(exportAudioStopTimer);
    exportAudioStopTimer = null;
  }
  if (exportKeepAliveOsc) {
    try { exportKeepAliveOsc.stop(); } catch (_) {}
    exportKeepAliveOsc = null;
  }
  exportAudioStopAt = 0;
}

function startExportAudio(loopStart, durationSec, recordDest) {
  stopExportAudio();
  if (!audioCtx || !audioBuf) return;

  const loopEnd = Math.min(audioBuf.duration, loopStart + durationSec);
  const segment = loopEnd - loopStart;
  const stopAt = audioCtx.currentTime + durationSec;
  exportAudioStopAt = stopAt;

  if (audioSrc) { try { audioSrc.stop(); } catch (_) {} audioSrc = null; }

  const src = audioCtx.createBufferSource();
  src.buffer = audioBuf;
  if (segment > 0.2) {
    src.loop = true;
    src.loopStart = loopStart;
    src.loopEnd = Math.max(loopStart + 0.2, loopEnd - 0.002);
  }
  src.connect(analyser);
  src.start(0, loopStart);
  try { src.stop(stopAt); } catch (_) {}
  audioSrc = src;
  startedAt = audioCtx.currentTime - loopStart;
  exportAudioEpoch = audioCtx.currentTime;

  exportAudioStopTimer = setTimeout(() => {
    if (audioSrc === src) {
      try { src.stop(); } catch (_) {}
      audioSrc = null;
      isPlaying = false;
  syncPlayIcon();
    }
    exportAudioStopTimer = null;
  }, durationSec * 1000 + 150);

  if (recordDest) {
    const keepGain = audioCtx.createGain();
    keepGain.gain.value = 0.0001;
    exportKeepAliveOsc = audioCtx.createOscillator();
    exportKeepAliveOsc.frequency.value = 440;
    exportKeepAliveOsc.connect(keepGain);
    keepGain.connect(recordDest);
    exportKeepAliveOsc.start();
    exportKeepAliveOsc.stop(stopAt + 0.05);
  }
}

// Takes the layer: its only caller is getImageMotionTransform, which runs once
// per photo layer inside the draw. It used to read the imgReactAudio/
// imgReactIntensity globals, which was correct only because drawPhotoLayer
// swapped them per layer. Those two left the swap in slice 6, so reading the
// globals here would have given every secondary layer the PRIMARY's audio-react
// settings — a silent behaviour change that only shows up on a scene with more
// than one photo layer and audio playing.
function getAudioReactStrength(layer) {
  if (!layer?.motionReact) return 0;
  return layer.motionIntensity / 50;
}

function getBassLevel() {
  if (!analyser) return 0;
  let sum = 0;
  const n = 10;
  for (let i = 0; i < n; i++) sum += freqData[i];
  return sum / (n * 255);
}

function getImageMotionTransform() {
  // Reads the layer being drawn rather than the global it mirrors.
  // syncPrimaryPhotoLayerFromGlobals guarantees the two agree at draw time —
  // verified with the ?debug=1 drift diagnostic across every ratio switch in a
  // single page load, which is the check that does NOT depend on the scene
  // staying still (see ROADMAP slice 4c).
  const pl = drawingPhotoLayerOf(_photoDrawId);
  const fx = window.TrackVisEffects;
  const react = getAudioReactStrength(pl);
  const bass = react > 0 ? getBassLevel() * react : 0;
  const layout = getImageLayout();
  if (!fx) return { scale: 1, panX: 0, panY: 0, rotate: 0, skewX: 0, bass };
  const isHovering = _motionHoverPreview?.layerId === 'photo';
  const editorAnimT = isHovering ? _hoverAnimT : (isPlaying || getExportElapsedSec() !== null) ? getClipAnimT() : 0;
  const effectiveMotion = isHovering ? _motionHoverPreview.motion : pl.motion;
  return fx.computePhotoMotion(effectiveMotion, {
    animT: editorAnimT,
    loopTimeSec: (isPlaying || getExportElapsedSec() !== null) ? getLoopTimeSec() : 0,
    driftSpeed: pl.driftSpeed,
    react,
    bass,
    canvasW: canvas.width,
    canvasH: canvas.height,
    maxPanX: layout?.maxPanX ?? 0,
    maxPanY: layout?.maxPanY ?? 0,
    photoW: layout?.dw ?? canvas.width,
    photoH: layout?.dh ?? canvas.height,
  });
}

let _videoFrameCanvas = null;
const GRADE_VIDEO_MIN_DIM = 480;  // floor — tiny-draw cases stay cheap
const GRADE_VIDEO_MAX_DIM = 1280; // ceiling — per-frame grade runs every frame; cap to stay smooth
const PIXEL_EFFECTS = new Set(['posterize', 'pixel', 'duotone', 'halftone', 'xerox', 'chromatic']);

// Per-frame video grading/pixel-FX capture the frame into a small canvas first. A fixed 480px
// buffer looked sharp in Inset (drawn ~780px) but soft in Full (upscaled to fill ~1080–1920px).
// Capture near the actual on-screen draw size instead, capped so per-frame grading stays smooth.
function videoGradeCaptureDim() {
  const native = bgVideo ? Math.max(bgVideo.videoWidth || 0, bgVideo.videoHeight || 0) : 0;
  if (!native) return GRADE_VIDEO_MIN_DIM;
  const layout = getImageLayout();
  const drawLong = layout ? Math.max(layout.dw, layout.dh) : Math.max(canvas.width, canvas.height);
  const target = Math.max(GRADE_VIDEO_MIN_DIM, Math.min(GRADE_VIDEO_MAX_DIM, drawLong));
  return Math.round(Math.min(native, target));
}

// The current video draw source: a decoded-frame canvas during Phase 2 export,
// otherwise the <video> element. Abstracts the width/ready differences between
// an HTMLVideoElement and a plain canvas.
function videoDrawSource() {
  return bgVideoFrameSource || bgVideo;
}
function videoSrcDims(src) {
  if (!src) return null;
  const w = src.videoWidth || src.width || 0;
  const h = src.videoHeight || src.height || 0;
  return w && h ? { w, h } : null;
}
function videoSrcReady(src) {
  if (!src) return false;
  if (src instanceof HTMLVideoElement) return src.readyState >= 2 && !!src.videoWidth;
  return (src.width || 0) > 0; // decoded-frame canvas is ready once it has size
}

function getVideoFrameCanvas(maxDim) {
  const src = videoDrawSource();
  const dims = videoSrcDims(src);
  if (!videoSrcReady(src) || !dims) return null;
  const vw = dims.w, vh = dims.h;
  const scale = maxDim ? Math.min(1, maxDim / Math.max(vw, vh)) : 1;
  const cw = Math.max(1, Math.round(vw * scale));
  const ch = Math.max(1, Math.round(vh * scale));
  if (!_videoFrameCanvas) _videoFrameCanvas = document.createElement('canvas');
  if (_videoFrameCanvas.width !== cw) _videoFrameCanvas.width = cw;
  if (_videoFrameCanvas.height !== ch) _videoFrameCanvas.height = ch;
  try {
    _videoFrameCanvas.getContext('2d').drawImage(src, 0, 0, cw, ch);
    return _videoFrameCanvas;
  } catch (e) {
    return null; // tainted canvas (local blob — shouldn't happen but guard anyway)
  }
}

let videoGradeCache = { key: '', canvas: null };
let _videoGradeCopyCanvas = null;
let _overlayVideoGradeCopyCanvas = null;

function getGradedVideo(contrast, saturation, warmth, brightness) {
  const pl = drawingPhotoLayerOf(_photoDrawId);
  const c = contrast ?? pl.contrast;
  const s = saturation ?? pl.saturation;
  const w = warmth ?? pl.warmth;
  const br = brightness ?? pl.brightness;
  const src = videoDrawSource();
  if (!videoSrcReady(src)) return null;
  if (isGradeNeutral(c, s, w, br)) return src;

  // The render loop ticks continuously (live-editable canvas, not just a video
  // player) and can run faster than the video's own frame rate — and keeps
  // ticking even while paused. Without this cache, the identical unchanging
  // video frame gets re-uploaded to the GPU and re-shaded on every single
  // animation frame, forever, even when nothing has actually changed. Keyed on
  // currentTime so a real new frame (or a grade slider change) still re-grades.
  // src.currentTime is undefined for the decoded-frame canvas used during
  // export (videoDrawSource() can return bgVideoFrameSource) — that path
  // deliberately advances to a unique frame per call, so skip caching there.
  const currentTime = src.currentTime;
  const key = currentTime != null ? `${c}_${s}_${w}_${br}_${currentTime}` : null;
  if (key && videoGradeCache.key === key && videoGradeCache.canvas) return videoGradeCache.canvas;

  // GPU path: gradeImageToCanvas's getImageData/putImageData round-trip profiled
  // at ~87% of total frame time on a real graded video background (Chrome
  // Performance panel). A WebGL fragment shader does the identical math without
  // the CPU readback. Passes the native-resolution video source directly
  // (texImage2D accepts <video> elements) rather than the capped-resolution
  // getVideoFrameCanvas() capture, since GPU cost doesn't scale the same way.
  if (window.TrackVisGL?.isSupported?.()) {
    const shaded = window.TrackVisGL.apply(src, 'videoGrade', {
      brightness: br / 100, contrast: c / 100, saturate: s / 100, warmth: w,
    });
    if (shaded) {
      // apply() returns a reference to a shared, mutable, grow-only WebGL
      // canvas reused by every TrackVisGL.apply() call (including other
      // layers' FX effects) — it's very often LARGER than this call's actual
      // content (resizing it to fit exactly was profiled as the dominant cost
      // when different-sized layers run in the same frame, ~15ms/frame; see
      // gl-fx.js). getLastRect() gives the real valid region (position AND
      // size — content is not at (0,0) within the shared canvas). Always copy
      // into a correctly-sized private canvas — needed for caching (a live
      // reference would go stale the instant anything else calls apply()) and
      // also for the non-cached export path, since drawPhoto() draws this
      // result assuming its own canvas dimensions are the true content size.
      const { x: gx, y: gy, width: gw, height: gh } = window.TrackVisGL.getLastRect();
      if (!_videoGradeCopyCanvas) _videoGradeCopyCanvas = document.createElement('canvas');
      if (_videoGradeCopyCanvas.width !== gw) _videoGradeCopyCanvas.width = gw;
      if (_videoGradeCopyCanvas.height !== gh) _videoGradeCopyCanvas.height = gh;
      _videoGradeCopyCanvas.getContext('2d').drawImage(shaded, gx, gy, gw, gh, 0, 0, gw, gh);
      if (key) videoGradeCache = { key, canvas: _videoGradeCopyCanvas };
      return _videoGradeCopyCanvas;
    }
  }
  const frame = getVideoFrameCanvas(videoGradeCaptureDim());
  if (!frame) return src;
  const graded = gradeImageToCanvas(frame, c, s, w, br);
  if (key) videoGradeCache = { key, canvas: graded };
  return graded;
}

function getPhotoDrawSource() {
  // Reads the layer being drawn rather than the global it mirrors.
  // syncPrimaryPhotoLayerFromGlobals guarantees the two agree at draw time —
  // verified with the ?debug=1 drift diagnostic across every ratio switch in a
  // single page load, which is the check that does NOT depend on the scene
  // staying still (see ROADMAP slice 4c).
  const pl = drawingPhotoLayerOf(_photoDrawId);
  const vsrc = videoDrawSource();
  if (vsrc) {
    if (!videoSrcReady(vsrc)) return null;
    if (!PIXEL_EFFECTS.has(pl.texture) || !window.TrackVisEffects) return getGradedVideo() || vsrc;
    // Pixel effects need pixel access — capture frame, apply grade, then effect
    const frame = getVideoFrameCanvas(videoGradeCaptureDim());
    if (!frame) return vsrc;
    const graded = isGradeNeutral(pl.contrast, pl.saturation, pl.warmth, pl.brightness)
      ? frame
      : gradeImageToCanvas(frame, pl.contrast, pl.saturation, pl.warmth, pl.brightness);
    return window.TrackVisEffects.processPhotoSource(graded, {
      imgTexture: pl.texture, imgPixelBlock: pl.pixelBlock, waveColor, bgColor,
    });
  }
  const graded = getGradedPhoto() || bgImage;
  if (!graded || !window.TrackVisEffects) return graded;
  return window.TrackVisEffects.processPhotoSource(graded, {
    imgTexture: pl.texture,
    imgPixelBlock: pl.pixelBlock,
    waveColor,
    bgColor,
  });
}


// Color grading is done with per-pixel math on a cached offscreen canvas
// instead of ctx.filter, because iOS Safari does not support canvas 2D
// filters reliably (that's why exposure worked but contrast/saturate/warmth
// silently did nothing on iPhone).
const GRADE_MAX_DIM = 2048;
let photoGradeCache = { key: '', canvas: null };

function isGradeNeutral(contrast, saturation, warmth, brightness = 100) {
  return contrast === 100 && saturation === 100 && warmth === 0 && brightness === 100;
}

function gradeImageToCanvas(srcImage, contrast, saturation, warmth, brightness = 100) {
  const sw = srcImage.naturalWidth || srcImage.width;
  const sh = srcImage.naturalHeight || srcImage.height;
  const scale = Math.min(1, GRADE_MAX_DIM / Math.max(sw, sh));
  const cw = Math.max(1, Math.round(sw * scale));
  const ch = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = cw;
  c.height = ch;
  const g = c.getContext('2d');
  g.drawImage(srcImage, 0, 0, cw, ch);
  let img;
  try {
    img = g.getImageData(0, 0, cw, ch);
  } catch (_) {
    return c; // tainted canvas (shouldn't happen for same-origin uploads)
  }
  const d = img.data;
  const cAmt = contrast / 100;
  const sAmt = saturation / 100;
  const bAmt = brightness / 100;
  const warm = warmth * 0.7;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i] * bAmt, gg = d[i + 1] * bAmt, b = d[i + 2] * bAmt;
    r = (r - 128) * cAmt + 128;
    gg = (gg - 128) * cAmt + 128;
    b = (b - 128) * cAmt + 128;
    const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
    r = lum + (r - lum) * sAmt;
    gg = lum + (gg - lum) * sAmt;
    b = lum + (b - lum) * sAmt;
    r += warm;
    b -= warm;
    d[i] = r < 0 ? 0 : r > 255 ? 255 : r;
    d[i + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg;
    d[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// Cheap blur that works on iOS (downscale then upscale with smoothing),
// since ctx.filter blur() is also unsupported there.
function cheapBlurCanvas(src, radius) {
  if (radius < 1) return src;
  if (radius < 10) {
    // Use native filter for gentle blur — much smoother than downscale/upscale at low values
    const out = document.createElement('canvas');
    out.width = src.width; out.height = src.height;
    const og = out.getContext('2d');
    og.filter = `blur(${(radius * 0.6).toFixed(1)}px)`;
    og.drawImage(src, 0, 0);
    og.filter = 'none';
    return out;
  }
  const maxDim = Math.max(src.width, src.height);
  const targetMax = Math.max(720, Math.min(maxDim, 1600));
  const baseScale = Math.min(1, targetMax / maxDim);
  const bw = Math.max(1, Math.round(src.width * baseScale));
  const bh = Math.max(1, Math.round(src.height * baseScale));
  const passes = Math.max(1, Math.min(4, Math.round(radius / 12)));
  let current = document.createElement('canvas');
  current.width = bw;
  current.height = bh;
  let cg = current.getContext('2d');
  cg.imageSmoothingEnabled = true;
  cg.imageSmoothingQuality = 'high';
  cg.drawImage(src, 0, 0, bw, bh);

  for (let i = 0; i < passes; i++) {
    const f = Math.max(1.18, Math.min(2.2, 1 + radius / (28 + i * 14)));
    const dw = Math.max(1, Math.round(current.width / f));
    const dh = Math.max(1, Math.round(current.height / f));
    const tmp = document.createElement('canvas');
    tmp.width = dw;
    tmp.height = dh;
    const tg = tmp.getContext('2d');
    tg.imageSmoothingEnabled = true;
    tg.imageSmoothingQuality = 'high';
    tg.drawImage(current, 0, 0, dw, dh);

    const out = document.createElement('canvas');
    out.width = bw;
    out.height = bh;
    const og = out.getContext('2d');
    og.imageSmoothingEnabled = true;
    og.imageSmoothingQuality = 'high';
    og.drawImage(tmp, 0, 0, bw, bh);
    current = out;
  }

  return current;
}

function getGradedPhoto() {
  if (!bgImage) return null;
  // Grading snapshots a single frame — skip for animated GIFs so they keep animating
  if (_isGifSrc(bgImage)) return bgImage;
  const pl = drawingPhotoLayerOf(_photoDrawId);
  if (isGradeNeutral(pl.contrast, pl.saturation, pl.warmth, pl.brightness)) return bgImage;
  const key = `${pl.contrast}_${pl.saturation}_${pl.warmth}_${pl.brightness}`;
  if (photoGradeCache.key === key && photoGradeCache.canvas) return photoGradeCache.canvas;
  photoGradeCache = { key, canvas: gradeImageToCanvas(bgImage, pl.contrast, pl.saturation, pl.warmth, pl.brightness) };
  return photoGradeCache.canvas;
}

function invalidateGradeCache() {
  photoGradeCache = { key: '', canvas: null };
  window.TrackVisEffects?.invalidatePhotoFxCache?.();
}

function buildVideoGradeFilter(brightness, contrast, saturation, warmth) {
  const parts = [];
  if (brightness !== 100) parts.push(`brightness(${brightness / 100})`);
  if (contrast !== 100) parts.push(`contrast(${contrast / 100})`);
  if (saturation !== 100) parts.push(`saturate(${saturation / 100})`);
  if (warmth > 0) parts.push(`sepia(${Math.min(1, warmth / 100)})`);
  else if (warmth < 0) parts.push(`hue-rotate(${warmth * 0.5}deg)`);
  return parts.join(' ');
}

function applyExposureOverlay(targetCtx, x, y, w, h, exposure) {
  if (exposure === 0) return;
  targetCtx.fillStyle = exposure < 0
    ? `rgba(0,0,0,${Math.min(0.65, (-exposure / 60) * 0.65)})`
    : `rgba(255,255,255,${Math.min(0.65, (exposure / 60) * 0.65)})`;
  targetCtx.fillRect(x, y, w, h);
}

function invalidateTornEdgeCache() {
  tornEdgeCache = null;
}

// seededRand + buildTornEdgePoints (the torn-paper clip shape) and its two
// tuning constants live in torn-edge-math.js so the seed determinism can be
// unit-tested without a canvas — a new random shape every frame reads as flat
// noise instead of fluttering paper, so that stability is load-bearing.
//
// Reported live: "the torn edges effect is an animated scribbly torn edge
// while the clip plays" — the shape is otherwise fully static (it seeds purely
// off width/height), so the frameSeed below is what actually makes it flutter.
// Only while actually animating (isPlaying/isGenerating/scrubbingIntro) — an
// idle editor view re-jittering on its own would just look broken, the same
// reasoning every other loop effect (shake, blink, wave...) already follows.
// Reseeds a few times a second rather than every frame: new noise every 16ms
// reads as static, not a torn edge wobbling.
function getTornEdgePoints(x, y, w, h, fps = TORN_EDGE_FLUTTER_FPS_DEFAULT) {
  const animating = isPlaying || isGenerating || scrubbingIntro;
  const frameSeed = animating ? Math.floor(getLoopTimeSec() * fps) : 0;
  const key = `${Math.round(x)}|${Math.round(y)}|${Math.round(w)}|${Math.round(h)}|${frameSeed}`;
  if (!tornEdgeCache || tornEdgeCache.key !== key) {
    tornEdgeCache = { key, pts: buildTornEdgePoints(x, y, w, h, frameSeed) };
  }
  return tornEdgeCache.pts;
}

function clipTornPath(targetCtx, x, y, w, h, fps) {
  const pts = getTornEdgePoints(x, y, w, h, fps);
  targetCtx.beginPath();
  targetCtx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) targetCtx.lineTo(pts[i][0], pts[i][1]);
  targetCtx.closePath();
  targetCtx.clip();
}

function strokeTornEdge(targetCtx, x, y, w, h) {
  const pts = getTornEdgePoints(x, y, w, h);
  const lw = Math.max(2, 2.4 * scaleRef());
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) targetCtx.lineTo(pts[i][0], pts[i][1]);
  targetCtx.closePath();
  targetCtx.strokeStyle = 'rgba(0,0,0,0.5)';
  targetCtx.lineWidth = lw * 1.5;
  targetCtx.stroke();
  targetCtx.strokeStyle = 'rgba(255,245,230,0.22)';
  targetCtx.lineWidth = lw * 0.5;
  targetCtx.stroke();
  targetCtx.restore();
}

function drawPhotoTextures(targetCtx, x, y, w, h, inset) {
  const fx = window.TrackVisEffects;
  if (!fx) return;
  fx.drawPhotoTextures(targetCtx, x, y, w, h, inset, {
    imgTexture: drawingPhotoLayerOf(_photoDrawId).texture,
    animT: getClipAnimT(),
  }, {
    scaleRef,
    clipTornPath,
    strokeTornEdge,
  });
}

// The clip is the FRAME, not the draw rect. Those were the same rectangle under
// the old model (an inset box was a fit, so the box and the media coincided) and
// separate now: media covers its frame and the overflow is cropped away.
// The FRAME after motion, in {dx,dy,dw,dh}. Both the clip and the inset-bg
// cutout need this: the mask has to travel with the media, or a pulsing inset
// photo slides around inside a stationary hole.
function movedPhotoFrame(layout, motion) {
  const f = layout?.frame;
  if (!f) return null;
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  return applyMotionToRect({ dx: f.x, dy: f.y, dw: f.w, dh: f.h }, motion, cx, cy);
}

function getPhotoClipRect(layout, rect) {
  if (layout.inset) {
    const f = layout.frame;
    return f ? { x: f.x, y: f.y, w: f.w, h: f.h } : { x: rect.dx, y: rect.dy, w: rect.dw, h: rect.dh };
  }
  return { x: 0, y: 0, w: canvas.width, h: canvas.height };
}

function getBgMediaElement() {
  return bgVideo || bgImage;
}

function getBgMediaSize() {
  if (bgVideo) {
    if (!bgVideo.videoWidth || !bgVideo.videoHeight) return null; // not ready yet
    return { width: bgVideo.videoWidth, height: bgVideo.videoHeight };
  }
  if (bgImage) return { width: bgImage.width, height: bgImage.height };
  return null;
}

// Per-layer counterpart to getBgMediaSize() — reads each photo layer's own stored
// element directly rather than the swapped primary-layer globals (bgImage/bgVideo),
// which only ever reflect whichever secondary layer drawPhotoLayer() last swapped in.
export function getPhotoLayerMediaSize(id) {
  if (id === 'photo') return getBgMediaSize();
  const pl = photoLayers[id];
  if (!pl) return null;
  if (pl._videoEl) {
    if (!pl._videoEl.videoWidth || !pl._videoEl.videoHeight) return null;
    return { width: pl._videoEl.videoWidth, height: pl._videoEl.videoHeight };
  }
  if (pl._imgEl) return { width: pl._imgEl.width, height: pl._imgEl.height };
  return null;
}

let _photoDrawId = 'photo'; // the photo layer currently being drawn (for intro stagger)

// Shared with the photo draw — that fill (the blurred/graded
// backdrop behind an inset photo) is a SEPARATE draw call from drawPhoto(),
// made before drawPhoto() even computes its own local `progress`. It used to
// ignore intro fade progress entirely and snap straight to full opacity,
// so during a fade-up/fade the inset backdrop was fully visible while the
// sharp foreground photo on top of it was still nearly invisible (a real
// reported bug — looked like "the FX shows before the photo does").
function getPhotoIntroProgress() {
  if (!imgIntroAnimate || introAnimStart === null) return 1;
  return getLayerIntroProgress(Math.max(0, getIntroStaggerIndex(_photoDrawId)), _photoDrawId);
}

// The mask a layer draws with right now — the hovered one while the Shape grid
// is being browsed, otherwise the one it actually has.
function getPhotoMaskPath(id) {
  const hover = maskHoverPreview();
  if (hover?.layerId === id) return getMaskPath2D(hover.slug);
  return getMaskPath2D(photoLayers[id]?.maskShape);
}

function drawPhoto() {
  if (!bgImage && !bgVideo) return;
  if (bgVideo && bgVideo.readyState < 2) return; // HAVE_CURRENT_DATA not yet available
  // The layer being drawn. For a secondary this is its own object; for the
  // primary it is photoLayers.photo, which syncPrimaryPhotoLayerFromGlobals has
  // just brought fully up to date. Either way `pl` describes exactly what the
  // globals below currently hold, so reading from it is equivalent today and is
  // what lets those globals eventually go away.
  const pl = drawingPhotoLayerOf(_photoDrawId);
  const layout = getImageLayout();
  const baseRect = getImageRect(layout);
  const motion = getImageMotionTransform();
  // Cover/full scales about the artboard centre; inset about its own box. See
  // applyMotionToRect.
  const movedFrame = movedPhotoFrame(layout, motion);
  const rect = layout.inset && movedFrame
    // Inset pulses about its own mask's centre, so media and mask stay locked.
    ? applyMotionToRect(baseRect, motion, layout.frame.x + layout.frame.w / 2, layout.frame.y + layout.frame.h / 2)
    : applyMotionToRect(baseRect, motion, canvas.width / 2, canvas.height / 2);
  const clip = (layout.inset && movedFrame)
    ? { x: movedFrame.dx, y: movedFrame.dy, w: movedFrame.dw, h: movedFrame.dh }
    : getPhotoClipRect(layout, rect);
  const progress = getPhotoIntroProgress();
  const transform = introAnimTransform(progress, pl.introAnimStyle);
  const exposure = pl.exposure;
  const useTornClip = pl.texture === 'grunge' && layout.inset;
  const clipCx = clip.x + clip.w / 2;
  const clipCy = clip.y + clip.h / 2;
  const offsetX = (rect.dx + rect.dw / 2) - clipCx;
  const offsetY = (rect.dy + rect.dh / 2) - clipCy;
  const photo = getPhotoDrawSource();
  if (!photo) return;

  // In inset mode with a directional intro (slide/fade-up/down), translate the whole context
  // before clipping so the photo frame slides as a unit rather than the image panning inside
  // a fixed clip box. Zoom stays within the clip — it intentionally fills the frame.
  const insetFrameSlide = layout.inset && (transform.dx !== 0 || transform.dy !== 0);

  ctx.save();
  // Set BEFORE the inner save/restore pair below (not inside it) so it still
  // applies to applyExposureOverlay/drawPhotoTextures, which run AFTER that
  // inner restore() — previously the multiply lived inside the inner scope,
  // so the intro fade only ever applied to the photo image itself; any FX
  // drawn on top (e.g. Torn Edges' clip stroke) rendered at full opacity
  // regardless of fade progress, a real reported bug (the torn-edge frame
  // fully visible before the photo it's supposed to frame has faded in).
  ctx.globalAlpha *= progress; // multiply so outer opacity (e.g. layer opacity) is preserved
  if (insetFrameSlide) ctx.translate(transform.dx, transform.dy);
  // Inset mode's clip rect IS the (post-motion) content rect (see
  // getPhotoClipRect: `{x:rect.dx, y:rect.dy, w:rect.dw, h:rect.dh}`) — same
  // box, same center. Rotating the content but leaving this clip mask
  // axis-aligned span the image behind a static window: at any angle off
  // zero, the rotated corners get cut off by the still-square frame while
  // empty gaps open at the frame's own corners — a real reported bug ("image
  // isn't rotating properly" / "weird masking"). Fix: apply the rotation
  // BEFORE the clip for inset mode, so the frame and its content rotate
  // together as one rigid unit. Cover/full mode's clip is always the whole
  // canvas and was never affected (overscanned content stays fully covered).
  if (layout.inset) {
    ctx.translate(clipCx + (insetFrameSlide ? 0 : transform.dx), clipCy + (insetFrameSlide ? 0 : transform.dy));
    ctx.rotate(degToRad(pl.rotation) + (motion.rotate || 0));
  }
  const clipLocalX = layout.inset ? -clip.w / 2 : clip.x;
  const clipLocalY = layout.inset ? -clip.h / 2 : clip.y;
  // Mask, torn edge, or plain rect. The mask goes first: it is an explicit
  // choice, where the torn edge is a side effect of the grunge texture.
  const maskPath = getPhotoMaskPath(_photoDrawId);
  if (maskPath) {
    const m = maskTransform({ x: clipLocalX, y: clipLocalY, w: clip.w, h: clip.h }, pl.maskFit);
    const shaped = new Path2D();
    shaped.addPath(maskPath, m);
    ctx.clip(shaped);
  } else if (useTornClip) clipTornPath(ctx, clipLocalX, clipLocalY, clip.w, clip.h, pl.tornEdgeSpeed ?? TORN_EDGE_FLUTTER_FPS_DEFAULT);
  else {
    ctx.beginPath();
    ctx.rect(clipLocalX, clipLocalY, clip.w, clip.h);
    ctx.clip();
  }
  ctx.save();
  if (!layout.inset) {
    ctx.translate(clipCx + (insetFrameSlide ? 0 : transform.dx), clipCy + (insetFrameSlide ? 0 : transform.dy));
    ctx.rotate(degToRad(pl.rotation) + (motion.rotate || 0));
  }
  if (motion.skewX) ctx.transform(1, 0, motion.skewX, 1, 0, 0);
  ctx.scale(transform.scale, transform.scale);
  // NOTE: grading for bgVideo is NOT applied here via ctx.filter. `photo` (from
  // getPhotoDrawSource() above) already comes pre-graded for video sources via
  // getGradedVideo() -> gradeImageToCanvas(), which every branch of
  // getPhotoDrawSource() routes through. Applying ctx.filter here as well would
  // double-apply brightness/contrast/saturation/warmth on top of an
  // already-graded frame (wrong look) — and cost ~26ms/frame extra on a full
  // 1080p+ canvas draw (ctx.filter forces a GPU->CPU->GPU roundtrip for a
  // playing <video> source), which was the actual cause of severe preview lag
  // on any project with a graded video background.
  ctx.drawImage(photo, offsetX - rect.dw / 2, offsetY - rect.dh / 2, rect.dw, rect.dh);
  ctx.restore();
  applyExposureOverlay(ctx, clipLocalX, clipLocalY, clip.w, clip.h, exposure);
  // FX drawn inside the translated save so they move with the intro animation
  drawPhotoTextures(ctx, clipLocalX, clipLocalY, clip.w, clip.h, layout.inset);
  if (pl.texture === 'chromatic' && window.TrackVisEffects) {
    window.TrackVisEffects.drawChromaticOverlay(
      ctx, photo,
      (layout.inset ? 0 : clipCx) + offsetX - rect.dw / 2,
      (layout.inset ? 0 : clipCy) + offsetY - rect.dh / 2,
      rect.dw, rect.dh, clip, 3
    );
  }
  ctx.restore();
}

function drawPhotoLayer(id) {
  _photoDrawId = id;
  if (id === 'photo') {
    if (photoLayers.photo?.visible === false) return;
    const _pl = photoLayers.photo;
    bgVideoFrameSource = _pl?._decodeCanvas instanceof HTMLCanvasElement ? _pl._decodeCanvas : null;
    const _opacity = _pl?.opacity ?? 1.0;
    const _blend = _pl?.blendMode ?? 'normal';
    const _blendActive = _blend !== 'normal' && !_fxSuppressBlend;
    // Fill background: always source-over; pass layerOpacity so it fades with the layer
    // Photo: apply blend mode and opacity here only
    const _photoComposite = _opacity < 0.999 || _blendActive;
    if (_photoComposite) { ctx.save(); ctx.globalAlpha = _opacity; if (_blendActive) ctx.globalCompositeOperation = _blend; }
    drawPhoto();
    if (_photoComposite) ctx.restore();
    bgVideoFrameSource = null;
    return;
  }
  // Secondary layer: temporarily swap globals to this layer's state, render, restore
  const layer = photoLayers[id];
  if (!layer || !layer.visible) return;
  const _opacity = layer.opacity ?? 1.0;
  const _blend = layer.blendMode ?? 'normal';
  const _blendActive = _blend !== 'normal' && !_fxSuppressBlend;
  // No _composite save here — split below between fill and photo
  // The swap is down to media handles, render caches, and imgIntroAnimate.
  //
  // It used to carry 36 globals because the draw path read its every input from
  // them. Those readers now take the layer (slices 4a-4c, 6a), so swapping the
  // SETTINGS fields is not just redundant — it was the hazard itself:
  // saveSettings() reads these same globals, so any window in which they held a
  // secondary layer's values was a window where those values could be persisted
  // as the primary's. That window is now closed for 28 of the 32 fields.
  //
  // What remains, and why:
  //   bgImage / bgVideo / bgVideoUrl / bgVideoFrameSource — the media handles
  //     themselves. getGradedPhoto and friends still read bgImage directly.
  //   photoGradeCache / tornEdgeCache / _videoFrameCanvas —
  //     per-layer render caches, swapped so one layer cannot serve another's
  //     cached canvas, and written back to the layer after the draw.
  //   imgIntroAnimate — the last settings field with a reader still on the
  //     global (getPhotoIntroProgress; see its comment).
  const saved = {
    bgImage, bgVideo, bgVideoUrl, bgVideoFrameSource,
    imgIntroAnimate,
    photoGradeCache, tornEdgeCache, _videoFrameCanvas,
  };
  bgImage = layer._imgEl instanceof HTMLImageElement ? layer._imgEl : null;
  bgVideo = layer._videoEl instanceof HTMLVideoElement ? layer._videoEl : null;
  bgVideoFrameSource = layer._decodeCanvas instanceof HTMLCanvasElement ? layer._decodeCanvas : null;
  bgVideoUrl = layer.bgVideoUrl;
  imgIntroAnimate = layer.introAnimate;
  photoGradeCache = layer._gradeCache;
  tornEdgeCache = layer._tornEdgeCache; _videoFrameCanvas = layer._videoFrameCanvas;
  // try/finally, because the globals above are now pointing at a DIFFERENT
  // layer than the one they nominally belong to. Without it, anything thrown by
  // drawPhoto() — a decode failure, a WebGL context loss — left them swapped for
  // the rest of the session: the primary layer would then render this secondary
  // layer's exposure/fit/focus, and saveSettings() reads those same globals, so
  // the wrong values got persisted as the primary layer's own. A render-path
  // exception silently corrupting saved data is the expensive version of this
  // bug, and it needed four lines to rule out.
  try {
    // Fill background: source-over, but scale by layer opacity
    // Photo: blend mode applies here only
    const _photoComposite = _opacity < 0.999 || _blendActive;
    if (_photoComposite) { ctx.save(); ctx.globalAlpha = _opacity; if (_blendActive) ctx.globalCompositeOperation = _blend; }
    drawPhoto();
    if (_photoComposite) ctx.restore();

    // Save cache updates back to layer
    layer._gradeCache = photoGradeCache;
    layer._tornEdgeCache = tornEdgeCache;
    layer._videoFrameCanvas = _videoFrameCanvas;
  } finally {
  // Restore primary-layer globals
  ({ bgImage, bgVideo, bgVideoUrl, bgVideoFrameSource,
     imgIntroAnimate,
     photoGradeCache, tornEdgeCache, _videoFrameCanvas } = saved);
  }
}

function introStaggerMs() {
  return introStaggerMsFor(introDurationMs);
}

function snapAxis(value) {
  return Math.abs(value - 0.5) < SNAP_THRESHOLD ? 0.5 : value;
}

function getTextLayerCenterNorm(id) {
  const r = getLayerTextRect(id);
  if (!r) return null;
  return {
    x: (r.left + r.right) / 2 / canvas.width,
    y: (r.top + r.bottom) / 2 / canvas.height,
  };
}

function snapTextLayerToCenter(id) {
  const r = getLayerTextRect(id);
  if (!r) return;
  const layer = textLayers[id];
  const centerX = (r.left + r.right) / 2;
  const centerY = (r.top + r.bottom) / 2;
  let dx = 0;
  let dy = 0;
  if (Math.abs(centerX - canvas.width / 2) < SNAP_THRESHOLD * canvas.width) {
    dx = canvas.width / 2 - centerX;
  }
  if (Math.abs(centerY - canvas.height / 2) < SNAP_THRESHOLD * canvas.height) {
    dy = canvas.height / 2 - centerY;
  }
  if (!dx && !dy) return;
  layer.x = Math.max(0.02, Math.min(0.98, (r.ax + dx) / canvas.width));
  layer.y = Math.max(0.02, Math.min(0.98, (r.ay + dy) / canvas.height));
}

function positionTextLayerFromDrag(id, cx, cy) {
  const layer = textLayers[id];
  layer.x = Math.max(0.02, Math.min(0.98, cx / canvas.width - dragTextOffX));
  layer.y = Math.max(0.02, Math.min(0.98, cy / canvas.height - dragTextOffY));
  snapTextLayerToCenter(id);
}

function applyTextSnap(id) {
  snapTextLayerToCenter(id);
}

function applyWaveSnap() {
  waveX = snapAxis(waveX);
  waveY = snapAxis(waveY);
}

// The inverse: photoLayers.photo -> the globals it mirrors.
//
// Used by the restore path, which now treats the SAVED LAYER as authoritative
// and derives the globals from it, rather than rebuilding the layer out of
// globals and discarding whatever was saved. Any reader still on a global
// (getPhotoIntroProgress) therefore sees the same values the layer holds.
// The primary photo's settings in the flat, legacy save shape — read from
// photoLayers.photo rather than the module globals that mirror it.
//
// saveSettingsNow and exportTrackVisSettings both emitted these by listing the
// globals inline, so a save could disagree with itself: flat fields from one
// copy, photoLayersData.photo from the other. Sourcing both from the layer
// removes that possibility, and is a precondition for deleting the globals.
function primaryPhotoFlatFields() {
  const P = photoLayers.photo || {};
  return {
    imgExposure: P.exposure, imgBrightness: P.brightness, imgContrast: P.contrast,
    imgSaturation: P.saturation, imgWarmth: P.warmth,
    imgMotion: P.motion, imgDriftSpeed: P.driftSpeed,
    imgTexture: P.texture, imgPixelBlock: P.pixelBlock,
    imgReactAudio: P.motionReact, imgReactIntensity: P.motionIntensity,
    rotation: P.rotation,
    imgIntroAnimate: P.introAnimate, imgAnimStyle: P.introAnimStyle,
  };
}

// photoLayers.photo -> the one module global that still mirrors it.
//
// This used to copy 28 fields. They are gone: the primary photo layer's
// settings now live only on the layer, read directly by the draw path, the UI,
// the save and the restore. imgIntroAnimate is the last one standing, because
// getPhotoIntroProgress still reads it — see the comment there for why that
// reader cannot move yet (enabling the intro fade exposes a separate
// on-demand-render problem, which is a behaviour decision rather than a
// refactor).
//
// Kept as a named function rather than inlined at its 17 call sites so the
// remaining coupling stays visible and disappears in one edit.
function syncPrimaryPhotoGlobalsFromLayer() {
  const P = photoLayers.photo;
  if (!P) return;
  imgIntroAnimate = P.introAnimate;
}


function reorderLayerCardsDOM() {
  const container = document.getElementById('layerList');
  if (!container) return;
  const activeId = document.activeElement?.id;
  introOrder.forEach(id => {
    const card = container.querySelector(`.layer-card[data-layer="${id}"]`);
    if (card) container.appendChild(card);
  });
  if (activeId) document.getElementById(activeId)?.focus();
  window.__tvDesktopNav?.reorderLayers?.();
}

function updateIntroOrderUI() {
  reorderLayerCardsDOM();
}

function normalizeLayerOrder(order) {
  return _normalizeLayerOrder(order, { layerIds, imageLayerIds, photoLayerIds });
}

function syncIntroOrderFromLayerOrder() {
  introOrder = layerOrder.filter(id => isTextLayer(id));
  for (const id of layerIds) {
    if (!introOrder.includes(id)) introOrder.push(id);
  }
}

function normalizeIntroOrder(order) {
  const normalized = Array.isArray(order)
    ? order.filter(id => isTextLayer(id))
    : [];
  for (const id of layerIds) {
    if (!normalized.includes(id)) normalized.push(id);
  }
  return normalized;
}

function layerOrderWithIntroOrder(order) {
  return normalizeLayerOrder([...LEGACY_LAYER_ORDER]);
}

function setLayerOrder(order) {
  const next = normalizeLayerOrder(order);
  if (next.join('|') === layerOrder.join('|')) return;
  layerOrder = next;
  syncIntroOrderFromLayerOrder();
  updateIntroOrderUI();
  saveSettings();
  kickRender();
  // kickRender() repaints the visible canvas in the new order, but the
  // Fabric overlay's click hit-testing is a SEPARATE stack (proxyById /
  // fabricCanvas.getObjects()) that only gets re-synced by
  // rebuild*Proxies()'s own enforceZOrder() call. Nothing here ever told it
  // the order changed, so a drag-reorder (or bring-to-front/send-to-back)
  // left the drawn z-order and the clickable z-order permanently disagreeing
  // until some unrelated add/remove happened to trigger a rebuild. Reported
  // live: a layer moved to the top of the panel rendered on top but every
  // click still landed on whatever used to be topmost.
  rebuildAllProxies?.();
}

function setIntroOrder(dragId, dropId) {
  const from = introOrder.indexOf(dragId);
  const to = introOrder.indexOf(dropId);
  if (from < 0 || to < 0 || from === to) return;
  introOrder.splice(from, 1);
  introOrder.splice(to, 0, dragId);
  const textQueue = [...introOrder];
  layerOrder = normalizeLayerOrder(layerOrder.map(id => (
    isTextLayer(id) ? textQueue.shift() : id
  )));
  updateIntroOrderUI();
  saveSettings();
  // Same stale-hit-testing gap as setLayerOrder — this reassigns layerOrder
  // directly rather than going through it, so it needs the same Fabric resync.
  rebuildAllProxies?.();
}

let _navSortable = null;

function initLayerDragDrop() {
  const navList = document.getElementById('editorNavLayers');
  if (navList && window.Sortable) {
    _navSortable?.destroy();
    _navSortable = Sortable.create(navList, {
      handle: '.layer-drag-handle',
      animation: 150,
      ghostClass: 'sortable-ghost',
      chosenClass: 'sortable-chosen',
      onEnd({ oldIndex, newIndex }) {
        if (oldIndex === newIndex) return;
        const order = [...navList.querySelectorAll('[data-layer]')]
          .map(el => el.dataset.layer)
          .filter(id => getVisualLayerIds().includes(id));
        setLayerOrder(order);
      },
    });
  }
}

function updateIntroDurationLabel() {
  const sec = introDurationMs / 1000;
  document.getElementById('introDurationLabel').textContent =
    sec % 1 === 0 ? `${sec}s` : `${sec.toFixed(1)}s`;
}

function getVisibleTextLayerIds() {
  return layerIds.filter(id => textLayers[id] && textLayers[id].visible !== false && textLayers[id].text.trim());
}

function getLayerTextRect(id) {
  const layer = textLayers[id];
  const block = measureLayerTextBlock(layer);
  if (!block) return null;

  const { w, h } = block;
  const ax = layer.x * canvas.width;
  const ay = layer.y * canvas.height;
  const layerAlign = layer.align ?? textAlignMode;
  let left = ax;
  if (layerAlign === 'center') left = ax - w / 2;
  else if (layerAlign === 'right') left = ax - w;

  // The box hugs the ink, whose top sits topInsetFrac*h above the draw anchor
  // (ay) — see measureLayerTextBlock. ax/ay stay the DRAW anchor (the renderer
  // translates to them), top/bottom are the hugged box edges.
  const top = ay + (block.topInsetFrac || 0) * h;
  return { left, right: left + w, top, bottom: top + h, w, h, ax, ay, topInsetFrac: block.topInsetFrac || 0 };
}

// Changing a layer's alignment must re-anchor layer.x, not just flip the flag.
// layer.x means a DIFFERENT edge of the box depending on align (see
// getLayerTextRect above: left edge for 'left', the box's center for 'center',
// its right edge for 'right'), so writing align alone teleports the container
// by half its width per step — measured live on a 428.8px-wide box: left edge
// went 183.8 -> -30.5 -> -244.9 switching left -> center -> right, ending
// mostly off-canvas. Alignment is a statement about how text sits INSIDE the
// box; the box itself shouldn't move. Solving for the anchor that reproduces
// the box's existing left edge under the new convention keeps it exactly put.
// The width is align-independent (measureLayerTextBlock never reads align), so
// preserving the left edge preserves the whole rect.
function setLayerAlign(id, val) {
  const layer = textLayers[id];
  if (!layer) return;
  const rect = getLayerTextRect(id); // measured while `align` is still the OLD value
  layer.align = val;
  if (rect) {
    const ax = val === 'center' ? rect.left + rect.w / 2
             : val === 'right' ? rect.left + rect.w
             : rect.left;
    layer.x = ax / canvas.width;
  }
  saveSettings();
  kickRender();
  // The Fabric proxy derives its own center from align + layer.x
  // (textCenterFromLayer), so it goes stale on an align change like any other
  // out-of-band data edit — nothing else on this path rebuilds it.
  rebuildTextProxies();
}

function getTextLayerBounds(id) {
  const r = getLayerTextRect(id);
  if (!r) return null;
  const pad = 10;
  const rot = textLayers[id].rotation || 0;
  if (rot) {
    const rad = Math.abs(degToRad(rot));
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const w = r.w * cos + r.h * sin + pad * 2;
    const h = r.w * sin + r.h * cos + pad * 2;
    return {
      x: r.ax - w / 2,
      y: r.ay - h / 2,
      w,
      h,
      ax: r.ax,
      ay: r.ay,
    };
  }
  return {
    x: r.left - pad,
    y: r.top - 8,
    w: r.w + pad * 2,
    h: r.h + 16,
    ax: r.ax,
    ay: r.ay,
  };
}

function setTextAlignMode(mode) {
  textAlignMode = mode;
}

function alignLayersTogether(edge) {
  const ids = getVisibleTextLayerIds();
  if (!ids.length) return;

  const rects = ids.map(id => getLayerTextRect(id)).filter(Boolean);
  if (!rects.length) return;

  if (edge === 'left') {
    setTextAlignMode('left');
    ids.forEach(id => { textLayers[id].align = 'left'; });
    const target = Math.min(...rects.map(r => r.left));
    ids.forEach(id => { textLayers[id].x = target / canvas.width; });
  } else if (edge === 'right') {
    setTextAlignMode('right');
    ids.forEach(id => { textLayers[id].align = 'right'; });
    const target = Math.max(...rects.map(r => r.right));
    ids.forEach(id => { textLayers[id].x = target / canvas.width; });
  } else {
    setTextAlignMode('center');
    ids.forEach(id => { textLayers[id].align = 'center'; });
    const target = rects.reduce((sum, r) => sum + (r.left + r.right) / 2, 0) / rects.length;
    ids.forEach(id => { textLayers[id].x = target / canvas.width; });
  }
  saveSettings();
  // Bulk action touching multiple layers at once — saveSettings() only
  // resyncs the single Fabric-active proxy, so rebuild all proxies here to
  // pick up every layer this just moved, not just whichever one (if any)
  // was selected.
  onFrameGeometryChanged();
}

function positionLayersOnCanvas(edge) {
  const ids = getVisibleTextLayerIds();
  if (!ids.length) return;

  const m = CANVAS_TEXT_MARGIN;
  if (edge === 'left') {
    setTextAlignMode('left');
    ids.forEach(id => { textLayers[id].align = 'left'; });
    ids.forEach(id => { textLayers[id].x = m; });
  } else if (edge === 'right') {
    setTextAlignMode('right');
    ids.forEach(id => { textLayers[id].align = 'right'; });
    ids.forEach(id => { textLayers[id].x = 1 - m; });
  } else {
    setTextAlignMode('center');
    ids.forEach(id => { textLayers[id].align = 'center'; });
    ids.forEach(id => { textLayers[id].x = 0.5; });
  }
  saveSettings();
  onFrameGeometryChanged();
}

function stackLayersVertically() {
  const ids = introOrder.filter(id => textLayers[id].text.trim());
  if (!ids.length) return;

  alignLayersTogether('left');
  const gap = canvas.height * 0.014;
  let yPx = canvas.height * CANVAS_TEXT_MARGIN;

  for (const id of ids) {
    const r = getLayerTextRect(id);
    if (!r) continue;
    textLayers[id].y = yPx / canvas.height;
    yPx += r.h + gap;
  }
  saveSettings();
  onFrameGeometryChanged();
}

function hitTextLayer(cx, cy) {
  // The Fabric overlay's own Textbox proxies now own text-layer drag/scale/
  // rotate (see fabric-overlay.js); short-circuit the legacy native hit-test
  // so the same drag isn't processed twice.
  if (isFabricOverlayActive()) return null;
  const textHitOrder = layerOrder.filter(id => isTextLayer(id));
  for (const id of textHitOrder) {
    if (textLayers[id].visible === false) continue;
    const b = getTextLayerBounds(id);
    if (!b) continue;
    if (cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h) return id;
  }
  return null;
}

function hasAnyIntroAnim() {
  if (photoLayers.photo?.introAnimate && bgImage) return true;
  if (introAnimEnabled && getVisibleIntroOrder().length > 0) return true;
  if (waveVisible && waveAnimate) return true;
  // Secondary photo/video layers and generic image layers (stickers, logos
  // dropped as images, shapes) were never checked here — a scene whose only
  // animated thing was one of these never got introAnimStart set at all, so
  // getLayerIntroProgress fell back to "already appeared" (progress 1) and
  // the layer popped in instantly instead of running its intro. Reported
  // live right after shapes were given introAnimate:true by default.
  if (photoLayerIds.some((id) => id !== 'photo' && photoLayers[id]?.introAnimate && photoLayers[id]?.imgEl)) return true;
  if (imageLayerIds.some((id) => imageLayers[id]?.introAnimate && imageLayers[id]?.visible)) return true;
  return false;
}

function resetIntroAnim() {
  startIntroAnimAt(performance.now());
}

function startIntroAnimAt(startMs) {
  // A fresh epoch means no layer has a "loaded mid-session" offset yet.
  // `_introStartMs` is scoped to ONE epoch but nothing else ever cleared it, so
  // a value stamped during a template apply survived every later Play and every
  // export — harmless in the editor (wall clock is past it), but an export's
  // clock starts at 0 so the stamp sat in the future and the layer stayed
  // invisible until the clock climbed past it ("faded in at 7 seconds").
  for (const id of photoLayerIds) { const pl = photoLayers[id]; if (pl) pl._introStartMs = null; }
  if (!hasAnyIntroAnim()) {
    introAnimStart = null;
    return;
  }
  introAnimStart = startMs;
}

/** Preview the scene as it looks at `sec` into the intro/exit timeline,
 *  without touching real playback. No-ops while actually playing — the
 *  lane's scrubber is for peeking at a moment while everything is at rest,
 *  never for fighting a real play session. */
function setIntroScrubSec(sec) {
  if (isPlaying) return;
  scrubbingIntro = true;
  introAnimStart = 0;
  scrubFrozenClockMs = sec * 1000;
  kickRender();
}

/** Ends a scrub, returning to the normal at-rest (fully visible) state. */
function endIntroScrub() {
  if (isPlaying) return;
  scrubbingIntro = false;
  introAnimStart = null;
  scrubFrozenClockMs = null;
  kickRender();
}

function getLayerIntroProgress(staggerIndex, layerId) {
  if (introAnimStart === null) return 1;
  if (!isPlaying && !isGenerating && !scrubbingIntro) return 1;
  // A text layer carrying its own startSec/durationMs (every layer, once
  // migrateIntroTiming has run — see intro-timing-migration.js) times itself
  // off the intro epoch directly, ignoring the shared stagger formula below.
  // This is what makes dragging its node in the animation timing lane
  // actually change playback rather than just annotate data nobody reads.
  // A text layer carrying its own startSec/durationMs times itself off the
  // intro epoch directly; a secondary video that loaded after the intro
  // started gets its own absolute _introStartMs. The arithmetic for all three
  // cases (and the easing/clamping) lives in intro-timing-math.js.
  const tl = layerId ? textLayers[layerId] : null;
  const pl = layerId && layerId !== 'photo' && photoLayerIds.includes(layerId)
    ? photoLayers[layerId] : null;
  return layerIntroProgress({
    nowMs: getAnimClockMs(),
    introStartMs: introAnimStart,
    introDurationMs,
    staggerIndex,
    layerStartSec: tl?.startSec ?? null,
    layerDurationMs: tl?.durationMs ?? null,
    // `_introStartMs` is a performance.now() instant stamped when a video
    // loaded mid-session, so its intro animates from when it actually appeared
    // rather than snapping (applyLoadedVideo). That instant is meaningless once
    // an export swaps in a virtual clock that starts at 0 — timing the intro
    // off a ~7500ms wall-clock stamp left every template video invisible until
    // the export clock climbed past it (reported live: DJ template videos
    // "fade in at 7 seconds"). A deterministic full-scene render always times
    // every layer off the shared epoch.
    layerIntroStartMs: isGenerating ? null : (pl?._introStartMs ?? null),
  });
}

/** Exit fade factor 0..1 for a layer carrying an optional exitSec/exitDurationMs
 *  (set by the animation timing lane). Mirrors automation-lane-math.js's
 *  layerAlphaAt exit half exactly, kept separate rather than shared so this
 *  can multiply into an already-computed entrance progress instead of
 *  recomputing entrance too. */
function getLayerExitAlpha(nowSec, layer) {
  return layerExitAlpha(nowSec, layer.exitSec, layer.exitDurationMs ?? 0);
}

function getImageIntroProgress() {
  if (!photoLayers.photo?.introAnimate || introAnimStart === null) return 1;
  if (!isPlaying && !isGenerating) return 1;
  return easedIntroProgress(getAnimClockMs() - introAnimStart, introDurationMs);
}

function getWaveIntroProgress() {
  if (!waveAnimate) return 1;
  return getLayerIntroProgress(Math.max(0, getIntroStaggerIndex('wave')));
}


function introAnimTransform(progress, style) {
  return introAnimTransformPure(progress, style, canvas.width * 0.10, canvas.height * 0.07);
}

function syncWaveUI() {
  const check = document.getElementById('waveVisibleCheck');
  if (check) check.checked = waveVisible;
  const section = document.getElementById('waveSection');
  if (section) section.classList.toggle('wave-hidden', !waveVisible);
  const animCheck = document.getElementById('waveAnimateCheck');
  if (animCheck) animCheck.checked = waveAnimate;
  window.__tvDesktopEditor?.syncNavEyeStates?.();
  // The color swatch is painted DOM, not read fresh off `waveColor` on every
  // render — so a caller that resets the variable without repainting leaves
  // the swatch showing the previous scene's color while the canvas (which
  // does read the variable) is already correct. "Sync wave UI" should mean
  // ALL of it; this was the one piece New Scene's reset silently skipped.
  updateWaveColorSwatches();
  // The Waveform rail panel highlights whichever card matches waveStyle —
  // same "sync should mean ALL of it" reasoning as the color swatch above.
  // Bridged via window rather than an import so main.js doesn't need to know
  // the panel module exists, matching the __tvDesktopEditor bridges already
  // used in this function.
  window.__tvSyncWaveformPanel?.();
}

/**
 * Remove the placeholder copy applyDefaultLayout seeds text1/2/3 with.
 *
 * Not folded into applyDefaultLayout itself: templates and other callers may
 * still want the populated starter defaults for their own text layers (the
 * function is also what LAYER_DEFAULTS falls back to per-id elsewhere), so
 * stripping is a separate, opt-in step rather than baked into every caller.
 * Shared between New Scene and first boot so "blank means blank" cannot
 * drift between the two the way it did before — this fix is what closes
 * that gap.
 */
function stripStarterTextLayers() {
  [...layerIds].forEach(id => {
    layerIds.splice(layerIds.indexOf(id), 1);
    document.querySelector(`.layer-card[data-layer="${id}"]`)?.remove();
    delete textLayers[id];
  });
  layerOrder = layerOrder.filter(id => id === 'wave' || id === 'photo');
  introOrder = [];
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

function applyDefaultLayout({ persist = true } = {}) {
  // Remove all dynamic layers so we start truly fresh
  [...imageLayerIds].forEach(id => removeImageLayer(id));
  [...photoLayerIds].filter(id => id !== 'photo').forEach(id => removePhotoLayer(id));
  // Clear the primary photo/video background
  if (bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(bgVideoUrl);
  bgImage = null; bgVideo = null; bgVideoUrl = null; bgVideoDisplayName = null;
  void sessionDelete?.(SESSION_IMAGE_KEY);
  const defaultTextIds = ['text1', 'text2', 'text3'];
  [...layerIds].filter(id => !defaultTextIds.includes(id)).forEach(id => {
    layerIds.splice(layerIds.indexOf(id), 1);
    document.querySelector(`.layer-card[data-layer="${id}"]`)?.remove();
    delete textLayers[id];
  });
  // Ensure all 3 default text layers are present
  for (const id of defaultTextIds) {
    if (!layerIds.includes(id)) layerIds.push(id);
  }
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();

  const s = DEFAULT_LAYOUT;
  const ratio = ratioMap[s.currentRatio] ? s.currentRatio : 'story';
  applyRatio(ratio);
  document.querySelectorAll('[data-ratio]').forEach(x => {
    x.classList.toggle('active', x.dataset.ratio === ratio);
  });

  waveStyle = s.waveStyle;
  waveVisible = s.waveVisible ?? false;   // NOT `?? waveVisible`: that let New scene keep the old wave
  waveColor = s.waveColor;
  waveSize = s.waveSize;
  waveHeight = s.waveHeight;
  waveOpacity = s.waveOpacity;
  waveGlow = s.waveGlow;
  waveX = s.waveX;
  waveY = s.waveY;
  waveLocked = s.waveLocked;

  bgColor = s.bgColor;
  sceneBeatFlash = s.sceneBeatFlash ?? sceneBeatFlash;
  sceneBeatFlashIntensity = s.sceneBeatFlashIntensity ?? sceneBeatFlashIntensity;

  textAlignMode = s.textAlignMode;
  textShadowEnabled = s.textShadowEnabled;
  introAnimEnabled = s.introAnimEnabled;
  waveAnimate = s.waveAnimate ?? true;
  introDurationMs = s.introDurationMs;
  textAnimStyle = normalizeAnimStyle(s.textAnimStyle, textAnimStyle);
  if (s.introCharSplit !== undefined) introCharSplit = s.introCharSplit;
  if (s.introCharDurationMs !== undefined) introCharDurationMs = s.introCharDurationMs;
  if (s.introCharStagger !== undefined) introCharStagger = s.introCharStagger;
  if (Array.isArray(s.layerOrder)) {
    layerOrder = normalizeLayerOrder(s.layerOrder);
    syncIntroOrderFromLayerOrder();
  } else {
    introOrder = normalizeIntroOrder(s.introOrder);
    layerOrder = layerOrderWithIntroOrder(introOrder);
  }

  for (const id of layerIds) {
    const def = LAYER_DEFAULTS[id] || LAYER_DEFAULTS.text1;
    textLayers[id] = { ...def, ...s.textLayers[id] };
  }
  // Backward compat: inherit global textAnimStyle for old saves that lack per-layer introAnimStyle
  if (s.textAnimStyle) {
    const migrated = normalizeAnimStyle(s.textAnimStyle, 'fade-up');
    layerIds.forEach(id => {
      if (textLayers[id] && !textLayers[id].introAnimStyle) {
        textLayers[id].introAnimStyle = migrated;
      }
    });
  }
  layerIds.forEach(id => mountTextLayerPanel(id));

  // Initialize primary photo layer from globals (set above)
  // Built straight from DEFAULT_LAYOUT rather than by reading 28 globals that
  // were assigned from it two screens earlier. Every key the photo layer model
  // owns is taken by name, so a field added to PHOTO_LAYER_DEFAULTS is picked
  // up automatically instead of having to be remembered here — the same
  // "spread, don't hand-list" fix that stopped `fx` being dropped on load.
  //
  // This also retires a hardcoded `insetBgBlur = 0` that sat in the removed
  // block, the same bug as the one fixed in applySettingsObject (21a85e0).
  // DEFAULT_LAYOUT is authored in the legacy flat save shape, so normalise the
  // vocabulary before picking — otherwise a renamed field (imgWarmth ->
  // warmth) silently stops matching PHOTO_LAYER_DEFAULTS and falls back to its
  // default.
  const migratedDefaults = migratePhotoFields(s);
  const photoFields = Object.fromEntries(
    Object.entries(migratedDefaults).filter(([k, v]) => k in PHOTO_LAYER_DEFAULTS && v !== undefined)
  );
  photoLayers.photo = makePhotoLayer({
    ...photoFields,
    introAnimStyle: normalizeAnimStyle(migratedDefaults.introAnimStyle, PHOTO_LAYER_DEFAULTS.introAnimStyle),
    _imgEl: bgImage, _videoEl: bgVideo, bgVideoUrl, bgVideoDisplayName,
    // Forcing this true left every blank scene with a visible, empty primary
    // layer forever, permanently blocking publish. bgColor is the background
    // until something is actually loaded.
    visible: !!(bgImage || bgVideo),
  });
  // The layer is authoritative; push it out to whatever still reads a global.
  syncPrimaryPhotoGlobalsFromLayer();
  photoLayerIds = ['photo'];
  photoLayerIds.forEach(id => mountPhotoLayerPanel(id));

  clipStart = 0;
  invalidateTornEdgeCache();
  syncLayerForm();
  syncPhotoLayerUI('photo');
  syncWaveUI();
  updateIntroOrderUI();
  resetIntroAnim();
  updateHint();
  if (persist) saveSettings();
  kickRender();
}

function normalizeHex(hex) {
  if (!hex || typeof hex !== 'string') return '#000000';
  let h = hex.trim().toLowerCase();
  if (!h.startsWith('#')) h = `#${h}`;
  if (/^#[0-9a-f]{3}$/.test(h)) {
    return `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(h) ? h : '#000000';
}

function updateBgSwatches() {
  const hex = normalizeHex(bgColor);
  document.querySelectorAll('[data-open-color-picker="bg"]').forEach(btn => {
    btn.style.background = hex;
    btn.classList.add('active');
  });
  document.querySelectorAll('[data-apply-last-color="bg"]').forEach(sw => {
    sw.style.background = normalizeHex(lastColor);
  });
  const hexEl = document.getElementById('bgColorHex');
  if (hexEl) hexEl.textContent = hex;
}

function updateWaveColorSwatches() {
  // querySelectorAll, not querySelector: ctx-toolbar.js's floating "mini menu"
  // builds its OWN wave color swatch with this same data attribute, separate
  // from the settings panel's static one — two live elements, not one.
  // querySelector only ever reached whichever came first in the DOM, so
  // picking a new color updated one swatch and left the other showing
  // whatever color was there when it was created. Reported live: panel and
  // floating toolbar swatches visibly disagreeing after a real color pick.
  document.querySelectorAll('[data-open-color-picker="wave"]').forEach(pickerBtn => {
    pickerBtn.style.background = normalizeHex(waveColor);
    pickerBtn.classList.add('active');
  });
  document.querySelectorAll('[data-apply-last-color="wave"]').forEach(sw => {
    sw.style.background = normalizeHex(lastColor);
  });
}

function updateLayerColorSwatches(id) {
  // Not row-scoped for the picker button itself: ctx-toolbar.js's floating
  // "mini menu" builds its own swatch for this layer with the same data
  // attribute, living outside the settings-panel row entirely — same bug
  // class as updateWaveColorSwatches, same fix.
  document.querySelectorAll(`[data-open-color-picker="layer:${id}"]`).forEach(pickerBtn => {
    pickerBtn.style.background = normalizeHex(textLayers[id].color);
    pickerBtn.classList.add('active');
  });
  const row = document.querySelector(`[data-layer-colors="${id}"]`);
  const lastSw = row?.querySelector('.last-color');
  if (lastSw) lastSw.style.background = normalizeHex(lastColor);
}

function renderLastColorSwatches() {
  document.querySelectorAll('.color-swatch.last-color').forEach(sw => {
    sw.style.background = normalizeHex(lastColor);
  });
}

function updateInputFontPreview(id) {
  const input = document.getElementById(`${id}Input`);
  const layer = textLayers[id];
  if (!input || !layer) return;
  const fam = FONT_FAMILIES[layer.family] || FONT_FAMILIES[DEFAULT_FAMILY];
  input.style.fontFamily = fam.stack;
  input.style.fontWeight = layer.bold ? '700' : '400';
  input.style.fontStyle = layer.italic ? 'italic' : 'normal';
}

function populateFontSelects() {
  const opts = Object.entries(FONT_FAMILIES)
    .map(([key, v]) => `<option value="${key}">${v.label}</option>`)
    .join('');
  for (const id of layerIds) {
    const sel = document.getElementById(`${id}Font`);
    if (sel) sel.innerHTML = opts;
  }
}

let colorPickerTarget = null;

let colorPickerOpenAnchor = null;

function openGlobalColorPicker(target, currentColor, anchorEl) {
  const input = document.getElementById('globalColorPicker');
  // A second click on the SAME swatch while its picker is already open
  // closes it, matching every other toggle-to-open control in this editor.
  // Native <input type=color> has no cross-browser "is it open" query, so
  // this anchor reference is the source of truth; the input's own 'blur'
  // and 'change' listeners below clear it when the picker closes any other
  // way (Escape, clicking elsewhere, committing a color).
  if (colorPickerOpenAnchor === anchorEl) {
    input.hidePicker?.();
    colorPickerOpenAnchor = null;
    return;
  }
  colorPickerOpenAnchor = anchorEl;
  colorPickerTarget = target;
  input.value = normalizeHex(currentColor);

  const rect = anchorEl.getBoundingClientRect();
  input.style.left = `${rect.left}px`;
  input.style.top = `${rect.top}px`;
  input.style.width = `${Math.max(rect.width, 24)}px`;
  input.style.height = `${Math.max(rect.height, 24)}px`;

  requestAnimationFrame(() => {
    try {
      if (typeof input.showPicker === 'function') input.showPicker();
      else input.click();
    } catch (_) {
      input.click();
    }
  });
}

function applyGlobalColor(hex) {
  const c = normalizeHex(hex);
  if (!colorPickerTarget) return;
  if (colorPickerTarget.type === 'bg') {
    bgColor = c;
    updateBgSwatches();
    window.TrackVisEffects?.invalidatePhotoFxCache?.();
  } else if (colorPickerTarget.type === 'wave') {
    waveColor = c;
    updateWaveColorSwatches();
    window.TrackVisEffects?.invalidatePhotoFxCache?.();
  } else if (colorPickerTarget.type === 'layer') {
    textLayers[colorPickerTarget.id].color = c;
    updateLayerColorSwatches(colorPickerTarget.id);
  } else if (colorPickerTarget.type === 'textDeco') {
    setTextDecoration(colorPickerTarget.id, colorPickerTarget.field, c);
  } else if (colorPickerTarget.type === 'icon') {
    window.__tvRecolorIcon?.(colorPickerTarget.id, c);
  } else if (colorPickerTarget.type === 'shapeFill' || colorPickerTarget.type === 'shapeStroke') {
    // A shape draws live from layer.shape every frame (no rasterized SVG to
    // re-encode like Icons), so recoloring is just mutating the field.
    const layer = imageLayers[colorPickerTarget.id];
    const field = colorPickerTarget.type === 'shapeFill' ? 'fill' : 'stroke';
    if (layer?.shape) {
      layer.shape[field] = c;
      // Two swatches can show this field at once — the panel's own and the
      // floating pill's quick swatch — both need to repaint, not just
      // whichever querySelector finds first.
      document.querySelectorAll(`[data-open-color-picker="${colorPickerTarget.type}:${colorPickerTarget.id}"]`)
        .forEach(el => { el.style.background = c; });
      kickRender();
    }
  } else if (colorPickerTarget.type === 'imageBg' && imageLayers[colorPickerTarget.id]) {
    imageLayers[colorPickerTarget.id].bgColor = c;
    syncImageLayerBgSwatch(colorPickerTarget.id);
    kickRender();
  }
  lastColor = c;
  renderLastColorSwatches();
  saveSettings();
}

// Brightness/contrast/saturation/warmth all run through gradeImageToCanvas,
// which snapshots a single frame — so they are genuinely unavailable for media
// that has to keep animating (GIF, animated WebP, Lottie). Exposure is a
// separate overlay pass and still works, which is exactly the "only EXPOSURE
// is applying" symptom users hit.
//
// Rather than let those four sliders move and silently do nothing, disable them
// and say why. Matches the standing decision in ROADMAP: where a combination
// genuinely cannot work, disable it with a clear affordance instead of letting
// it render broken.
function gradingAvailableFor(layerId) {
  const pl = layerId === 'photo'
    ? photoLayers.photo
    : (photoLayers[layerId] || imageLayers[layerId]);
  if (!pl) return { ok: true, reason: '' };
  if (pl.isLottie) return { ok: false, reason: 'Not available for animated stickers' };
  const el = pl._imgEl || pl.imgEl;
  if (_isGifSrc(el)) return { ok: false, reason: 'Not available for animated images — they must keep playing' };
  return { ok: true, reason: '' };
}

function syncGradeAvailability(layerId, q) {
  const { ok, reason } = gradingAvailableFor(layerId);
  for (const name of ['BrightnessSlider', 'ContrastSlider', 'SaturationSlider', 'WarmthSlider']) {
    const el = q(name);
    if (!el) continue;
    el.disabled = !ok;
    el.title = ok ? '' : reason;
    // The label and value badge sit in the row above/beside the input, so dim
    // the whole row rather than just the track.
    const row = el.closest('.slider-row') || el.parentElement;
    if (row) {
      row.classList.toggle('is-unavailable', !ok);
      row.title = ok ? '' : reason;
    }
  }
}

function syncPhotoUI() {
  syncPhotoLayerUI('photo');
  // Also sync text layer grids (legacy: syncPhotoUI is called from multiple places)
  layerIds?.forEach(id => {
    buildTextMotionCardGrid?.(id);
    syncTextMotionUI?.(id);
    buildIntroAnimCardGrid?.(document.getElementById(`${id}IntroCardGrid`), `${id}IntroAnimStyle`, textLayers[id]?.introAnimStyle || 'fade-up', TEXT_INTRO_ANIM_OPTIONS);
  });
}

function syncPhotoLayerUI(id) {
  const state = photoLayers[id];
  if (!state) return;
  const p = suffix => document.getElementById(`${id}${suffix}`);
  const q = suffix => p(suffix);

  // Repaint the media card's poster. Needed here and not only at load time:
  // a restored scene mounts its panels after the media has already been
  // attached, so nothing else would ever draw it.
  scheduleMediaThumb(id, state);
  const trimBtn = document.getElementById(`${id}TrimBtn`);
  const ownsAudio = layerOwnsAudio(id);
  // A layer that drives the sound has no separate window to trim — the audio
  // scrubber IS its trim. Offering a second control that silently moves the
  // song would be worse than offering none.
  if (trimBtn) trimBtn.hidden = !state._videoEl || ownsAudio;
  const useAudioBtn = document.getElementById(`${id}UseAudioBtn`);
  if (useAudioBtn) useAudioBtn.hidden = !state._videoEl || ownsAudio;

  // Fit buttons
  const texSel = q('TextureSelect');
  const motSel = q('MotionSelect');
  const fxEffect = state.texture === 'grunge' ? 'tornEdges' : (photoLayers[id]?.fx?.effect ?? 'off');
  if (texSel) texSel.value = fxEffect;
  if (motSel) motSel.value = state.motion;
  const driftSlider = q('DriftSpeedSlider');
  if (driftSlider) driftSlider.value = state.driftSpeed;
  const driftRow = q('DriftSpeedRow');
  if (driftRow) driftRow.style.display = state.motion === 'drift' ? '' : 'none';
  const pixelRow = q('PixelBlockRow');
  if (pixelRow) pixelRow.style.display = state.texture === 'pixel' ? '' : 'none';
  const expSlider = q('ExposureSlider');
  if (expSlider) expSlider.value = state.exposure;
  const brSlider = q('BrightnessSlider');
  if (brSlider) brSlider.value = state.brightness;
  const ctSlider = q('ContrastSlider');
  if (ctSlider) ctSlider.value = state.contrast;
  const satSlider = q('SaturationSlider');
  if (satSlider) satSlider.value = state.saturation;
  const wmSlider = q('WarmthSlider');
  if (wmSlider) wmSlider.value = state.warmth;
  syncGradeAvailability(id, q);
  const reactCheck = q('ReactCheck');
  if (reactCheck) reactCheck.checked = state.motionReact;
  const reactSlider = q('ReactSlider');
  if (reactSlider) reactSlider.value = state.motionIntensity;
  const pixelSlider = q('PixelBlockSlider');
  if (pixelSlider) pixelSlider.value = state.pixelBlock;
  const animCheck = q('AnimateCheck');
  if (animCheck) animCheck.checked = state.introAnimate;
  const animCheckMotion = q('AnimateCheckMotion');
  if (animCheckMotion) animCheckMotion.checked = state.introAnimate;
  const opSlider = q('OpacitySlider');
  if (opSlider) opSlider.value = state.opacity ?? 1.0;
  refreshSliderBadges();
  const motionGrid = q('MotionCardGrid');
  if (motionGrid) buildMotionCardGrid?.(motionGrid, getVisibleMotionOptions?.() ?? window.TrackVisEffects?.IMG_MOTION_OPTIONS, state.motion);
  const fxGrid = q('FxCardGrid');
  if (fxGrid) buildMotionCardGrid?.(fxGrid, PHOTO_FX_OPTIONS, fxEffect);
  renderLayerFxSettings(id);
  const introGrid = q('IntroAnimCardGrid');
  if (introGrid) buildIntroAnimCardGrid?.(introGrid, `${id}AnimStyle`, state.introAnimStyle);
  const blendGrid = q('BlendGrid');
  if (blendGrid) {
    const currentBlend = state.blendMode ?? 'normal';
    blendGrid.querySelectorAll('.motion-card').forEach(btn => btn.classList.toggle('active', btn.dataset.value === currentBlend));
  }
}

const SLIDER_FMT = {
  sizeSlider: v => Math.round(v * 100) + '%',
  heightSlider: v => String(v),
  opacitySlider: v => Math.round(v * 100) + '%',
  glowSlider: v => String(v),
  beatFlashIntensitySlider: v => String(v),
  // Photo and text layer slider formats are registered dynamically in mountPhotoLayerPanel / mountTextLayerPanel
};

const sliderBadges = [];

function initSliderBadges() {
  document.querySelectorAll('input[type=range]').forEach(input => {
    const fmt = SLIDER_FMT[input.id];
    if (!fmt) return;
    const parent = input.parentElement;
    if (!parent) return;
    let span = parent.querySelector('.slider-value');
    if (!span) {
      span = document.createElement('span');
      span.className = 'slider-value';
      parent.appendChild(span);
    }
    const update = () => { span.textContent = fmt(parseFloat(input.value)); };
    input.addEventListener('input', update);
    update();
    sliderBadges.push(update);
  });
}

function refreshSliderBadges() {
  sliderBadges.forEach(update => update());
}

function updateLayerEffectUI(id) {
  const effect = textLayers[id].loopEffect;
  const marqueeRow = document.getElementById(`${id}MarqueeRow`);
  const breatheRow = document.getElementById(`${id}BreatheRow`);
  const shakeRow   = document.getElementById(`${id}ShakeRow`);
  const glowRow    = document.getElementById(`${id}GlowRow`);
  if (marqueeRow) marqueeRow.hidden = effect !== 'marquee';
  if (breatheRow) breatheRow.hidden = effect !== 'breathe';
  if (shakeRow)   shakeRow.hidden   = effect !== 'shake';
  if (glowRow)    glowRow.hidden    = effect !== 'glow';
}

function syncLayerForm() {
  for (const id of layerIds) {
    const layer = textLayers[id];
    if (!layer) continue;
    const animEl = document.getElementById(`${id}Animate`);
    if (!animEl) continue;
    animEl.checked = layer.animate;
    const visibleCb = document.getElementById(`${id}Visible`);
    if (visibleCb) visibleCb.checked = layer.visible !== false;
    const inputEl = document.getElementById(`${id}Input`);
    if (inputEl) inputEl.value = layer.text;
    const sizeEl = document.getElementById(`${id}Size`);
    if (sizeEl) { sizeEl.value = Math.min(layer.size, 400); const sv = document.getElementById(`${id}SizeVal`); if (sv) sv.value = layer.size; }
    const fontEl = document.getElementById(`${id}Font`);
    if (fontEl) fontEl.value = layer.family || DEFAULT_FAMILY;
    document.getElementById(`${id}Bold`)?.setAttribute('aria-pressed', layer.bold ? 'true' : 'false');
    document.getElementById(`${id}Italic`)?.setAttribute('aria-pressed', layer.italic ? 'true' : 'false');
    document.getElementById(`${id}Upper`)?.setAttribute('aria-pressed', layer.textTransform === 'upper' ? 'true' : 'false');
    document.getElementById(`${id}Lower`)?.setAttribute('aria-pressed', layer.textTransform === 'lower' ? 'true' : 'false');
    const loopSel = document.getElementById(`${id}Loop`);
    if (loopSel) loopSel.value = layer.loopEffect || 'off';
    const marqueeSpeed = document.getElementById(`${id}MarqueeSpeed`);
    if (marqueeSpeed) {
      marqueeSpeed.value = window.TrackVisEffects?.normalizeMarqueeSpeed(layer.marqueeSpeed, 100) ?? 100;
    }
    const breatheSpeed = document.getElementById(`${id}BreatheSpeed`);
    if (breatheSpeed) breatheSpeed.value = layer.breatheSpeed ?? 50;
    const shakeIntensity = document.getElementById(`${id}ShakeIntensity`);
    if (shakeIntensity) shakeIntensity.value = layer.shakeIntensity ?? 50;
    const glowIntensity = document.getElementById(`${id}GlowIntensity`);
    if (glowIntensity) glowIntensity.value = layer.glowIntensity ?? 50;
    const lineHeightEl2 = document.getElementById(`${id}LineHeight`);
    if (lineHeightEl2) lineHeightEl2.value = layer.lineHeight ?? 1.15;
    updateLayerEffectUI(id);
    syncTextMotionUI?.(id);
    buildTextFxCardGrid?.(id);
    // GPU effects (shared engine with photo/video layers)
    buildMotionCardGrid?.(document.getElementById(`${id}GlFxCardGrid`), GL_FX_OPTIONS, textLayers[id]?.fx?.effect ?? 'off');
    populateFxSelect(document.getElementById(`${id}GlFxSelect`), textLayers[id]?.fx?.effect ?? 'off');
    renderLayerFxSettings(id);
    buildIntroAnimCardGrid?.(document.getElementById(`${id}IntroCardGrid`), `${id}IntroAnimStyle`, textLayers[id]?.introAnimStyle || 'fade-up', TEXT_INTRO_ANIM_OPTIONS);
    updateRotateUI(id);
    updateInputFontPreview(id);
    updateLayerColorSwatches(id);
  }
  updateBgSwatches();
  syncPhotoUI();
  layerIds.forEach(id => {
    const shadowEl = document.getElementById(`${id}Shadow`);
    if (shadowEl) {
      const v = textLayers[id]?.shadow;
      shadowEl.value = typeof v === 'number' ? v : (v ? 50 : 0);
    }
    const effectiveAlign = textLayers[id]?.align ?? textAlignMode;
    document.querySelectorAll(`[data-layer-align="${id}"]`).forEach(b => {
      b.classList.toggle('active', b.dataset.alignVal === effectiveAlign);
    });
  });
  document.getElementById('introCheck').checked = introAnimEnabled;
  // Removed: document.getElementById('textAnimStyle').value = textAnimStyle — global select no longer the UI source of truth
  const beatFlashCheck = document.getElementById('sceneBeatFlashCheck');
  if (beatFlashCheck) beatFlashCheck.checked = sceneBeatFlash;
  const beatFlashRow = document.getElementById('beatFlashIntensityRow');
  if (beatFlashRow) beatFlashRow.hidden = !sceneBeatFlash;
  const beatFlashSlider = document.getElementById('beatFlashIntensitySlider');
  if (beatFlashSlider) { beatFlashSlider.value = sceneBeatFlashIntensity; const sv = beatFlashSlider.closest('.slider-row')?.querySelector('.slider-value'); if (sv) sv.textContent = sceneBeatFlashIntensity; }
  // Photo layer intro animate is synced per-layer in syncPhotoLayerUI
  document.getElementById('introDurationSlider').value = introDurationMs / 1000;
  updateIntroDurationLabel();
  updateIntroOrderUI();
  window.__tvDesktopEditor?.syncNavEyeStates?.();
}

function readLayerFromForm(id) {
  const layer = textLayers[id];
  layer.animate = document.getElementById(`${id}Animate`).checked;
  const visibleCb = document.getElementById(`${id}Visible`);
  if (visibleCb) layer.visible = visibleCb.checked;
  layer.text = document.getElementById(`${id}Input`).value;
  layer.size = parseInt(document.getElementById(`${id}SizeVal`)?.value || document.getElementById(`${id}Size`).value, 10);
  layer.family = document.getElementById(`${id}Font`).value;
  layer.bold = document.getElementById(`${id}Bold`).getAttribute('aria-pressed') === 'true';
  layer.italic = document.getElementById(`${id}Italic`).getAttribute('aria-pressed') === 'true';
  const upperActive = document.getElementById(`${id}Upper`).getAttribute('aria-pressed') === 'true';
  const lowerActive = document.getElementById(`${id}Lower`).getAttribute('aria-pressed') === 'true';
  layer.textTransform = upperActive ? 'upper' : lowerActive ? 'lower' : '';
  const shadowEl = document.getElementById(`${id}Shadow`);
  if (shadowEl) layer.shadow = parseInt(shadowEl.value, 10);
}

function canPanAnyPhoto(cx, cy) {
  // Iterate photo layers front-to-back (visual order) to find the topmost hittable one.
  // Secondary COVER layers are never directly pannable on canvas (they fill the whole canvas
  // and would block access to the primary layer below them). Only secondary INSET layers
  // with actual pan room can be hit-tested, and only within their inset bounds.
  for (const lid of layerOrder) {
    if (!isPhotoLayer(lid)) continue;
    const pl = photoLayers[lid];
    if (!pl || pl.visible === false) continue;
    const plLayout = getPhotoLayerLayout(pl, getPhotoLayerMediaSize(lid));
    if (!plLayout) continue;
    if (lid !== 'photo') {
      if (!plLayout.inset || (plLayout.maxPanX === 0 && plLayout.maxPanY === 0)) continue;
      const ir = getPhotoLayerRect(pl, plLayout);
      if (cx < ir.dx || cx > ir.dx + ir.dw || cy < ir.dy || cy > ir.dy + ir.dh) continue;
    } else {
      if (plLayout.maxPanX === 0 && plLayout.maxPanY === 0) continue;
    }
    return true;
  }
  return false;
}

// Cursor feedback is Fabric's now. The old hover handler ran legacy hit-tests
// that return null while the overlay is active, so it only ever reset the
// cursor to 'default' — actively fighting the grab/resize cursors Fabric sets.

// The legacy native drag handlers lived here.
//
// Deleted: the Fabric overlay owns all on-canvas interaction, and every one of
// these handlers opened with `if (isFabricOverlayActive()) return;`. They were
// nominally a fallback for the overlay failing to initialise — but they panned
// photos by writing imgFocusX/imgFocusY, which nothing has read since placement
// became frame + content, so the fallback had already stopped working. Keeping
// them preserved the appearance of a safety net, not the substance.
//
// Consequence worth knowing: Fabric loads from a CDN, so if that script fails
// there is now no canvas interaction at all rather than a broken imitation of
// it. Self-hosting fabric is the real fix for that, and is not this change.

function loop() {
  animId = requestAnimationFrame(loop);
  if (!exportSuppressRaf) {
    try {
      drawFrame();
    } catch (err) {
      console.error('[render] drawFrame error:', err);
    }
  }
}

function drawFrame() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (isGenerating && exportAudioFrames) {
    // Deterministic export: read the precomputed analysis for this exact frame
    // instead of sampling the live analyser (which is wall-clock dependent and
    // would desync once per-frame video seeking slows the render loop).
    const fi = Math.min(exportFrameIndex, exportAudioFrames.freqFrames.length - 1);
    const f = exportAudioFrames.freqFrames[fi];
    const d = exportAudioFrames.timeFrames[fi];
    if (f) freqData.set(f);
    if (d) timeData.set(d);
  } else if (analyser && (isPlaying || isGenerating || photoLayerIds.some(id => photoLayers[id]?.motionReact))) {
    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);
  }

  [...layerOrder].reverse().forEach(drawVisualLayer);
  if (window.TrackVisEffects && sceneBeatFlash && analyser && (isPlaying || isGenerating || photoLayers.photo?.motionReact)) {
    window.TrackVisEffects.drawSceneBeatFlash(ctx, canvas.width, canvas.height, {
      enabled: sceneBeatFlash,
      bass: getBassLevel(),
      intensity: sceneBeatFlashIntensity,
    });
  }

  if (isGenerating && exportCaptureCanvas) {
    exportCaptureCtx.drawImage(canvas, 0, 0, exportCaptureCanvas.width, exportCaptureCanvas.height);
    requestExportVideoFrame();
  } else if (isGenerating) {
    requestExportVideoFrame();
  }
}

function isSnappingToCenter(value) {
  return Math.abs(value - 0.5) < SNAP_THRESHOLD;
}

function drawCenterGuideLine(vertical) {
  const lw = Math.max(4.5, 3 * scaleRef() + 2);
  ctx.save();
  ctx.setLineDash([]);
  if (vertical) {
    const cx = canvas.width / 2;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, canvas.height);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = lw + 3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = lw;
    ctx.stroke();
  } else {
    const cy = canvas.height / 2;
    ctx.beginPath();
    ctx.moveTo(0, cy);
    ctx.lineTo(canvas.width, cy);
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = lw + 3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = lw;
    ctx.stroke();
  }
  ctx.restore();
}

function degToRad(deg) {
  return (deg * Math.PI) / 180;
}

function formatRotateLabel(deg) {
  return `${Math.round(deg)}°`;
}

const ROTATE_MIN = -180;
const ROTATE_MAX = 180;

// Wrap into (-180, 180], not clamp — a hard clamp silently corrupted any
// rotation past the legacy ±180° slider's range down to whichever boundary
// it hit (e.g. 290° -> 180°). That range was designed around a bounded
// HTML slider, which can never itself produce a value outside it — but a
// Fabric-driven photo rotation can spin freely past 180° in either
// direction, and every such value got silently rewritten here. Confirmed
// via a live trace: the proxy correctly tracked 290°, and a few ms after
// commit the rendered value had been rewritten to 180° — this function was
// the actual root cause of "rotate far/fast and the image freezes upside
// down," not Fabric, not the delta-clamp, not the shift-snap.
function clampRotation(deg) {
  const rounded = Math.round(deg);
  return ((rounded + 180) % 360 + 360) % 360 - 180;
}

function getRotation(target) {
  if (isTextLayer(target)) return textLayers[target]?.rotation || 0;
  if (target === 'img') return photoLayers.photo?.rotation ?? 0;
  return 0;
}

// The size-slider half of what syncUIFromSettings already does, split out so
// the Fabric overlay can call it on its own. A corner drag rewrites
// layer.size on every frame, but nothing refreshed the SIZE control until the
// next full settings sync — so after resizing text by dragging, the slider and
// its number box still showed the pre-drag value (and typing in the number box
// then snapped the text back to that stale size).
function updateTextSizeUI(id) {
  const layer = textLayers[id];
  if (!layer) return;
  const sizeEl = document.getElementById(`${id}Size`);
  if (sizeEl) sizeEl.value = Math.min(layer.size, 400);
  const sv = document.getElementById(`${id}SizeVal`);
  if (sv) sv.value = Math.round(layer.size);
}

function updateRotateUI(target) {
  const label = document.getElementById(`${target}RotateLabel`);
  if (!label) return;
  const value = getRotation(target);
  label.textContent = formatRotateLabel(value);
  label.classList.toggle('is-default', value === 0);
  label.title = value === 0 ? 'Rotation' : 'Click to reset to 0°';
  const slider = document.getElementById(`${target}RotateSlider`);
  if (slider) slider.value = value;
}

function setRotation(target, deg, { persist = true } = {}) {
  const value = clampRotation(deg);
  if (isTextLayer(target)) {
    textLayers[target].rotation = value;
  } else if (target === 'img') {
    if (photoLayers.photo) photoLayers.photo.rotation = value;
  }
  updateRotateUI(target);
  if (persist) saveSettings();
}

function initRotateControls() {
  document.querySelectorAll('[data-rotate-target]').forEach(row => {
    const target = row.dataset.rotateTarget;
    row.querySelectorAll('[data-rotate-delta]').forEach(btn => {
      btn.addEventListener('click', () => {
        const delta = parseInt(btn.dataset.rotateDelta, 10);
        setRotation(target, getRotation(target) + delta);
      });
    });
    document.getElementById(`${target}RotateLabel`)?.addEventListener('click', () => {
      if (getRotation(target) !== 0) setRotation(target, 0);
    });
  });
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutBounce(t) {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75;
  if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375;
  return n1 * (t -= 2.625 / d1) * t + 0.984375;
}

const _SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%&*!?';

function drawTextLayerPerChar(id, layer, bounds, outerTransform) {
  // Char-anim styles (Split, Rise, Typewriter, ...) never read the lane's
  // per-layer startSec at all — this whole function predates it and always
  // timed itself off the OLD global stagger-index formula instead. Dragging
  // one of these layers' entrance node in the lane changed and saved
  // layer.startSec exactly like any other layer, but nothing here ever
  // looked at it: the drag appeared to work (the node moved, the data
  // persisted) while actual playback never budged. Root cause of "none of
  // these are respecting the timeline" for any layer using a char-anim
  // style — 2 of the 3 layers on the reported scene (Split, Rise) are
  // exactly this case. Falls back to the old formula only for a layer that
  // predates the lane (no startSec yet).
  const baseElapsed = layer.startSec != null
    ? getAnimClockMs() - introAnimStart - layer.startSec * 1000
    : getAnimClockMs() - introAnimStart - getIntroStaggerIndex(id) * introStaggerMs();

  const effectiveSplit = CHARS_ONLY_ANIMS.has(layer.introAnimStyle || 'fade-up') ? 'chars' : introCharSplit;
  const lines = layerTextLines(layer);
  if (!lines.length) return;
  const layerAlign = layer.align ?? textAlignMode;
  const lineH = layerLineHeight(layer);
  const fontSize = layerFontSize(layer);

  ctx.save();
  ctx.font = layerFontCss(layer);
  ctx.fillStyle = layer.color;
  ctx.textBaseline = 'top';
  if (layer.shadow) {
    ctx.shadowColor = 'rgba(0,0,0,0.7)';
    ctx.shadowBlur = canvas.width * (layer.shadow / 100) * 0.025;
    ctx.shadowOffsetY = canvas.width * 0.002;
  }

  // Rotate around the text block's own center, not the raw anchor point --
  // see the matching comment in visual-effects.js's drawTextLayer. `bounds`
  // here is getTextLayerBounds's rotated+padded box (not the plain unrotated
  // w/h this needs), so measure fresh via the same helper getLayerTextRect
  // itself uses.
  // Background is deliberately unsupported for every per-char intro style
  // (Rise, Typewriter, Split, ...) — a static box painted once at final
  // resting geometry, behind characters that keep arriving on their own
  // staggered schedule, never fully agrees no matter how the fade timing is
  // tuned (tried: fade the box in over the first characters' own duration —
  // still read as arriving before the tail of the text). Rather than ship a
  // control that does something subtly wrong for 8 of the 11 intro styles,
  // it's disabled outright here AND in the panel (setBackgroundAvailable in
  // text-decoration-panel.js, gated on the same CHAR_ANIM_STYLES set) —
  // this covers scenes/templates that already have bgEnabled saved against
  // a char style from before that panel gate existed.
  const _perCharDeco = window.TrackVisEffects?.textDecorationFor
    ? window.TrackVisEffects.textDecorationFor(ctx, { ...layer, bgEnabled: false }, { lines, lineH }, layerAlign, fontSize)
    : null;
  const unrotatedBlock = measureLayerTextBlock(layer);
  const centerOffsetX = layerAlign === 'center' ? 0 : layerAlign === 'right' ? -unrotatedBlock.w / 2 : unrotatedBlock.w / 2;
  // Box centre is topInsetFrac*h above the usual h/2 — the box hugs the ink,
  // whose top sits above the draw origin (see measureLayerTextBlock). No-op
  // for unrotated text; keeps a rotated per-char block pivoting on the same
  // centre the Fabric proxy and the non-char renderer use.
  const centerOffsetY = unrotatedBlock.h * (0.5 + (unrotatedBlock.topInsetFrac || 0));
  // Translate to the layer anchor, then to center, apply rotation, then back
  // to anchor -- draw each unit relative to anchor exactly as before.
  ctx.translate(bounds.ax + outerTransform.dx, bounds.ay + outerTransform.dy);
  ctx.translate(centerOffsetX, centerOffsetY);
  ctx.rotate(degToRad(layer.rotation || 0));
  ctx.translate(-centerOffsetX, -centerOffsetY);
  ctx.scale(outerTransform.scale, outerTransform.scale);

  // Build units (chars or words) with their base x,y positions
  const units = [];
  let unitIndex = 0;
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (!line) { unitIndex += (effectiveSplit === 'words' ? 1 : 0); continue; }
    const lineW = ctx.measureText(line).width;
    let lineX = 0;
    if (layerAlign === 'center') lineX = -lineW / 2;
    else if (layerAlign === 'right') lineX = -lineW;
    const lineY = li * lineH;

    if (effectiveSplit === 'words') {
      const words = line.split(' ');
      let wx = lineX;
      for (let wi = 0; wi < words.length; wi++) {
        const word = words[wi];
        const wordW = ctx.measureText(word).width;
        units.push({ text: word, x: wx, y: lineY, unitIndex });
        unitIndex++;
        wx += wordW + (wi < words.length - 1 ? ctx.measureText(' ').width : 0);
      }
    } else {
      let cx2 = lineX;
      for (let ci = 0; ci < line.length; ci++) {
        const ch = line[ci];
        const chW = ctx.measureText(ch).width;
        units.push({ text: ch, x: cx2, y: lineY, unitIndex });
        unitIndex++;
        cx2 += chW;
      }
    }
  }

  const style = layer.introAnimStyle || 'fade-up';
  for (const u of units) {
    const charElapsed = baseElapsed - u.unitIndex * introCharStagger;
    const raw = Math.min(1, Math.max(0, charElapsed / introCharDurationMs));
    const p = easeOutCubic(raw);

    let tx = 0, ty = 0, rot = 0, sx = 1, alpha = 1;
    let displayText = u.text;

    switch (style) {
      case 'rise':
        alpha = raw;
        ty = fontSize * 0.5 * (1 - p);
        break;
      case 'typewriter':
        alpha = raw > 0.05 ? 1 : 0;
        break;
      case 'bounce':
        alpha = Math.min(1, raw * 3);
        ty = -fontSize * 0.6 * (1 - easeOutBounce(Math.min(raw, 1)));
        break;
      case 'burst': {
        const seed = u.unitIndex * 2654435761;
        tx = (((seed >> 16) & 0xFF) / 255 - 0.5) * 120 * (1 - p);
        ty = (((seed >> 8)  & 0xFF) / 255 - 0.5) * 80  * (1 - p);
        alpha = raw;
        break;
      }
      case 'roll':
        alpha = Math.min(1, raw * 2);
        rot = -Math.PI / 2 * (1 - p);
        sx = p;
        break;
      case 'split': {
        const dir = u.unitIndex % 2 === 0 ? -1 : 1;
        alpha = raw;
        tx = dir * 80 * (1 - p);
        break;
      }
      case 'skate':
        alpha = Math.min(1, raw * 2);
        tx = -150 * (1 - p);
        rot = -0.35 * (1 - p);
        break;
      case 'scramble':
        if (raw < 0.85 && u.text.trim()) {
          const tick = Math.floor(Math.max(0, charElapsed) / 40);
          displayText = _SCRAMBLE_CHARS[Math.abs(u.unitIndex * 17 + tick) % _SCRAMBLE_CHARS.length];
        }
        alpha = raw < 0.05 ? 0 : 1;
        break;
    }

    ctx.save();
    // Multiply, not assign: the caller (drawTextLayer's char-anim branch) may
    // already have set globalAlpha for an exit fade covering the whole
    // layer. An absolute assignment here silently threw that away — a layer
    // using a char-anim style (Split, Typewriter, ...) never faded out no
    // matter what its exit node said, reported live and confirmed by
    // watching the actual render rather than just the data.
    ctx.globalAlpha *= alpha;
    ctx.translate(u.x + tx, u.y + ty);
    if (rot) ctx.rotate(rot);
    if (sx !== 1) ctx.scale(sx, 1);
    if (_perCharDeco?.stamps.length) {
      window.TrackVisEffects.paintTextRun(ctx, displayText, 0, 0, { ..._perCharDeco, fillStyle: layer.color });
    } else {
      ctx.fillText(displayText, 0, 0);
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawVisualLayerRaw(id) {
  if (isPhotoLayer(id)) {
    drawPhotoLayer(id);
  } else if (id === 'wave') {
    drawWaveform();
  } else if (isTextLayer(id)) {
    drawTextLayer(id);
  } else if (isImageLayer(id)) {
    drawImageOverlayLayer(id);
  }
}

// ─── Per-layer GPU effects ─────────────────────────────────────────────────
// Default ON (capability-gated by TrackVisGL.isSupported() in drawVisualLayer);
// ?glfx=0 / localStorage tv-glfx=0 forces it off.
const GLFX_ENABLED = (() => {
  try {
    const p = new URLSearchParams(location.search).get('glfx');
    if (p === '0') return false;
    if (p === '1') return true;
    if (localStorage.getItem('tv-glfx') === '0') return false;
    return true;
  } catch (_) { return true; }
})();

// FX catalog for the editor grid. value = TrackVisGL effect name; params = which
// sliders that effect exposes (intensity is implicit/always). Icons map in
// buildMotionCardGrid's LUCIDE table.
const GL_FX_OPTIONS = [
  { value: 'off',       label: 'Off' },
  { value: 'glitch',    label: 'Glitch' },
  { value: 'rgbShift',  label: 'RGB Shift' },
  { value: 'rgbGlitch', label: 'RGB Glitch' },
  { value: 'vhs',       label: 'VHS' },
  { value: 'filmGrain', label: 'Film Grain' },
  { value: 'noise',     label: 'Noise' },
  { value: 'halftone',  label: 'Halftone' },
  { value: 'pixelate',  label: 'Pixelate' },
  { value: 'posterize', label: 'Posterize' },
  { value: 'duotone',   label: 'Duotone' },
  { value: 'hueShift',  label: 'Hue Shift' },
  { value: 'rainbow',   label: 'Rainbow' },
  { value: 'sinewave',  label: 'Wave' },
  { value: 'ascii',     label: 'ASCII' },
  { value: 'shine',     label: 'Shine' },
];
// Photo-only: a jittered clip-path (buildTornEdgePoints/clipTornPath), not a
// GPU shader — see applyLayerFxSelection's 'tornEdges' branch. Kept as its
// own list so text/logo/image FX grids (which share GL_FX_OPTIONS) never
// show a card for an effect they have no imgTexture/inset concept to run.
const PHOTO_FX_OPTIONS = [...GL_FX_OPTIONS, { value: 'tornEdges', label: 'Torn Edges', isNew: true }];
const GL_FX_PARAMS = {
  glitch: ['intensity', 'speed'], rgbShift: ['intensity', 'speed'], rgbGlitch: ['intensity', 'speed'],
  vhs: ['intensity', 'speed'], filmGrain: ['intensity', 'speed'], noise: ['intensity', 'speed'],
  halftone: ['intensity', 'size'], pixelate: ['intensity', 'speed'], posterize: ['intensity'],
  duotone: ['intensity'], hueShift: ['intensity', 'speed'], rainbow: ['intensity', 'speed'],
  sinewave: ['intensity', 'speed'], ascii: ['intensity'], shine: ['intensity', 'speed'],
};
function glFxDefaultParams() {
  return { seed: Math.floor(Math.random() * 1000), intensity: 1, speed: 1, size: 0.5 };
}

let _fxLayerCanvas = null;
let _fxLayerCtx = null;
// Set while a photo/video layer is being drawn into the isolated FX buffer, so
// its blend mode is skipped there (empty buffer) and re-applied when the shaded
// result is composited onto the frame beneath.
let _fxSuppressBlend = false;

function fxLayerOf(id) {
  return photoLayers[id] || textLayers[id] || imageLayers[id] || null;
}

function ensureFxLayerCanvas() {
  if (!_fxLayerCanvas) {
    _fxLayerCanvas = document.createElement('canvas');
    _fxLayerCtx = _fxLayerCanvas.getContext('2d');
  }
  if (_fxLayerCanvas.width !== canvas.width) _fxLayerCanvas.width = canvas.width;
  if (_fxLayerCanvas.height !== canvas.height) _fxLayerCanvas.height = canvas.height;
}

function drawVisualLayer(id) {
  const layer = GLFX_ENABLED ? fxLayerOf(id) : null;
  const fx = layer && layer.fx && window.TrackVisGL?.isSupported?.();
  if (!fx) { drawVisualLayerRaw(id); return; }

  // Isolate the layer to an offscreen buffer, shade it, composite onto the frame.
  ensureFxLayerCanvas();
  const mainCtx = ctx;
  _fxLayerCtx.clearRect(0, 0, _fxLayerCanvas.width, _fxLayerCanvas.height);
  ctx = _fxLayerCtx;
  // Photo/video/image (incl. shape) layers blend against the frame beneath;
  // that blend must happen at composite time, not inside the empty buffer.
  // Suppress it there, re-apply here. Image layers additionally carry a
  // blendOpacity ("Amount") for the partial-blend split in
  // drawImageOverlayLayer — carry it through so the composite-time blend
  // isn't always full strength.
  let blendMode = null;
  let blendAlpha = 1;
  if (isPhotoLayer(id) && layer.blendMode && layer.blendMode !== 'normal') {
    blendMode = layer.blendMode;
  } else if (isImageLayer(id) && layer.blendMode && layer.blendMode !== 'normal') {
    blendMode = layer.blendMode;
    blendAlpha = layer.blendOpacity ?? 1;
  }
  _fxSuppressBlend = !!blendMode;
  try {
    drawVisualLayerRaw(id);
  } finally {
    ctx = mainCtx;
    _fxSuppressBlend = false;
  }
  const p = layer.fx.params || {};
  const t = getLoopTimeSec() * (p.speed ?? 1) + (p.seed ?? 0);
  const shaded = window.TrackVisGL.apply(_fxLayerCanvas, layer.fx.effect, {
    time: t,
    intensity: p.intensity ?? 1,
    scale: p.size ?? 0.5,
  });
  const buf = shaded || _fxLayerCanvas; // GPU path failed → composite un-shaded
  // buf's own dimensions/position are only reliable for the un-shaded
  // fallback — the GPU path's returned canvas is grow-only and its content is
  // often smaller than, and NOT positioned at (0,0) within, that canvas (see
  // gl-fx.js), so use its real source rect, not buf.width/buf.height.
  const { x: srcX, y: srcY, width: srcW, height: srcH } = shaded
    ? window.TrackVisGL.getLastRect()
    : { x: 0, y: 0, width: _fxLayerCanvas.width, height: _fxLayerCanvas.height };
  if (blendMode) {
    ctx.save();
    ctx.globalCompositeOperation = blendMode;
    ctx.globalAlpha = blendAlpha;
    ctx.drawImage(buf, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);
    ctx.restore();
  } else {
    ctx.drawImage(buf, srcX, srcY, srcW, srcH, 0, 0, canvas.width, canvas.height);
  }
}

// Grid selection → set/clear the layer's GPU effect + refresh its param sliders.
function applyLayerFxSelection(id, effect) {
  const layer = photoLayers[id] || textLayers[id] || imageLayers[id];
  if (!layer) return;
  // Torn Edges isn't a GPU shader — it's the jittered clip-path effect
  // (buildTornEdgePoints/clipTornPath/strokeTornEdge), gated behind texture
  // ==='grunge'. Routed through writePhotoLayerProp so cache invalidation, save
  // and render all happen normally; gl-fx.js has no 'tornEdges' shader and
  // would silently no-op as a layer.fx effect.
  if (effect === 'tornEdges') {
    layer.fx = null;
    // The tear only ever clips against an INSET frame (drawPhoto's
    // useTornClip requires layout.inset) — a full-bleed photo has no
    // boundary inside the canvas for a torn edge to reveal anything
    // behind, so selecting Torn Edges on one used to just apply the
    // "Worn" grain texture with no visible tear at all. Reported live:
    // "the fx doesn't work... it's just grain."
    //
    // Auto-inset by a fixed margin the first time this is picked, so
    // there's actually something to tear against — same visual as
    // manually switching to Fit first, just triggered by the FX pick
    // instead of requiring that extra step. Margin is in canvas-WIDTH
    // fractions on both axes (not width/height independently), so the
    // physical pixel margin reads the same on the horizontal and
    // vertical sides regardless of the canvas's own aspect ratio.
    const mediaSize = getPhotoLayerMediaSize(id);
    const layoutFrame = layer.frame && layer.content ? layer.frame : (mediaSize && ensureFrameContent(layer, canvas.width, canvas.height, mediaSize.width, mediaSize.height)?.frame);
    // isFullFrame's eps (1e-6) is exact-equality strict — real saved data can
    // carry float drift from an earlier migration/round-trip (observed live:
    // w/h ~0.99986, off by ~1.4e-4) that reads as "not full frame" to it while
    // being visually indistinguishable from full-bleed: the auto-inset below
    // never ran, and the pre-existing sliver-thin margin rendered a torn edge
    // too small to see, looking identical to no tear at all. 0.95 is well
    // above any float-drift noise and well below any margin a user would
    // have deliberately set by hand.
    if (layoutFrame && layoutFrame.w > 0.95 && layoutFrame.h > 0.95) {
      const marginX = 0.06;
      const marginY = (0.06 * canvas.width) / canvas.height;
      writePhotoLayerProp(id, 'frame', { x: marginX, y: marginY, w: 1 - marginX * 2, h: 1 - marginY * 2 });
      writePhotoLayerProp(id, 'content', { ...DEFAULT_CONTENT });
      onFrameGeometryChanged();
    }
    writePhotoLayerProp(id, 'texture', 'grunge');
    renderLayerFxSettings(id);
    return;
  }
  // Unconditional: the old `if ('imgTexture' in layer)` tested the LEGACY field
  // name, was never true, and so Torn Edges could not be switched off at all.
  layer.texture = 'off';
  if (id === 'photo' && photoLayers.photo) photoLayers.photo.texture = 'off';
  if (!effect || effect === 'off') {
    layer.fx = null;
  } else if (!layer.fx || layer.fx.effect !== effect) {
    layer.fx = { effect, params: glFxDefaultParams() };
  }
  renderLayerFxSettings(id);
  saveSettings();
  kickRender();
}

// Build the per-effect sliders (Intensity/Speed/Size + a Variation re-roll) into
// the layer panel's ${id}FxSettings host, bound to layer.fx.params.
function renderLayerFxSettings(id) {
  const host = document.getElementById(`${id}FxSettings`);
  if (!host) return;
  const layer = photoLayers[id] || textLayers[id] || imageLayers[id];
  let fx = layer?.fx;
  // Normalize a malformed/partial fx (from an older/corrupted save) so this can
  // never throw — a throw here would abort the panel mount and drop the layer.
  if (fx && (!fx.effect || !GL_FX_OPTIONS.some(o => o.value === fx.effect))) {
    fx = null;
    if (layer) layer.fx = null;
  }
  if (!fx) {
    // Torn Edges isn't a GL fx (see applyLayerFxSelection's own comment on
    // why), so it never had a params slider at all — reported live, once the
    // flutter itself existed: "can the speed be controlled somehow?"
    if (layer?.texture === 'grunge') {
      const speed = layer.tornEdgeSpeed ?? TORN_EDGE_FLUTTER_FPS_DEFAULT;
      host.innerHTML = `
        <div class="slider-row">
          <span class="text-muted small">Speed</span>
          <input type="range" class="form-range" id="${id}TornEdgeSpeed" min="1" max="${TORN_EDGE_SPEED_MAX}" step="1" value="${speed}">
          <span class="slider-value" id="${id}TornEdgeSpeedVal">${speed}</span>
        </div>`;
      host.querySelector(`#${id}TornEdgeSpeed`)?.addEventListener('input', (e) => {
        const v = parseInt(e.target.value, 10);
        const bg = host.querySelector(`#${id}TornEdgeSpeedVal`);
        if (bg) bg.textContent = v;
        writePhotoLayerProp(id, 'tornEdgeSpeed', v);
      });
    } else {
      host.innerHTML = '';
    }
    return;
  }
  if (!fx.params || typeof fx.params !== 'object') fx.params = glFxDefaultParams();
  const p = fx.params;
  if (p.intensity == null) p.intensity = 1;
  if (p.speed == null) p.speed = 1;
  if (p.size == null) p.size = 0.5;
  if (p.seed == null) p.seed = Math.floor(Math.random() * 1000);
  const which = GL_FX_PARAMS[fx.effect] || ['intensity'];
  const row = (key, label, min, max, step) => `
    <div class="slider-row">
      <span class="text-muted small">${label}</span>
      <input type="range" class="form-range" id="${id}Fx_${key}" min="${min}" max="${max}" step="${step}" value="${p[key]}">
      <span class="slider-value" id="${id}Fx_${key}Val">${(+p[key]).toFixed(2)}</span>
    </div>`;
  let html = '';
  if (which.includes('intensity')) html += row('intensity', 'Intensity', 0, 1, 0.01);
  if (which.includes('speed')) html += row('speed', 'Speed', 0, 3, 0.05);
  if (which.includes('size')) html += row('size', 'Size', 0, 1, 0.01);
  html += `<div class="slider-row"><span class="text-muted small">Variation</span><span style="flex:1"></span><button type="button" class="btn tv-btn-ghost btn-sm" id="${id}FxReroll" title="Scramble this effect"><i data-lucide="dices" aria-hidden="true"></i></button></div>`;
  host.innerHTML = html;
  // lucide replaces <i data-lucide> in place, so it has to run AFTER the write.
  window.TVIcons?.refresh(host);
  const setBadge = (key) => {
    const b = host.querySelector(`#${id}Fx_${key}Val`);
    if (b && layer.fx) b.textContent = (+layer.fx.params[key]).toFixed(2);
  };
  ['intensity', 'speed', 'size'].forEach((key) => {
    host.querySelector(`#${id}Fx_${key}`)?.addEventListener('input', (e) => {
      if (layer.fx) { layer.fx.params[key] = parseFloat(e.target.value); setBadge(key); saveSettings(); kickRender(); }
    });
  });
  host.querySelector(`#${id}FxReroll`)?.addEventListener('click', () => {
    if (!layer.fx) return;
    const pp = layer.fx.params;
    // Scramble every control this effect exposes (biased to visible ranges) + seed,
    // then reflect the new values in the sliders and their badges.
    pp.seed = Math.floor(Math.random() * 1000);
    if (which.includes('intensity')) pp.intensity = +(0.5 + Math.random() * 0.5).toFixed(2);
    if (which.includes('speed')) pp.speed = +(0.3 + Math.random() * 2.2).toFixed(2);
    if (which.includes('size')) pp.size = +Math.random().toFixed(2);
    ['intensity', 'speed', 'size'].forEach((key) => {
      const el = host.querySelector(`#${id}Fx_${key}`);
      if (el) { el.value = pp[key]; setBadge(key); }
    });
    saveSettings();
    kickRender();
  });
}

// Populate the hidden FX <select> (grid target) with the GPU effect options.
function populateFxSelect(sel, current, options = GL_FX_OPTIONS) {
  if (!sel) return;
  sel.innerHTML = '';
  for (const { value, label } of options) {
    const o = document.createElement('option');
    o.value = value; o.textContent = label;
    if (value === current) o.selected = true;
    sel.appendChild(o);
  }
}

// The natural pixel size of an image-overlay layer's media, or null when it
// isn't usable yet (no element, or a video that hasn't decoded a frame).
// Extracted so the Fabric proxy and this renderer measure through the SAME
// code — a proxy that measures media even slightly differently from the
// renderer produces a selection box that doesn't match what's drawn, which is
// the exact bug class the photo proxy already had to be fixed for.
function imageOverlayNaturalSize(layer) {
  // A shape's only real contribution to this is its aspect ratio; a
  // synthetic size encoding it keeps every caller below byte-identical.
  if (layer?.shape) {
    const SYNTH = 1000;
    return { width: SYNTH, height: SYNTH * layer.shape.aspect };
  }
  const el = layer?.imgEl;
  if (!el) return null;
  const isVid = el instanceof HTMLVideoElement;
  if (isVid && el.readyState < 2) return null;
  const iw = isVid ? el.videoWidth : (el.naturalWidth || el.width);
  const ih = isVid ? el.videoHeight : (el.naturalHeight || el.height);
  if (!iw || !ih) return null;
  return { width: iw, height: ih };
}

// Shape path-building/painting lives in shape-render.js (module-budget).

function imageOverlayLayerOf(id) {
  return imageLayers[id];
}

function drawImageOverlayLayer(id) {
  const layer = imageOverlayLayerOf(id);
  if (!layer || !layer.visible) return;
  const media = imageOverlayNaturalSize(layer);
  if (!media) return;
  const el = layer.imgEl;
  const isVid = el instanceof HTMLVideoElement;
  const iw = media.width;
  const ih = media.height;

  const bass = getBassLevel();
  const isHoveringLayer = _motionHoverPreview?.layerId === id;
  const isLive = isPlaying || getExportElapsedSec() !== null;
  const animT = isHoveringLayer ? _hoverAnimT : (isLive ? getClipAnimT() : 0);
  const loopTimeSec = isHoveringLayer ? _hoverAnimT : (isLive ? getLoopTimeSec() : 0);
  const ar = iw / ih;
  const dw = canvas.width * layer.scale;
  const dh = dw / ar;
  const cx = layer.x * canvas.width;
  // anchorY 'top' means layer.y is the top edge (logo legacy behavior); shift the
  // draw center down by half-height. Default 'center' leaves y as the center.
  const cy = layer.y * canvas.height + (layer.anchorY === 'top' ? dh / 2 : 0);

  const react = layer.motionReact ? layer.motionIntensity / 50 : 0;
  const fx = window.TrackVisEffects;
  const layerEffectiveMotion = isHoveringLayer ? _motionHoverPreview.motion : (layer.motion || 'off');
  const motion = fx ? fx.computePhotoMotion(layerEffectiveMotion, {
    animT, loopTimeSec, driftSpeed: layer.driftSpeed, react, bass,
    canvasW: canvas.width, canvasH: canvas.height,
    maxPanX: dw * 0.12, maxPanY: dh * 0.12,
    photoW: iw, photoH: ih,
  }) : { scale: 1, panX: 0, panY: 0, rotate: 0, skewX: 0, bass };

  // Lottie layers: advance to the frame matching current loop time, then draw the canvas.
  if (layer.isLottie && layer._lottieAnim) {
    const frame = Math.floor((getLoopTimeSec() * (layer._lottieFps || 30)) % (layer._lottieFrames || 60));
    layer._lottieAnim.goToAndStop(frame, true);
  }

  // Video frames go through the GPU shader (falling back to gradeImageToCanvas's
  // pixel path if WebGL2 is unavailable); everything else uses CSS ctx.filter so
  // alpha is never touched by premultiplied-alpha round-tripping.
  let src = el;
  const layerBrightness = layer.brightness ?? 100;
  // No bitmap to grade for a shape — nothing here applies to it.
  const gradeActive = !layer.shape && !layer.isLottie && !isGradeNeutral(layer.contrast, layer.saturation, layer.warmth, layerBrightness) && !_isGifSrc(el);
  if (gradeActive && isVid) {
    const shaded = window.TrackVisGL?.isSupported?.()
      ? window.TrackVisGL.apply(el, 'videoGrade', {
          brightness: layerBrightness / 100, contrast: layer.contrast / 100,
          saturate: layer.saturation / 100, warmth: layer.warmth,
        })
      : null;
    if (shaded) {
      // apply()'s returned canvas is grow-only and its content is often
      // smaller than, and not positioned at (0,0) within, that canvas (see
      // gl-fx.js) — the drawImage below this function relies on src's own
      // intrinsic dimensions, so copy into a correctly-sized private canvas
      // rather than passing the shared one through.
      const { x: gx, y: gy, width: gw, height: gh } = window.TrackVisGL.getLastRect();
      if (!_overlayVideoGradeCopyCanvas) _overlayVideoGradeCopyCanvas = document.createElement('canvas');
      if (_overlayVideoGradeCopyCanvas.width !== gw) _overlayVideoGradeCopyCanvas.width = gw;
      if (_overlayVideoGradeCopyCanvas.height !== gh) _overlayVideoGradeCopyCanvas.height = gh;
      _overlayVideoGradeCopyCanvas.getContext('2d').drawImage(shaded, gx, gy, gw, gh, 0, 0, gw, gh);
      src = _overlayVideoGradeCopyCanvas;
    } else {
      src = gradeImageToCanvas(el, layer.contrast, layer.saturation, layer.warmth, layerBrightness);
    }
  }

  // Intro animation (shared with the logo/photo): applies on the opening only.
  let introProgress = 1;
  let introTf = { dx: 0, dy: 0, scale: 1 };
  if (layer.introAnimate && introAnimStart !== null) {
    introProgress = getLayerIntroProgress(Math.max(0, getIntroStaggerIndex(id)), id);
    introTf = introAnimTransform(introProgress, layer.introAnimStyle || 'fade');
  }

  ctx.save();
  ctx.translate(cx + motion.panX + introTf.dx, cy + motion.panY + introTf.dy);
  if (layer.rotation) ctx.rotate(degToRad(layer.rotation));
  ctx.scale(motion.scale * introTf.scale, motion.scale * introTf.scale);
  if (motion.rotate) ctx.rotate(motion.rotate);
  if (motion.skewX) ctx.transform(1, 0, motion.skewX, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  // Apply grading via CSS filter for non-video sources — never touches alpha channel.
  if (gradeActive && !isVid) {
    const vf = buildVideoGradeFilter(layerBrightness, layer.contrast, layer.saturation, layer.warmth);
    if (vf) ctx.filter = vf;
  }

  const hasBlend = layer.blendMode && layer.blendMode !== 'normal';
  const blendAmt = hasBlend ? (layer.blendOpacity ?? 1) : 0;
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = layer.opacity * introProgress;
  if (layer.bgColor && !layer.isLottie && !layer.shape && !_isGifSrc(el)) {
    ctx.fillStyle = layer.bgColor;
    ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
  }
  // The base pass fades out as Amount rises toward 1, rather than always
  // painting fully opaque — an always-opaque base sat between the blend pass
  // and everything underneath, so the blend mode only ever mixed the layer
  // against ITS OWN base color, never against the artboard beneath it. For a
  // flat-color shape fill that self-blend is close to a no-op for several
  // blend modes (a saturated channel already at 0 or 255 stays put when
  // multiplied or screened with itself) — reported as "blend doesn't work"
  // and "would be nice to blend shapes over other elements," which is
  // exactly what this restores: at Amount=1 there is no opaque base left to
  // block the elements below, so the blend pass composites against them
  // directly. Amount=0 is unchanged — full base, no blend pass at all.
  // While isolated in the GLFX offscreen buffer (_fxSuppressBlend), the blend
  // pass below would mix this layer against an empty buffer instead of the
  // frame beneath — draw fully opaque instead, and drawVisualLayer composites
  // the real blend against the frame once the buffer is shaded and flattened.
  ctx.globalAlpha = layer.opacity * (_fxSuppressBlend ? 1 : (1 - blendAmt)) * introProgress;
  paintImageOverlayContent(ctx, layer, src, dw, dh);
  if (blendAmt > 0 && !_fxSuppressBlend) {
    ctx.globalCompositeOperation = layer.blendMode;
    ctx.globalAlpha = layer.opacity * blendAmt * introProgress;
    paintImageOverlayContent(ctx, layer, src, dw, dh);
  }
  ctx.restore();
}

function hitImageLayer(cx, cy) {
  for (let i = imageLayerIds.length - 1; i >= 0; i--) {
    const id = imageLayerIds[i];
    const layer = imageLayers[id];
    if (!layer || !layer.visible || !layer.imgEl) continue;
    const img = layer.imgEl;
    const isVid = img instanceof HTMLVideoElement;
    const iw = isVid ? img.videoWidth : (img.naturalWidth || img.width);
    const ih = isVid ? img.videoHeight : (img.naturalHeight || img.height);
      if (!iw || !ih) { assetFailures.push(layerId); continue; }
    const dw = canvas.width * layer.scale;
    const dh = dw / (iw / ih);
    const dx = layer.x * canvas.width - dw / 2;
    const dy = layer.y * canvas.height - dh / 2;
    if (cx >= dx && cx <= dx + dw && cy >= dy && cy <= dy + dh) return id;
  }
  return null;
}

function drawTextLayers(ids = layerIds) {
  for (const id of ids) drawTextLayer(id);
}

function drawTextLayer(id) {
  const fx = window.TrackVisEffects;
  const animT = getClipAnimT();
  const bass = getBassLevel();
  const layer = textLayers[id];
  if (!layer || layer.visible === false) return;
  const block = measureLayerTextBlock(layer);
  if (!block) return;

  let progress = 1;
  let transform = { dx: 0, dy: 0, scale: 1 };
  const introIdx = getIntroStaggerIndex(id);
  const isCharAnim = CHAR_ANIM_STYLES.has(layer.introAnimStyle || 'fade-up');
  if (layer.animate && introAnimEnabled && introAnimStart !== null && introIdx >= 0) {
    if (!isCharAnim) {
      const stagger = introIdx;
      progress = getLayerIntroProgress(stagger, id);
      transform = introAnimTransform(progress, layer.introAnimStyle || 'fade-up');
      // Exit fade (set by the animation timing lane) multiplies alpha only —
      // never the transform, since the exit design is a pure fade, not a
      // mirrored slide-out. Gated on isPlaying/isGenerating exactly like
      // getLayerIntroProgress's own idle guard just above — without it, an
      // idle scene with a stale non-null introAnimStart renders the exit as
      // permanently finished (layer gone at rest) instead of respecting the
      // "not playing = full opacity" rule the entrance half already follows.
      if (layer.exitSec != null && (isPlaying || isGenerating || scrubbingIntro)) {
        const nowSec = (getAnimClockMs() - introAnimStart) / 1000;
        progress *= getLayerExitAlpha(nowSec, layer);
      }
    }
    // Per-char anims: progress stays 1, transform stays identity (chars handle their own)
  }

  // Spatial motion (unified with image layers)
  const isHoveringText = _motionHoverPreview?.layerId === id;
  const textMotion = isHoveringText ? _motionHoverPreview.motion : (layer.motion ?? 'off');
  const hoverLoopEffect = isHoveringText ? _motionHoverPreview.loopEffect : null;
  const effectiveLoopEffect = hoverLoopEffect ?? layer.loopEffect;
  if (fx && textMotion !== 'off') {
    const react = layer.motionReact ? (layer.motionIntensity ?? 50) / 50 : 0;
    const hoverT = isHoveringText ? _hoverAnimT : animT;
    const m = fx.computePhotoMotion(textMotion, {
      animT: hoverT, loopTimeSec: isHoveringText ? _hoverAnimT : getLoopTimeSec(), driftSpeed: layer.driftSpeed ?? 1, react, bass,
      canvasW: canvas.width, canvasH: canvas.height,
      maxPanX: canvas.width * 0.04, maxPanY: canvas.height * 0.04,
      photoW: canvas.width, photoH: canvas.height,
    });
    transform = { dx: transform.dx + m.panX, dy: transform.dy + m.panY, scale: transform.scale * m.scale };
  }

  const bounds = getTextLayerBounds(id);
  if (!bounds) return;

  // Per-character animations bypass the standard renderer for the intro period.
  // Loop effects (marquee, blink, etc.) must be applied here — they can't reach
  // the fx.drawTextLayer path below since we return early.
  if (isCharAnim && layer.animate && introAnimEnabled && introAnimStart !== null && introIdx >= 0) {
    const loop = effectiveLoopEffect || 'off';
    const t = isHoveringText ? _hoverAnimT : getLoopTimeSec();
    // Char-anim styles (Split, Typewriter, Scramble, ...) bypass the
    // progress/transform computed above entirely — chars handle their own
    // entrance internally — which also skipped the exit fade above. It has
    // to be re-applied here as a plain alpha multiply on the whole draw
    // instead, since there is no single `progress` value in this path to
    // fold it into. Reported live: a layer using Split never faded out even
    // with a real exit node on its lane.
    // Only while actually playing/exporting — matching getLayerIntroProgress's
    // own `if (!isPlaying && !isGenerating) return 1` guard. Without this, an
    // idle scene with introAnimStart left non-null from a previous session
    // (it is only cleared by stopAudio, not by every code path that can end
    // playback) would compute a real, ever-growing elapsed time against a
    // fixed past instant and render the exit as permanently finished —
    // showing the layer gone at rest, forever, until the next real play.
    let exitAlpha = 1;
    if (layer.exitSec != null && (isPlaying || isGenerating || scrubbingIntro)) {
      const nowSec = (getAnimClockMs() - introAnimStart) / 1000;
      exitAlpha = getLayerExitAlpha(nowSec, layer);
    }
    ctx.save();
    ctx.globalAlpha *= exitAlpha;
    if (loop === 'marquee') {
      const fx = window.TrackVisEffects;
      const gap = canvas.width * 0.12;
      const totalW = block.w + gap;
      const speed = fx ? fx.normalizeMarqueeSpeed(layer.marqueeSpeed, 100) / 100 : 1;
      const pxPerSec = canvas.width * 0.16 * speed;
      const scroll = (t * pxPerSec) % totalW;
      const copies = Math.ceil((canvas.width * 2) / Math.max(totalW, 1)) + 2;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, canvas.width, canvas.height);
      ctx.clip();
      for (let c = -1; c < copies; c++) {
        ctx.save();
        ctx.translate(c * totalW - scroll, 0);
        drawTextLayerPerChar(id, layer, bounds, transform);
        ctx.restore();
      }
      ctx.restore();
    } else if (loop === 'blink') {
      if (Math.floor(t * 2.2) % 2 === 0) drawTextLayerPerChar(id, layer, bounds, transform);
    } else if (loop === 'shake') {
      const shakeTransform = bass > 0.55
        ? { ...transform,
            dx: transform.dx + (Math.random() - 0.5) * canvas.width * 0.012 * ((layer.shakeIntensity ?? 50) / 50),
            dy: transform.dy + (Math.random() - 0.5) * canvas.width * 0.004 * ((layer.shakeIntensity ?? 50) / 50) }
        : transform;
      drawTextLayerPerChar(id, layer, bounds, shakeTransform);
    } else if (loop === 'breathe') {
      const breatheScale = 1 + Math.sin(t * 1.85 * ((layer.breatheSpeed ?? 50) / 50)) * 0.12;
      drawTextLayerPerChar(id, layer, bounds, { ...transform, scale: transform.scale * breatheScale });
    } else {
      drawTextLayerPerChar(id, layer, bounds, transform);
    }
    ctx.restore();
    return;
  }

  const layerAlignMode = layer.align ?? textAlignMode;
  const drawLoopTimeSec = isHoveringText ? _hoverAnimT : getLoopTimeSec();
  const layerForDraw = effectiveLoopEffect && effectiveLoopEffect !== layer.loopEffect
    ? { ...layer, loopEffect: effectiveLoopEffect } : layer;
  if (fx) {
    fx.drawTextLayer(ctx, {
      block, bounds, transform, progress, layer: layerForDraw, textAlignMode: layerAlignMode, textShadowEnabled: layer.shadow ?? 0,
      canvasW: canvas.width, layerFontCss, animT, loopTimeSec: drawLoopTimeSec, bass, degToRad,
      fontSize: layerFontSize(layer),
    });
  } else {
    ctx.save();
    ctx.globalAlpha = progress;
    ctx.textAlign = layerAlignMode;
    ctx.textBaseline = 'top';
    ctx.font = layerFontCss(layer);
    ctx.fillStyle = layer.color;
    // Rotate around the text block's own center, not the raw anchor point --
    // see the matching comment in visual-effects.js's drawTextLayer for why.
    const centerOffsetX = layerAlignMode === 'center' ? 0 : layerAlignMode === 'right' ? -block.w / 2 : block.w / 2;
    const centerOffsetY = block.h * (0.5 + (block.topInsetFrac || 0));
    ctx.translate(bounds.ax + transform.dx, bounds.ay + transform.dy);
    ctx.translate(centerOffsetX, centerOffsetY);
    ctx.rotate(degToRad(layer.rotation || 0));
    ctx.translate(-centerOffsetX, -centerOffsetY);
    ctx.scale(transform.scale, transform.scale);
    block.lines.forEach((line, i) => ctx.fillText(line, 0, i * block.lineH));
    ctx.restore();
  }
}

function getWaveBounds(wx, wy, totalW) {
  const h = effectiveWaveHeight(totalW);
  let top = wy - h;
  let height = h;

  if (waveStyle === 'mirror' || waveStyle === 'ridge' || waveStyle === 'orb' || waveStyle === 'comb') {
    top = wy - h;
    height = h * 2;
  } else if (waveStyle === 'line' || waveStyle === 'fill' || waveStyle === 'blob') {
    top = wy - h * 0.5;
  }

  return {
    x: wx - totalW / 2 - 12,
    y: top - 12,
    w: totalW + 24,
    h: height + 24,
  };
}

function waveWidthPx() { return Math.min(waveSize * WAVE_REF, canvas.width); }

function effectiveWaveHeight(totalW) {
  const tall = TALL_STYLES.has(waveStyle) || CENTRED_EXTRA_STYLES.has(waveStyle);
  return Math.min(waveHeight, canvas.height * (tall ? 0.34 : 0.24));
}

function drawWaveform() {
  if (!waveVisible) return;
  const wx = waveX * canvas.width;
  const wy = waveY * canvas.height;
  const totalW = waveWidthPx();
  drawWaveH = effectiveWaveHeight(totalW);

  _waveDrawAlpha = waveOpacity * getWaveIntroProgress();
  ctx.save();
  ctx.globalAlpha = _waveDrawAlpha;
  if (waveGlow > 0) {
    ctx.shadowColor = waveColor;
    ctx.shadowBlur = waveGlow;
  }

  // A table, not fourteen ifs. The functions themselves live in
  // wave-styles.js — see that file for why they take an explicit params
  // object instead of reading these as globals.
  WAVE_STYLES[waveStyle]?.(ctx, { wx, wy, totalW, drawH: drawWaveH, color: waveColor,
    alpha: _waveDrawAlpha, band: getFreqBand, sample: getSample });
  const extra = EXTRA_WAVE_STYLES[waveStyle];
  if (extra) extra({ ctx, wx, wy, totalW, drawH: drawWaveH, color: waveColor,
    count: getWaveCount(EXTRA_STYLE_BASE[waveStyle]), band: getFreqBand,
    t: getLoopTimeSec(), state: (_waveExtraState[waveStyle] ||= {}) });

  ctx.restore();
}

function getWaveCount(base) {
  // Constant density — see wave-density.js.
  _lastWaveCount = waveCount(base, waveWidthPx(), drawWaveH);
  return _lastWaveCount;
}

function getFreqBand(idx, total) {
  if (!isAudioReactive()) {
    return 0.12 + 0.1 * Math.sin(Date.now() * 0.0012 + idx * 0.55);
  }
  const binCount = freqData.length;
  const minBin = 2;
  const maxBin = binCount - 1;
  const t0 = idx / total;
  const t1 = (idx + 1) / total;
  const b0 = Math.floor(minBin * Math.pow(maxBin / minBin, t0));
  const b1 = Math.max(b0, Math.floor(minBin * Math.pow(maxBin / minBin, t1)));
  let sum = 0;
  let count = 0;
  for (let b = b0; b <= b1 && b < binCount; b++) {
    sum += freqData[b];
    count++;
  }
  return (count ? sum / count : freqData[b0]) / 255;
}

function getSample(idx, total) {
  if (!isAudioReactive()) {
    return Math.sin(Date.now() * 0.001 + idx * 0.05) * 0.18;
  }
  return (timeData[Math.floor((idx / total) * timeData.length)] / 128) - 1;
}

const ratioMap = {
  square:   { cls: 'r-square',   w: 1080, h: 1080 },
  portrait: { cls: 'r-portrait', w: 1080, h: 1350 },
  story:    { cls: 'r-story',    w: 1080, h: 1920 },
};
let currentRatio = 'story';   // 9:16 — rationale in settings-snapshot.js

// ── Per-format (per aspect ratio) layout ────────────────────────────────
// Each aspect ratio keeps its own copy of the fields below, so moving or
// resizing something in 9:16 doesn't disturb how it sits in 1:1. Anything NOT
// listed here is shared across all three formats — text content, font, color,
// bold/italic, line height, alignment, effects.
//
// Driven off one field list per layer type rather than the hand-written
// property-by-property copy this used to be. That old version listed only
// { x, y, size } for text and nothing at all for secondary photo layers or
// image overlays, so rotation, box width, and every non-primary layer's
// position silently leaked across formats — confirmed by setting distinctive
// values in one ratio and reading them back after a round trip. A hand-
// maintained list is also exactly the wrong shape for a codebase that keeps
// gaining layer types (image overlays became movable only recently; shapes
// are next), because each new type has to remember to add itself here.
const RATIO_LAYOUT_FIELDS = {
  text: ['x', 'y', 'size', 'rotation', 'wrapWidth'],
  // frame/content are the real placement now; the legacy five are kept so a
  // layout captured by this build is still readable by an older one.
  // frame + content ARE the placement now; the legacy five are gone.
  photo: ['frame', 'content', 'rotation'],
  image: ['x', 'y', 'scale', 'rotation'],
};

function ratioLayoutTypeOf(id) {
  if (isTextLayer(id)) return 'text';
  if (isPhotoLayer(id)) return 'photo';
  if (isImageLayer(id)) return 'image';
  return null;
}

function ratioLayoutLayerOf(id) {
  return textLayers[id] || photoLayers[id] || imageLayers[id];
}

function ratioLayoutIds() {
  return [...photoLayerIds, ...imageLayerIds, ...layerIds];
}

function captureRatioLayout(ratio) {
  const layers = {};
  for (const id of ratioLayoutIds()) {
    const type = ratioLayoutTypeOf(id);
    const layer = ratioLayoutLayerOf(id);
    if (!type || !layer) continue;
    const snap = {};
    for (const f of RATIO_LAYOUT_FIELDS[type]) {
      if (layer[f] === undefined) continue;
      // Deep-copy: frame and content are objects, and a shallow copy would
      // alias one layer's placement across every ratio's stored layout, so
      // editing in 9:16 would silently rewrite the 1:1 layout too.
      snap[f] = (layer[f] && typeof layer[f] === 'object') ? { ...layer[f] } : layer[f];
    }
    layers[id] = snap;
  }
  ratioLayouts[ratio] = {
    waveX, waveY, waveSize, waveHeight,
    // The primary photo's geometry in the flat legacy slot shape, read from the
    // layer. (The per-layer `layers` loop below carries the same values; both
    // are written so older builds can still read these slots.)
    layers,
  };
}

function applyRatioLayout(ratio, fromHeight) {
  const l = ratioLayouts[ratio];
  if (!l) {
    // First visit to this ratio — nothing captured for it yet. Every layer
    // just keeps its current geometry (the comment on the `layers` loop below
    // explains why that's right for x/y/frame/scale), but text `size` is the
    // one field that's an absolute pixel value rather than a fraction of the
    // canvas. All three ratios share the same 1080px WIDTH — only height
    // differs (1080/1350/1920) — so a size tuned for 9:16 carried raw onto
    // 1:1's much shorter canvas reads hugely oversized. Scale it by the
    // height ratio as a starting point; the moment this ratio is next
    // captured (leaving it while saveCurrent is true), its own explicit size
    // is what gets stored from then on and this never runs again for it.
    if (fromHeight > 0) {
      const toHeight = ratioMap[ratio].h;
      const scale = toHeight / fromHeight;
      if (scale !== 1) {
        for (const id of layerIds) {
          const layer = textLayers[id];
          if (layer && typeof layer.size === 'number') layer.size *= scale;
        }
        for (const id of layerIds) {
          const sizeInput = document.getElementById(`${id}Size`);
          if (sizeInput && textLayers[id]) sizeInput.value = textLayers[id].size;
        }
        kickRender();
      }
    }
    return;
  }
  waveX = l.waveX ?? waveX;
  waveY = l.waveY ?? waveY;
  waveSize = l.waveSize ?? waveSize;
  waveHeight = l.waveHeight ?? waveHeight;
  // The primary photo's per-ratio geometry goes onto the LAYER. These flat
  // fields are the legacy snapshot shape (the `l.layers` loop below carries the
  // same values for every layer type); applying them to the layer keeps old
  // stored ratio slots working without writing globals nothing reads.
  const P = photoLayers.photo;
  if (P) {
  }

  // A legacy per-ratio snapshot could also carry flat logoX/logoY/logoWidth/
  // logoRotation. They are no longer read: the logo they described has been
  // migrated to a generic image layer with a NEW id, and nothing in the stored
  // snapshot can say which one — so there is no layer to apply them to. The
  // migrated layer keeps its base position and picks up its own per-ratio slot
  // from the first capture after this load.
  if (l.textLayers) {
    for (const [id, snap] of Object.entries(l.textLayers)) {
      const layer = textLayers[id];
      if (!layer) continue;
      for (const f of ['x', 'y', 'size']) if (snap[f] != null) layer[f] = snap[f];
    }
  }

  if (l.layers) {
    for (const [id, snap] of Object.entries(l.layers)) {
      const type = ratioLayoutTypeOf(id);
      const layer = ratioLayoutLayerOf(id);
      // A layer present in this snapshot but gone from the scene (deleted
      // while another ratio was active) is simply skipped. The reverse — a
      // layer with no entry in this ratio's snapshot, because it was added
      // later — keeps its current geometry rather than being reset to a
      // default it never had.
      if (!type || !layer) continue;
      for (const f of RATIO_LAYOUT_FIELDS[type]) {
        if (snap[f] === undefined) continue;
        // Deep-copy on the way out too, so the stored layout cannot be mutated
        // by a later edit to the live layer.
        layer[f] = (snap[f] && typeof snap[f] === 'object') ? { ...snap[f] } : snap[f];
      }
      // The primary photo renders from module-level globals, not from
      // photoLayers.photo (see the syncPrimaryPhotoGlobals comment on the
      // overlay deps). Its globals are restored from the snapshot's own
      // imgFocus*/imgCoverZoom/imgInsetScale fields above; imgRotation has no
      // global counterpart in that block, so mirror it here or a rotated
      // background reverts on every format switch.
      // (imgRotation used to need a manual global mirror here; the layer is
      // authoritative now, so the generic field loop above already covers it.)
    }
  }

  syncPrimaryPhotoGlobalsFromLayer();

  const sizeSlider = document.getElementById('sizeSlider');
  if (sizeSlider) sizeSlider.value = waveSize;
  const heightSlider = document.getElementById('heightSlider');
  if (heightSlider) heightSlider.value = waveHeight;
  for (const id of layerIds) {
    const sizeInput = document.getElementById(`${id}Size`);
    if (sizeInput && textLayers[id]) sizeInput.value = textLayers[id].size;
  }
  kickRender();
}

function applyRatio(ratio, { saveCurrent = true } = {}) {
  const fromHeight = ratioMap[currentRatio].h;
  if (saveCurrent) captureRatioLayout(currentRatio);
  currentRatio = ratio;
  const { cls, w, h } = ratioMap[ratio];
  stageWrap.className = 'stage-wrap ' + cls;
  canvas.width  = w;
  canvas.height = h;
  if (saveCurrent) applyRatioLayout(ratio, fromHeight);
  // The artboard's dimensions just changed, so a fixed zoom resolves to a
  // different pixel size and "fit" resolves to a different scale.
  applyZoom();
  onFrameGeometryChanged();
}

// ── Artboard zoom ───────────────────────────────────────────────────────
// Implemented as pure CSS sizing of #stageWrap, NOT via Fabric's
// viewportTransform. Both canvases are already `width:100%/height:100%` of
// that wrapper, and the overlay derives every on-screen measurement from
// getCssScale() (wrap width / artboard width) — so resizing the wrapper makes
// handle sizes, border widths, the rotate-handle offset, the snap threshold
// and the floating toolbar all follow automatically. Driving
// viewportTransform instead would mean re-deriving each of those against a
// second, independent scale factor, plus invalidating Fabric's cached screen
// coords on every zoom step.
//
// null means "fit to window" — the CSS max-width/max-height rules handle it,
// and it stays responsive to window resizes for free.
let zoomLevel = null;
const ZOOM_MIN = 0.1;
const ZOOM_STEP = 0.1;

// The size #stageWrap takes at "fit", mirroring what the CSS
// (aspect-ratio + max-width/max-height:100%) resolves to. Measured from the
// host's content box so padding is excluded.
function stageFitSize() {
  const host = document.getElementById('previewStage');
  if (!host) return null;
  const cs = getComputedStyle(host);
  // Subtract the WRAP's margins as well as the host's padding. The artboard's
  // vertical breathing room lives on .stage-wrap as a margin (a scroll
  // container's padding-bottom does not hold overflowing content off its far
  // edge), and a margin still occupies space that fit has to leave free —
  // otherwise Fit sizes to the full height, the margin pushes it over, and the
  // artboard overflows at EVERY zoom level. Read from the element so the two
  // can never drift apart the way padding and this calculation just did.
  const wrapEl = document.getElementById('stageWrap');
  const ws = wrapEl ? getComputedStyle(wrapEl) : null;
  const mX = ws ? parseFloat(ws.marginLeft) + parseFloat(ws.marginRight) : 0;
  const mY = ws ? parseFloat(ws.marginTop) + parseFloat(ws.marginBottom) : 0;
  const availW = host.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - mX;
  const availH = host.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - mY;
  if (!(availW > 0) || !(availH > 0)) return null;
  const ar = canvas.width / canvas.height;
  let w = availW;
  let h = w / ar;
  if (h > availH) { h = availH; w = h * ar; }
  return { w, h };
}

// What "fit" currently works out to as a multiplier, so the HUD can show a
// real percentage rather than the word Fit, and so a zoom step starts from
// wherever the user actually is.
function currentZoomFactor() {
  if (zoomLevel != null) return zoomLevel;
  const fit = stageFitSize();
  return fit ? fit.w / canvas.width : 1;
}

// Fit is the MAXIMUM zoom, not a midpoint — you can zoom out to see elements
// bleeding off the artboard, never in past the whole artboard being visible.
//
// That is a deliberate scope cut, and it removes a feature rather than adding
// one: with the artboard never larger than its pane, #previewStage can never
// overflow, so there is nothing to scroll and no need for a hand tool. The
// space-to-pan gesture, middle-button pan, and the scroll-correction half of
// wheel zoom all existed only to move a zoomed-in artboard around, and all
// three are gone with it. Zoom-to-cursor is likewise meaningless here: with no
// overflow the artboard stays centred in the pane at every zoom level.
//
// Derived, not a constant: "fit" depends on the pane size and the current
// aspect ratio, so it moves on window resize and on ratio change.
function maxZoomFactor() {
  const fit = stageFitSize();
  return fit ? fit.w / canvas.width : 1;
}

function applyZoom() {
  const wrap = document.getElementById('stageWrap');
  if (!wrap) return;
  // Re-assert the fit ceiling. This runs on window resize and on ratio change,
  // either of which can shrink fit below a zoom level that was legal when it
  // was chosen — shrinking the window would otherwise leave the artboard
  // bigger than its pane and reintroduce the overflow the cap exists to avoid.
  // Mutated directly rather than via setZoom() to avoid recursing back here.
  if (zoomLevel != null && zoomLevel >= maxZoomFactor() - 1e-6) zoomLevel = null;
  if (zoomLevel == null) {
    // Fit used to be left to CSS (aspect-ratio + max-width/max-height:100%),
    // but that only constrains while .stage-wrap is `overflow: hidden` — the
    // hidden overflow makes it a scroll container, so the percentage resolves
    // against the grid area. The overlay now deliberately draws OUTSIDE the
    // wrap (bleed), which needs `overflow: visible`, and at that point the
    // grid track sizes to the overflowing content and `max-height: 100%`
    // stops constraining anything: the artboard rendered at full 1080x1920
    // inside a 1039px-tall pane. Computing the fit size explicitly removes
    // the dependency entirely and makes it deterministic.
    const fit = stageFitSize();
    if (!fit) return;
    wrap.style.width = `${fit.w}px`;
    wrap.style.height = `${fit.h}px`;
  } else {
    const fit = stageFitSize();
    if (!fit) return;
    // Zoom is expressed against the ARTBOARD's own pixels, not against the fit
    // size, so 100% means one artboard px per CSS px regardless of how big the
    // window happens to be.
    wrap.style.width = `${canvas.width * zoomLevel}px`;
    wrap.style.height = `${canvas.height * zoomLevel}px`;
  }
  // Publish the artboard's scale RELATIVE TO FIT, for DOM overlays parented to
  // the wrap. The canvases scale for free (width/height 100% of the wrap), but
  // the empty-state drop hint is real DOM at fixed pixel sizes: at 15% zoom it
  // stayed full size while the artboard shrank around it, and its text rendered
  // outside the frame.
  //
  // Relative to fit, not the absolute zoom, because the hint is UI rather than
  // artboard content — it is authored to fill the artboard AT FIT, which is the
  // size it is normally seen at. Using the absolute factor made it ~44% and
  // unreadable in the common case. This way it is full size at Fit, shrinks
  // only as you zoom further out, and grows if you zoom in.
  const fitFactor = maxZoomFactor();
  wrap.style.setProperty('--tv-stage-scale', String(fitFactor > 0 ? currentZoomFactor() / fitFactor : 1));
  syncZoomUI();
  // Nothing about the scene moved — only its on-screen scale — so this is the
  // light path, not onFrameGeometryChanged().
  onViewportScaleChanged();
}

function syncZoomUI() {
  const label = document.getElementById('zoomLevel');
  if (label) {
    label.textContent = zoomLevel == null ? 'Fit' : `${Math.round(zoomLevel * 100)}%`;
    label.title = zoomLevel == null ? 'Fit to window' : 'Click to fit to window';
  }
  const f = currentZoomFactor();
  const outBtn = document.getElementById('zoomOutBtn');
  const inBtn = document.getElementById('zoomInBtn');
  if (outBtn) outBtn.disabled = f <= ZOOM_MIN + 1e-6;
  // Fit is the ceiling, so zoom-in is spent exactly when we are at fit.
  if (inBtn) inBtn.disabled = zoomLevel == null;
}

function setZoom(next) {
  if (next == null) { zoomLevel = null; applyZoom(); return; }
  const max = maxZoomFactor();
  // Landing at or above fit collapses to real fit (null) rather than pinning a
  // number equal to it. Two reasons: the label reads "Fit" instead of an
  // arbitrary "55.9%", and null is the branch in applyZoom that keeps tracking
  // window resizes — a numeric zoom frozen at today's fit would stop matching
  // the pane the moment the window changed size.
  zoomLevel = next >= max - 1e-6 ? null : Math.max(ZOOM_MIN, next);
  applyZoom();
}

// Steps to the next/previous multiple of 10%, rather than through a table of
// preset stops. A table meant the gap between stops grew with the zoom level
// (50% -> 25% in one click), which is far too coarse to frame a shot with.
// Snapping to the boundary rather than adding a flat 10% also means stepping
// up from an odd starting point — "Fit" is whatever the window makes it, e.g.
// 55.9% — lands on a round 60%, not 65.9%.
function stepZoom(dir) {
  const f = currentZoomFactor();
  const steps = f / ZOOM_STEP;
  const next = dir > 0
    ? (Math.floor(steps + 1e-6) + 1) * ZOOM_STEP
    : (Math.ceil(steps - 1e-6) - 1) * ZOOM_STEP;
  // Binary floating point makes 0.5 + 0.1 land on 0.6000000000000001, which
  // would render as a 60.00000000000001% label without this.
  setZoom(Math.round(next * 100) / 100);
}


// Zoom about a screen point, keeping whatever is under the cursor under the
// Wheel zoom. This fixes the old handler multiplying by a flat 1.12 per wheel
// EVENT, which a trackpad fires dozens of times a second — so a small
// two-finger gesture rocketed across the whole range.
//
// There is no cursor anchoring, and none is possible or needed: fit is the
// maximum zoom (see maxZoomFactor), so the artboard is never larger than its
// pane, never scrolls, and stays centred at every zoom level. The previous
// version corrected pane.scrollLeft/Top to hold the point under the cursor
// still; with the fit cap those are always 0 and the correction is a no-op.
//
// The step is exponential in the wheel delta, which makes it proportional to
// how hard the gesture actually was and identical in feel for a trackpad
// (delta ~1-10 per event) and a mouse notch (delta ~100). Clamped so one
// enormous delta — some mice report 500+ — can't jump the whole range.
const ZOOM_WHEEL_SENSITIVITY = 0.0015;
const ZOOM_WHEEL_MAX_STEP = 1.25;

function zoomByWheel(deltaY) {
  let factor = Math.exp(-deltaY * ZOOM_WHEEL_SENSITIVITY);
  factor = Math.max(1 / ZOOM_WHEEL_MAX_STEP, Math.min(ZOOM_WHEEL_MAX_STEP, factor));
  setZoom(currentZoomFactor() * factor);
}

function initZoomControls() {
  document.getElementById('zoomInBtn')?.addEventListener('click', () => stepZoom(1));
  document.getElementById('zoomOutBtn')?.addEventListener('click', () => stepZoom(-1));
  const label = document.getElementById('zoomLevel');
  label?.addEventListener('click', () => setZoom(null));
  label?.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setZoom(null); }
  });
  // The wheel listener goes on the whole column, not the pane: the selection
  // overlay is stacked above the pane, so a wheel event over the artboard never
  // reaches the pane itself.
  //
  // Only the zoom gesture is handled. There is no plain-wheel scroll branch any
  // more — the artboard can never exceed its pane (fit is the maximum zoom), so
  // there is nothing to scroll, and forwarding deltas to a non-scrolling
  // container did nothing but swallow the page's own wheel behaviour.
  const col = document.querySelector('.preview-col');
  col?.addEventListener('wheel', e => {
    // Ctrl/Cmd + wheel is the near-universal zoom gesture, and it is also what
    // a trackpad pinch arrives as.
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoomByWheel(e.deltaY);
    }
  }, { passive: false });
  // Fit is an explicitly computed pixel size rather than something CSS
  // re-resolves, so it has to be recomputed on resize — and applyZoom also
  // re-asserts the fit ceiling against the new pane size.
  window.addEventListener('resize', applyZoom);
  // A window resize is not the only thing that changes the space available to
  // the artboard: the transport strip grows and shrinks on its own (waveform
  // height, the time readout appearing), and Fit was computed once at load
  // against whatever the pane measured THEN. When the strip settled taller,
  // the artboard stayed at its old fit size and overflowed — which is why the
  // gap below it never appeared no matter how the spacing was authored.
  // Observing the pane itself covers every cause, including ones not yet
  // invented.
  if (typeof ResizeObserver !== 'undefined') {
    const stageHost = document.getElementById('previewStage');
    if (stageHost) new ResizeObserver(() => applyZoom()).observe(stageHost);
  }
  syncZoomUI();
}

const RATIO_LABELS = { square: '1:1', portrait: '4:5', story: '9:16', wide: '16:9' };
document.querySelectorAll('[data-ratio]').forEach(b => {
  b.addEventListener('click', () => {
    applyRatio(b.dataset.ratio);
    document.querySelectorAll('[data-ratio]').forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    saveSettings();
  });
});

document.getElementById('waveStyleSelect').addEventListener('change', e => {
  waveStyle = e.target.value;
  syncWaveUI();
  saveSettings();
});

/**
 * Pick a waveform style from the rail's Waveform library, same contract as
 * addTextLayer: one call does everything — applies the pick, turns the wave
 * on (picking a style is "I want this," same as text presets showing on the
 * artboard at once rather than adding an empty layer), and — the FIRST time,
 * when the wave wasn't already on the artboard — switches to the layer's own
 * settings so the result and its controls are both visible immediately, not
 * a separate click away.
 *
 * Only the first time: this is the ONLY caller of applyWaveStyle, so every
 * click in the library grid used to force this switch, which meant clicking
 * a second style closed the very grid the click came from — you could never
 * click through several styles and watch the artboard change, the exact
 * point of browsing a style library. Once the wave already exists, later
 * picks stay in the grid; the user can still click the wave layer itself to
 * reach its settings, same as any other layer.
 */
function applyWaveStyle(styleId) {
  if (!(styleId in WAVE_STYLES) && !(styleId in EXTRA_WAVE_STYLES)) return;
  const wasVisible = waveVisible;
  waveStyle = styleId;
  waveVisible = true;
  const select = document.getElementById('waveStyleSelect');
  if (select) select.value = styleId;
  syncWaveUI();
  saveSettings();
  kickRender();
  if (!wasVisible) window.__tvDesktopEditor?.selectLayerTab?.('wave');
}

document.addEventListener('click', e => {
  const btn = e.target.closest('[data-open-color-picker]');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const kind = btn.dataset.openColorPicker;
  if (kind === 'bg') {
    openGlobalColorPicker({ type: 'bg' }, bgColor, btn);
  } else if (kind === 'wave') {
    openGlobalColorPicker({ type: 'wave' }, waveColor, btn);
  } else if (kind.startsWith('layer:')) {
    const id = kind.slice(6);
    if (textLayers[id]) {
      openGlobalColorPicker({ type: 'layer', id }, textLayers[id].color, btn);
    }
  } else if (kind.startsWith('textStroke:') || kind.startsWith('textBg:')) {
    const id = kind.slice(kind.indexOf(':') + 1);
    const field = kind.startsWith('textStroke:') ? 'strokeColor' : 'bgColor';
    if (textLayers[id]) openGlobalColorPicker({ type: 'textDeco', id, field }, textLayers[id][field], btn);
  } else if (kind.startsWith('icon:') && photoLayers[kind.slice(5)]?.iconFile) {
    const id = kind.slice(5);
    openGlobalColorPicker({ type: 'icon', id }, photoLayers[id].iconColor, btn);
  } else if (kind.startsWith('shapeFill:') && imageLayers[kind.slice(10)]?.shape) {
    const id = kind.slice(10);
    openGlobalColorPicker({ type: 'shapeFill', id }, imageLayers[id].shape.fill, btn);
  } else if (kind.startsWith('imageBg:') && imageLayers[kind.slice(8)]) {
    const id = kind.slice(8);
    openGlobalColorPicker({ type: 'imageBg', id }, imageLayers[id].bgColor || '#ffffff', btn);
  } else if (kind.startsWith('shapeStroke:') && imageLayers[kind.slice(12)]?.shape) {
    const id = kind.slice(12);
    const shape = imageLayers[id].shape;
    openGlobalColorPicker({ type: 'shapeStroke', id }, shape.stroke === 'none' ? '#000000' : shape.stroke, btn);
  }
});

const globalColorPicker = document.getElementById('globalColorPicker');
globalColorPicker.addEventListener('input', e => applyGlobalColor(e.target.value));
globalColorPicker.addEventListener('change', () => { colorPickerTarget = null; colorPickerOpenAnchor = null; });
globalColorPicker.addEventListener('blur', () => { colorPickerOpenAnchor = null; });
globalColorPicker.addEventListener('mousedown', e => e.stopPropagation());
globalColorPicker.addEventListener('pointerdown', e => e.stopPropagation());

document.querySelectorAll('[data-apply-last-color]').forEach(sw => {
  sw.addEventListener('click', () => {
    const target = sw.dataset.applyLastColor;
    if (target === 'wave') {
      waveColor = normalizeHex(lastColor);
      updateWaveColorSwatches();
      saveSettings();
      return;
    }
    if (target === 'bg') {
      bgColor = normalizeHex(lastColor);
      updateBgSwatches();
      saveSettings();
      return;
    }
    if (!textLayers[target]) return;
    textLayers[target].color = normalizeHex(lastColor);
    updateLayerColorSwatches(target);
    saveSettings();
  });
});

// Exposed on __tvApp, so they are API rather than dead code — which is how
// they survived writing ONLY the module global. That was already a latent bug:
// once the draw path moved to the layer (slices 4a-4c) a caller could set
// exposure here and see nothing happen. They go through setPrimary now, which
// writes the layer and mirrors out to the globals.
function setImgExposure(v)   { setPrimary('exposure', v); }
function setImgBrightness(v) { setPrimary('brightness', v); }
function setImgContrast(v)   { setPrimary('contrast', v); }
function setImgSaturation(v) { setPrimary('saturation', v); }
function setImgWarmth(v)     { setPrimary('warmth', v); }

function setImgMotionMode(v) {
  const motion = window.TrackVisEffects?.normalizeImgMotion(v, 'off') ?? v;
  if (photoLayers.photo) photoLayers.photo.motion = motion;
  syncPrimaryPhotoGlobalsFromLayer();
  const sel = document.getElementById('photoMotionSelect');
  if (sel) sel.value = motion;
  const driftRow = document.getElementById('photoDriftSpeedRow');
  if (driftRow) driftRow.style.display = motion === 'drift' ? '' : 'none';
  buildMotionCardGrid(document.getElementById('photoMotionCardGrid'), getVisibleMotionOptions(), motion);
  saveSettings();
}
function setImgTextureMode(v) {
  const texture = window.TrackVisEffects?.normalizeImgTexture(v, 'off') ?? v;
  if (photoLayers.photo) { photoLayers.photo.texture = texture; photoLayers.photo._tornEdgeCache = null; photoLayers.photo._gradeCache = { key: '', canvas: null }; }
  syncPrimaryPhotoGlobalsFromLayer();
  invalidateTornEdgeCache();
  window.TrackVisEffects?.invalidatePhotoFxCache?.();
  const sel = document.getElementById('photoTextureSelect');
  const gridEffect = texture === 'grunge' ? 'tornEdges' : (photoLayers.photo?.fx?.effect ?? 'off');
  if (sel) sel.value = gridEffect;
  buildMotionCardGrid(document.getElementById('photoFxCardGrid'), PHOTO_FX_OPTIONS, gridEffect);
  syncPhotoLayerUI('photo');
  saveSettings();
}
const SPATIAL_MOTION_SET = new Set(['pulse', 'drift', 'bounce', 'tilt', 'wobble']);
const HIDDEN_SPATIAL = new Set(['drift', 'tilt', 'wobble']); // hidden until they're polished
const TEXT_FX_SET = new Set(['glow', 'marquee', 'blink', 'shake', 'breathe']);

const UNIFIED_TEXT_MOTION_OPTIONS = [
  { value: 'off',     label: 'Off',     group: 'spatial' },
  { value: 'pulse',   label: 'Pulse',   group: 'spatial' },
  { value: 'drift',   label: 'Drift',   group: 'spatial' },
  { value: 'bounce',  label: 'Bounce',  group: 'spatial' },
  { value: 'tilt',    label: '3D tilt', group: 'spatial' },
  { value: 'wobble',  label: 'Wobble',  group: 'spatial' },
  { value: 'glow',    label: 'Glow',    group: 'fx' },
  { value: 'marquee', label: 'Marquee', group: 'fx' },
  { value: 'blink',   label: 'Blink',   group: 'fx' },
  { value: 'shake',   label: 'Shake',   group: 'fx' },
  { value: 'breathe', label: 'Breathe', group: 'fx' },
];

const INTRO_ANIM_OPTIONS = [
  { value: 'fade',        label: 'Fade' },
  { value: 'fade-up',     label: 'Fade up' },
  { value: 'fade-down',   label: 'Fade down' },
  { value: 'slide-left',  label: 'Slide left' },
  { value: 'slide-right', label: 'Slide right' },
  { value: 'zoom',        label: 'Zoom' },
];
const TEXT_INTRO_ANIM_OPTIONS = [
  ...INTRO_ANIM_OPTIONS,
  { value: 'rise',        label: 'Rise' },
  { value: 'typewriter',  label: 'Typewriter' },
  { value: 'bounce',      label: 'Bounce' },
  { value: 'burst',       label: 'Burst' },
  { value: 'roll',        label: 'Roll' },
  { value: 'split',       label: 'Split' },
  { value: 'skate',       label: 'Skate' },
  { value: 'scramble',    label: 'Scramble' },
];

const TEXT_FX_OPTIONS = [
  { value: 'off',     label: 'Off' },
  { value: 'glow',    label: 'Glow' },
  { value: 'marquee', label: 'Marquee' },
  { value: 'blink',   label: 'Blink' },
  { value: 'shake',   label: 'Shake' },
  { value: 'breathe', label: 'Breathe' },
];

function getTextFxValue(id) {
  const layer = textLayers[id];
  return layer?.loopEffect ?? 'off';
}

function setTextLayerFx(id, value) {
  const layer = textLayers[id];
  if (!layer) return;
  layer.loopEffect = TEXT_FX_SET.has(value) ? value : 'off';
  layer.motion = 'off';
  const loopSel = document.getElementById(`${id}Loop`);
  if (loopSel) loopSel.value = layer.loopEffect;
  syncTextMotionUI(id);
  saveSettings();
  kickRender();
}

// Keep setTextLayerMotion for backward compat with any code that calls it
function setTextLayerMotion(id, value) { setTextLayerFx(id, value); }

function syncTextMotionUI(id) {
  const loopEffect = textLayers[id]?.loopEffect ?? 'off';
  const grid = document.getElementById(`${id}FxCardGrid`);
  if (grid) grid.querySelectorAll('.motion-card').forEach(c => c.classList.toggle('active', c.dataset.value === loopEffect));
  ['Marquee','Breathe','Shake','Glow'].forEach(n => {
    const el = document.getElementById(`${id}${n}Row`);
    if (el) el.hidden = loopEffect !== n.toLowerCase();
  });
  syncCharAnimControlsUI(id);
}

function syncCharAnimControlsUI(id) {
  const controls = document.getElementById(`${id}CharAnimControls`);
  if (!controls) return;
  const layerStyle = textLayers[id]?.introAnimStyle || 'fade-up';
  const isChar = CHAR_ANIM_STYLES.has(layerStyle);
  controls.hidden = !isChar;
  // Background only reads correctly against a whole-block entrance — see
  // setBackgroundAvailable's own comment for why. Runs for every style
  // change, char or not, so switching back to Fade/Slide/Zoom restores it.
  setTextBgAvailable(id, !isChar);
  if (!isChar) return;
  // Show/hide split row (chars-only anims can't switch)
  const splitRow = document.getElementById(`${id}SplitRow`);
  if (splitRow) splitRow.hidden = CHARS_ONLY_ANIMS.has(layerStyle);
  // Sync split buttons
  controls.querySelectorAll('[data-char-split]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.charSplit === introCharSplit);
  });
  // Sync speed/stagger sliders
  const speedEl = document.getElementById(`${id}CharSpeed`);
  if (speedEl) speedEl.value = introCharDurationMs;
  const staggerEl = document.getElementById(`${id}CharStagger`);
  if (staggerEl) staggerEl.value = introCharStagger;
}

function buildTextFxCardGrid(id) {
  const gridEl = document.getElementById(`${id}FxCardGrid`);
  if (!gridEl) return;
  const currentVal = getTextFxValue(id);
  if (reconcileGrid(gridEl, TEXT_FX_OPTIONS, currentVal)) return;
  if (deferIfHidden(gridEl, () => buildTextFxCardGrid(id))) return;
  const LUCIDE_MAP = { off:'circle-slash', glow:'sparkles', marquee:'scroll-text', blink:'eye-off', shake:'zap', breathe:'wind' };
  gridEl.innerHTML = '';
  TEXT_FX_OPTIONS.forEach(({ value, label }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'motion-card' + (value === currentVal ? ' active' : '');
    btn.dataset.value = value;
    const iconName = LUCIDE_MAP[value] || 'circle';
    btn.innerHTML = `<i data-lucide="${iconName}" class="motion-card-icon" aria-hidden="true"></i><span>${label}</span>`;
    btn.addEventListener('click', () => {
      setTextLayerFx(id, value);
      _motionHoverPreview = null;
    });
    btn.addEventListener('mouseenter', () => {
      if (value === 'off') return;
      _motionHoverPreview = { layerId: id, motion: 'off', loopEffect: value, t0: performance.now() };
      _startMotionHoverLoop();
    });
    btn.addEventListener('mouseleave', () => { _motionHoverPreview = null; kickRender(); });
    gridEl.appendChild(btn);
  });
  window.TVIcons?.refresh(gridEl);
}

// Alias for backward compat
function buildTextMotionCardGrid(id) { buildTextFxCardGrid(id); }

function buildIntroAnimCardGrid(gridEl, selectId, currentValue, options) {
  if (!gridEl) return;
  const LUCIDE_MAP = {
    fade:'sun-dim','fade-up':'arrow-up-from-line','fade-down':'arrow-down-to-line',
    'slide-left':'arrow-left','slide-right':'arrow-right',zoom:'zoom-in',
    rise:'trending-up',typewriter:'type',bounce:'chevrons-up',burst:'sparkles',
    roll:'rotate-cw',split:'separator-vertical',skate:'wind',scramble:'shuffle',
  };
  const resolvedOptions = options || INTRO_ANIM_OPTIONS;
  // Sync select options so sel.value = x works even on selects with no static <option> elements
  const sel = document.getElementById(selectId);
  if (sel) {
    sel.innerHTML = resolvedOptions.map(({ value, label }) => `<option value="${value}">${label}</option>`).join('');
    sel.value = currentValue || '';
  }
  if (reconcileGrid(gridEl, resolvedOptions, currentValue)) return;
  if (deferIfHidden(gridEl, () => buildIntroAnimCardGrid(gridEl, selectId, currentValue, options))) return;
  gridEl.innerHTML = '';
  resolvedOptions.forEach(({ value, label }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'motion-card' + (value === currentValue ? ' active' : '');
    btn.dataset.value = value;
    const iconName = LUCIDE_MAP[value] || 'circle';
    btn.innerHTML = `<i data-lucide="${iconName}" class="motion-card-icon" aria-hidden="true"></i><span>${label}</span>`;
    btn.addEventListener('click', () => {
      const s = document.getElementById(selectId);
      if (s) { s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); }
      gridEl.querySelectorAll('.motion-card').forEach(c => c.classList.toggle('active', c.dataset.value === value));
    });
    gridEl.appendChild(btn);
  });
  window.TVIcons?.refresh(gridEl);
}

function initEffectSelects() {
  const fx = window.TrackVisEffects;
  if (!fx) return;
  photoLayerIds.forEach(id => {
    const state = photoLayers[id];
    if (!state) return;
    const texEffect = state.texture === 'grunge' ? 'tornEdges' : (photoLayers[id]?.fx?.effect ?? 'off');
    populateFxSelect(document.getElementById(`${id}TextureSelect`), texEffect, PHOTO_FX_OPTIONS);
    fx.populateSelect(document.getElementById(`${id}MotionSelect`), fx.IMG_MOTION_OPTIONS, state.motion);
  });
  layerIds.forEach(id => {
    buildTextMotionCardGrid(id);
    syncTextMotionUI(id);
  });
  buildAllMotionCardGrids();
}

function buildMotionCardGrid(gridEl, options, currentValue) {
  if (!gridEl || !options) return;
  // Reuse the grid when it already shows these options — see card-grid-dom.js.
  if (reconcileGrid(gridEl, options, currentValue)) return;
  if (deferIfHidden(gridEl, () => buildMotionCardGrid(gridEl, options, currentValue))) return;
  const LUCIDE = {
    off: 'circle-slash', pulse: 'activity', drift: 'move-right', bounce: 'arrow-up-down',
    tilt: 'rotate-ccw', wobble: 'waves',
    // Text FX
    glow: 'sparkles', marquee: 'scroll-text', blink: 'eye-off', shake: 'zap', breathe: 'wind',
    // Intro animation styles
    fade: 'sun-dim', 'fade-up': 'arrow-up-from-line', 'fade-down': 'arrow-down-to-line',
    'slide-left': 'arrow-left', 'slide-right': 'arrow-right', zoom: 'zoom-in',
    // FX textures
    grain: 'film', grainVignette: 'aperture', noise: 'blend', grunge: 'layers',
    lightLeak: 'sun', vhs: 'tv-2', posterize: 'image', pixel: 'grid-2x2',
    halftone: 'circle-dot', duotone: 'contrast', xerox: 'file-text', chromatic: 'rainbow',
    // GPU FX
    glitch: 'zap', rgbShift: 'shuffle', rgbGlitch: 'shuffle', filmGrain: 'film',
    pixelate: 'grid-2x2', hueShift: 'palette', rainbow: 'rainbow', sinewave: 'waves',
    ascii: 'type', shine: 'sparkles', tornEdges: 'scissors',
  };
  gridEl.innerHTML = '';
  options.forEach(({ value, label, isNew }) => {
    const iconName = LUCIDE[value] || 'circle';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'motion-card' + (value === currentValue ? ' active' : '') + (isNew ? ' motion-card-new' : '');
    btn.dataset.value = value;
    const badge = isNew ? '<span class="badge text-bg-primary tv-badge-new">New</span>' : '';
    btn.innerHTML = `${badge}<i data-lucide="${iconName}" class="motion-card-icon" aria-hidden="true"></i><span>${label}</span>`;
    btn.addEventListener('click', () => {
      const targetId = gridEl.dataset.motionTarget;
      const sel = targetId && document.getElementById(targetId);
      if (sel) { sel.value = value; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      gridEl.querySelectorAll('.motion-card').forEach(c => c.classList.toggle('active', c.dataset.value === value));
    });
    btn.addEventListener('mouseenter', () => {
      const targetId = gridEl.dataset.motionTarget;
      if (!targetId) return;
      const layerId = gridEl.closest('[data-layer]')?.dataset.layer || gridEl.closest('[data-settings-panel]')?.dataset.settingsPanel || null;
      _motionHoverPreview = { layerId: layerId || 'photo', motion: value, t0: performance.now() };
      _startMotionHoverLoop();
    });
    btn.addEventListener('mouseleave', () => {
      _motionHoverPreview = null;
      kickRender();
    });
    gridEl.appendChild(btn);
  });
  window.TVIcons?.refresh(gridEl);
}

function _startMotionHoverLoop() {
  if (_motionHoverRAF) return;
  const startNow = performance.now();
  const loop = (now) => {
    if (!_motionHoverPreview) { _motionHoverRAF = null; _hoverAnimT = 0; return; }
    _hoverAnimT = (now - startNow) / 1000;
    drawFrame();
    _motionHoverRAF = requestAnimationFrame(loop);
  };
  _motionHoverRAF = requestAnimationFrame(loop);
}

function getVisibleMotionOptions() {
  const fx = window.TrackVisEffects;
  if (!fx) return [];
  return fx.IMG_MOTION_OPTIONS.filter(o => !HIDDEN_SPATIAL.has(o.value));
}

// Drift/Wobble excluded for a shape layer — hand-tested and reported as not
// worth keeping. mountImageLayerPanel used to be the only place that applied
// this, but buildAllMotionCardGrids rebuilds every layer's grid on its own
// unconditional pass (ratio change, undo/redo, scene load) and was still
// handing shapes the full list, silently undoing the filter on the very next
// refresh — reported live, the cards were back after nothing but scrolling.
function motionOptionsForImageLayer(id) {
  const fx = window.TrackVisEffects;
  if (!fx) return [];
  const isShape = !!imageLayers[id]?.shape;
  return isShape ? fx.IMG_MOTION_OPTIONS.filter(o => o.value !== 'drift' && o.value !== 'wobble') : fx.IMG_MOTION_OPTIONS;
}

function buildAllMotionCardGrids() {
  const fx = window.TrackVisEffects;
  if (!fx) return;
  const motionOpts = getVisibleMotionOptions();
  photoLayerIds.forEach(id => {
    const state = photoLayers[id];
    if (!state) return;
    buildMotionCardGrid(document.getElementById(`${id}MotionCardGrid`), motionOpts, state.motion);
    const photoFxEffect = state.texture === 'grunge' ? 'tornEdges' : (photoLayers[id]?.fx?.effect ?? 'off');
    buildMotionCardGrid(document.getElementById(`${id}FxCardGrid`), PHOTO_FX_OPTIONS, photoFxEffect);
    buildIntroAnimCardGrid(document.getElementById(`${id}IntroAnimCardGrid`), `${id}AnimStyle`, state.introAnimStyle);
  });
  layerIds.forEach(id => {
    buildTextFxCardGrid(id);
    buildIntroAnimCardGrid(document.getElementById(`${id}IntroCardGrid`), `${id}IntroAnimStyle`, textLayers[id]?.introAnimStyle || 'fade-up', TEXT_INTRO_ANIM_OPTIONS);
  });
  imageLayerIds.forEach(id => {
    const gridEl = document.getElementById(`${id}MotionCardGrid`);
    if (gridEl) buildMotionCardGrid(gridEl, motionOptionsForImageLayer(id), imageLayers[id]?.motion || 'off');
    const introGridEl = document.getElementById(`${id}IntroAnimCardGrid`);
    if (introGridEl) buildIntroAnimCardGrid(introGridEl, `${id}AnimStyle`, imageLayers[id]?.introAnimStyle || 'fade');
    const fxGrid = document.getElementById(`${id}GlFxCardGrid`);
    if (fxGrid) buildMotionCardGrid(fxGrid, GL_FX_OPTIONS, imageLayers[id]?.fx?.effect ?? 'off');
    const fxSel = document.getElementById(`${id}GlFxSelect`);
    if (fxSel) populateFxSelect(fxSel, imageLayers[id]?.fx?.effect ?? 'off');
    renderLayerFxSettings(id);
  });
  // Every grid above was just REBUILT, so its buttons are new elements and are
  // born enabled — which silently undid the lock for any layer this touched.
  // Re-assert it here rather than in each builder: this is the one place that
  // knows the rebuild is finished.
  [...photoLayerIds, ...layerIds, ...imageLayerIds].forEach(id => applyLayerLockUI(id));
}

// Photo layer event handlers are registered dynamically per-layer in mountPhotoLayerPanel(id).
document.getElementById('sceneBeatFlashCheck')?.addEventListener('change', e => {
  sceneBeatFlash = e.target.checked;
  const row = document.getElementById('beatFlashIntensityRow');
  if (row) row.hidden = !sceneBeatFlash;
  saveSettings();
});
document.getElementById('beatFlashIntensitySlider')?.addEventListener('input', e => {
  sceneBeatFlashIntensity = parseInt(e.target.value, 10);
  const val = e.target.closest('.slider-row')?.querySelector('.slider-value');
  if (val) val.textContent = sceneBeatFlashIntensity;
  saveSettings();
});
document.getElementById('sizeSlider').addEventListener('input',    e => { waveSize = parseFloat(e.target.value); saveSettings(); });
document.getElementById('heightSlider').addEventListener('input',   e => { waveHeight = parseFloat(e.target.value); saveSettings(); });
document.getElementById('opacitySlider').addEventListener('input',  e => { waveOpacity = parseFloat(e.target.value); saveSettings(); });
document.getElementById('glowSlider').addEventListener('input',    e => { waveGlow = parseFloat(e.target.value); saveSettings(); });
document.querySelectorAll('[data-align-together]').forEach(b => {
  b.addEventListener('click', () => alignLayersTogether(b.dataset.alignTogether));
});
document.querySelectorAll('[data-layer-align]').forEach(b => {
  b.addEventListener('click', () => {
    const id = b.dataset.layerAlign;
    const val = b.dataset.alignVal;
    setLayerAlign(id, val);
    document.querySelectorAll(`[data-layer-align="${id}"]`).forEach(x => {
      x.classList.toggle('active', x.dataset.alignVal === val);
    });
  });
});
document.querySelectorAll('[data-align-canvas]').forEach(b => {
  b.addEventListener('click', () => positionLayersOnCanvas(b.dataset.alignCanvas));
});
document.getElementById('stackTextBtn').addEventListener('click', stackLayersVertically);
// Delegated rather than bound to the element: New scene is rendered by
// header.js now, which owns its own markup and may re-render it, so a
// reference captured once here would go stale. Matching the id also means
// mobile-editor's real('resetLayoutBtn').click() keeps working unchanged.
document.addEventListener('click', e => {
  if (!e.target.closest('#resetLayoutBtn')) return;
  bootstrap.Modal.getOrCreateInstance(document.getElementById('newSceneModal')).show();
});
document.getElementById('newSceneConfirmBtn')?.addEventListener('click', () => {
  bootstrap.Modal.getInstance(document.getElementById('newSceneModal'))?.hide();
  // Reuse the reset the app already boots with. It clears every dynamic layer,
  // rebuilds the primary photo layer from PHOTO_LAYER_DEFAULTS, restores the
  // wave's style/color/size/opacity/glow/position and re-syncs the UI.
  //
  // This handler used to reimplement a subset of that by hand, and the subset
  // was the bug: it called clearImage('photo'), which drops the MEDIA and
  // nothing else, so a "blank" scene still carried the previous scene's wave
  // look and the primary layer's motion, FX, grading, crop and rotation.
  applyDefaultLayout({ persist: false });
  stripStarterTextLayers();
  ratioLayouts = {};
  invalidateGradeCache?.();
  saveSettings();
  kickRender();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  // Text layers were removed by direct array/object manipulation above, so
  // nothing else drops their Fabric proxies. One geometry pass rebuilds all
  // proxy sets from the post-reset state.
  onFrameGeometryChanged();
  // syncFabric: false — New Scene resets to the guided empty state, where
  // nothing should be selected on canvas. The normal Fabric bridge would
  // reselect the now-empty photo proxy and float its toolbar over the
  // empty-state copy.
  window.__tvDesktopEditor?.selectLayerTab?.('photo', { syncFabric: false });
  // Defends against onFrameGeometryChanged's own reselect re-arming a
  // selection before this runs.
  window.__fabricOverlayDeselect?.();
  // New Scene resets to the guided empty state, and this is what puts it back:
  // the empty state is a pure function of "is there media?", and nothing else
  // in this handler owns it. Without this the flags kept whatever the PREVIOUS
  // scene left them at — so coming from a scene with media, New Scene left the
  // hint hidden and the artboard blank. Reported.
  updateGenerateState();
});

document.getElementById('waveVisibleCheck').addEventListener('change', e => {
  waveVisible = e.target.checked;
  syncWaveUI();
  saveSettings();
  resetIntroAnim();
  kickRender();
});

document.getElementById('waveAnimateCheck').addEventListener('change', e => {
  waveAnimate = e.target.checked;
  saveSettings();
  resetIntroAnim();
});

document.getElementById('introCheck').addEventListener('change', e => {
  introAnimEnabled = e.target.checked;
  saveSettings();
  resetIntroAnim();
});
// imgAnimateCheck/imgAnimateCheck2/imgAnimStyle handlers moved into mountPhotoLayerPanel
document.getElementById('textAnimStyle')?.addEventListener('change', () => {
  // No-op: text layers now use per-layer ${id}IntroAnimStyle selects.
  // This global select is kept only as a migration stub.
});

document.getElementById('replayIntroBtn').addEventListener('click', () => { resetIntroAnim(); kickRender(); });   // idle loop repaints nothing otherwise
document.getElementById('introDurationSlider').addEventListener('input', e => {
  introDurationMs = Math.round(parseFloat(e.target.value) * 1000);
  // Scale char animation speed proportionally (default ratio: 400ms char / 900ms intro)
  introCharDurationMs = Math.max(100, Math.min(1200, Math.round(introDurationMs * 400 / 900)));
  layerIds.forEach(lid => { const s = document.getElementById(`${lid}CharSpeed`); if (s) s.value = introCharDurationMs; });
  updateIntroDurationLabel();
  saveSettings();
});

function initLayerEventHandlers(id) {
  const onLayerStyleChange = () => {
    readLayerFromForm(id);
    updateInputFontPreview(id);
    saveSettings();
    kickRender();
  };
  const onLayerAnimateChange = () => {
    readLayerFromForm(id);
    saveSettings();
    resetIntroAnim();
  };
  document.getElementById(`${id}Animate`)?.addEventListener('change', onLayerAnimateChange);
  document.getElementById(`${id}Visible`)?.addEventListener('change', () => {
    readLayerFromForm(id);
    saveSettings();
    kickRender();
    window.__tvDesktopEditor?.syncNavEyeStates?.();
  });
  document.getElementById(`${id}Input`)?.addEventListener('input', () => {
    onLayerStyleChange();
    window.__tvDesktopEditor?.syncLayerLabels?.();
    window.__tvDesktopNav?.syncLayerLabels?.();
  });
  document.getElementById(`${id}Size`)?.addEventListener('input', e => {
    const numInput = document.getElementById(`${id}SizeVal`);
    if (numInput) numInput.value = e.target.value;
    onLayerStyleChange();
  });
  document.getElementById(`${id}SizeVal`)?.addEventListener('input', e => {
    const v = Math.max(6, Math.min(2000, parseInt(e.target.value, 10) || 6));
    const slider = document.getElementById(`${id}Size`);
    if (slider) slider.value = Math.min(v, 400);
    if (textLayers[id]) { textLayers[id].size = v; saveSettings(); kickRender(); }
  });
  document.getElementById(`${id}Font`)?.addEventListener('change', onLayerStyleChange);
  document.getElementById(`${id}Loop`)?.addEventListener('change', () => {
    onLayerStyleChange();
    updateLayerEffectUI(id);
  });
  // GPU effect select (grid target) → set the layer's fx
  document.getElementById(`${id}GlFxSelect`)?.addEventListener('change', e => applyLayerFxSelection(id, e.target.value));
  document.getElementById(`${id}MarqueeSpeed`)?.addEventListener('input', e => {
    if (textLayers[id]) textLayers[id].marqueeSpeed = window.TrackVisEffects?.normalizeMarqueeSpeed(e.target.value, 100) ?? 100;
    saveSettings(); kickRender();
  });
  document.getElementById(`${id}BreatheSpeed`)?.addEventListener('input', e => {
    if (textLayers[id]) textLayers[id].breatheSpeed = parseInt(e.target.value, 10);
    saveSettings(); kickRender();
  });
  document.getElementById(`${id}ShakeIntensity`)?.addEventListener('input', e => {
    if (textLayers[id]) textLayers[id].shakeIntensity = parseInt(e.target.value, 10);
    saveSettings(); kickRender();
  });
  document.getElementById(`${id}GlowIntensity`)?.addEventListener('input', e => {
    if (textLayers[id]) textLayers[id].glowIntensity = parseInt(e.target.value, 10);
    saveSettings(); kickRender();
  });
  for (const variant of ['Bold', 'Italic']) {
    const btn = document.getElementById(`${id}${variant}`);
    btn?.addEventListener('click', () => {
      btn.setAttribute('aria-pressed', btn.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
      onLayerStyleChange();
    });
  }
  const upperBtn = document.getElementById(`${id}Upper`);
  const lowerBtn = document.getElementById(`${id}Lower`);
  upperBtn?.addEventListener('click', () => {
    const wasActive = upperBtn.getAttribute('aria-pressed') === 'true';
    upperBtn.setAttribute('aria-pressed', wasActive ? 'false' : 'true');
    lowerBtn?.setAttribute('aria-pressed', 'false');
    onLayerStyleChange();
  });
  lowerBtn?.addEventListener('click', () => {
    const wasActive = lowerBtn.getAttribute('aria-pressed') === 'true';
    lowerBtn.setAttribute('aria-pressed', wasActive ? 'false' : 'true');
    upperBtn?.setAttribute('aria-pressed', 'false');
    onLayerStyleChange();
  });
  document.getElementById(`${id}Shadow`)?.addEventListener('input', () => {
    if (textLayers[id]) {
      textLayers[id].shadow = parseInt(document.getElementById(`${id}Shadow`).value, 10);
    }
    saveSettings();
    kickRender();
  });
  document.getElementById(`${id}LineHeight`)?.addEventListener('input', e => {
    if (textLayers[id]) textLayers[id].lineHeight = parseFloat(e.target.value);
    saveSettings();
    kickRender();
  });
  // Rotate slider
  document.getElementById(`${id}RotateSlider`)?.addEventListener('input', e => {
    setRotation(id, parseInt(e.target.value, 10));
  });
  document.getElementById(`${id}RotateLabel`)?.addEventListener('click', () => {
    if (getRotation(id) !== 0) setRotation(id, 0);
  });
  // Tooltip init for AA/aa buttons — guard for when Bootstrap isn't loaded yet
  // (static layers run this before bootstrap.bundle loads; dynamic layers run it after)
  if (window.bootstrap) {
    document.querySelectorAll(`#${id}Upper[data-bs-toggle="tooltip"], #${id}Lower[data-bs-toggle="tooltip"]`).forEach(el => {
      if (!bootstrap.Tooltip.getInstance(el)) new bootstrap.Tooltip(el, { trigger: 'hover focus' });
    });
  }
}
// Text layer panels are mounted dynamically via applySettingsObject / applyDefaultLayout

function updateHint() {
  const hasAnyMedia = anyPhotoMedia();
  if (!hasAnyMedia && !audioBuf) {
    hint.textContent = 'Add an image and track to start.';
  } else if (hasAnyMedia && !audioBuf) {
    hint.textContent = 'Add a track to preview.';
  } else if (!hasAnyMedia && audioBuf) {
    // Was gated on a background image/video specifically ("Add a background
    // image or video to export.") — stale once a scene became "anything the
    // user adds", not just a background plus text. A text-only or
    // shape-only scene with a song loaded hit this exact message and had no
    // way to tell why, since it genuinely had no "background" by design.
    hint.textContent = 'Add something to the scene to export.';
  } else {
    hint.textContent = '';
  }
}

// ─── Dynamic text layer system ────────────────────────────────────────────────

function syncTextLayerUI(id) {
  const layer = textLayers[id];
  if (!layer) return;
  const animEl = document.getElementById(`${id}Animate`);
  if (animEl) animEl.checked = layer.animate;
  const visibleCb = document.getElementById(`${id}Visible`);
  if (visibleCb) visibleCb.checked = layer.visible !== false;
  const inputEl = document.getElementById(`${id}Input`);
  if (inputEl) inputEl.value = layer.text;
  const sizeEl = document.getElementById(`${id}Size`);
  if (sizeEl) { sizeEl.value = Math.min(layer.size, 400); const sv = document.getElementById(`${id}SizeVal`); if (sv) sv.value = layer.size; }
  const fontEl = document.getElementById(`${id}Font`);
  if (fontEl) fontEl.value = layer.family || DEFAULT_FAMILY;
  document.getElementById(`${id}Bold`)?.setAttribute('aria-pressed', layer.bold ? 'true' : 'false');
  document.getElementById(`${id}Italic`)?.setAttribute('aria-pressed', layer.italic ? 'true' : 'false');
  document.getElementById(`${id}Upper`)?.setAttribute('aria-pressed', layer.textTransform === 'upper' ? 'true' : 'false');
  document.getElementById(`${id}Lower`)?.setAttribute('aria-pressed', layer.textTransform === 'lower' ? 'true' : 'false');
  const loopSel = document.getElementById(`${id}Loop`);
  if (loopSel) loopSel.value = layer.loopEffect || 'off';
  const shadowEl = document.getElementById(`${id}Shadow`);
  if (shadowEl) shadowEl.value = typeof layer.shadow === 'number' ? layer.shadow : (layer.shadow ? 50 : 0);
  const marqueeSpeed = document.getElementById(`${id}MarqueeSpeed`);
  if (marqueeSpeed) marqueeSpeed.value = window.TrackVisEffects?.normalizeMarqueeSpeed(layer.marqueeSpeed, 100) ?? 100;
  const breatheSpeed = document.getElementById(`${id}BreatheSpeed`);
  if (breatheSpeed) breatheSpeed.value = layer.breatheSpeed ?? 50;
  const shakeIntensity = document.getElementById(`${id}ShakeIntensity`);
  if (shakeIntensity) shakeIntensity.value = layer.shakeIntensity ?? 50;
  const glowIntensity = document.getElementById(`${id}GlowIntensity`);
  if (glowIntensity) glowIntensity.value = layer.glowIntensity ?? 50;
  const lineHeightEl = document.getElementById(`${id}LineHeight`);
  if (lineHeightEl) lineHeightEl.value = layer.lineHeight ?? 1.15;
  const effectiveAlign = layer.align ?? textAlignMode;
  document.querySelectorAll(`[data-layer-align="${id}"]`).forEach(b => {
    b.classList.toggle('active', b.dataset.alignVal === effectiveAlign);
  });
  updateLayerEffectUI(id);
  syncTextMotionUI(id);
  updateRotateUI(id);
  updateLayerColorSwatches(id);
  updateInputFontPreview(id);
}



function mountTextLayerPanel(id) {
  const list = document.getElementById('layerList');
  if (!list) return;
  if (document.querySelector(`.layer-card[data-layer="${id}"]`)) return; // already mounted
  const div = document.createElement('div');
  div.innerHTML = buildTextLayerPanelHTML(id).trim();
  const card = div.firstElementChild;
  list.appendChild(card);
  mountTextDecorationControls(card, id); // Stroke + Background, in the Style tab
  // Register slider badges for dynamically created sliders
  // Register slider formats and wire live badges for all sliders in this panel
  const sliderDefs = [
    [`${id}Size`,           v => String(v)],
    [`${id}Shadow`,         v => +v > 0 ? String(v) : 'off'],
    [`${id}MarqueeSpeed`,   v => String(v)],
    [`${id}BreatheSpeed`,   v => String(v)],
    [`${id}ShakeIntensity`, v => String(v)],
    [`${id}GlowIntensity`,  v => String(v)],
    [`${id}CharSpeed`,      v => (parseInt(v, 10) / 1000).toFixed(2) + 's'],
    [`${id}CharStagger`,    v => String(v) + 'ms'],
    [`${id}LineHeight`,     v => parseFloat(v).toFixed(2) + '×'],
  ];
  for (const [elId, fmt] of sliderDefs) {
    SLIDER_FMT[elId] = fmt;
    const el = card.querySelector(`#${elId}`);
    if (!el) continue;
    const span = el.parentElement.querySelector('.slider-value');
    if (!span) continue;
    const update = () => { span.textContent = fmt(el.value); };
    el.addEventListener('input', update);
    update();
    sliderBadges.push(update);
  }
  // Init align buttons (page-load global init has already run; dynamic cards need local init)
  card.querySelectorAll('[data-layer-align]').forEach(b => {
    b.addEventListener('click', () => {
      if (!textLayers[id]) return;
      setLayerAlign(id, b.dataset.alignVal);
      card.querySelectorAll('[data-layer-align]').forEach(x => {
        x.classList.toggle('active', x.dataset.alignVal === b.dataset.alignVal);
      });
    });
  });
  // Build FX + intro card grids and init all event handlers
  buildTextFxCardGrid(id);
  buildMotionCardGrid(document.getElementById(`${id}GlFxCardGrid`), GL_FX_OPTIONS, textLayers[id]?.fx?.effect ?? 'off');
  populateFxSelect(document.getElementById(`${id}GlFxSelect`), textLayers[id]?.fx?.effect ?? 'off');
  renderLayerFxSettings(id);
  buildIntroAnimCardGrid(document.getElementById(`${id}IntroCardGrid`), `${id}IntroAnimStyle`, textLayers[id]?.introAnimStyle || 'fade-up', TEXT_INTRO_ANIM_OPTIONS);
  const introAnimSel = document.getElementById(`${id}IntroAnimStyle`);
  if (introAnimSel) {
    introAnimSel.addEventListener('change', e => {
      if (!textLayers[id]) return;
      textLayers[id].introAnimStyle = normalizeAnimStyle(e.target.value, 'fade-up');
      syncCharAnimControlsUI(id);
      saveSettings();
      resetIntroAnim();
      kickRender();
    });
  }
  // Wire per-char animation controls
  card.querySelectorAll('[data-char-split]').forEach(btn => {
    btn.addEventListener('click', () => {
      introCharSplit = btn.dataset.charSplit;
      layerIds.forEach(lid => syncCharAnimControlsUI(lid));
      saveSettings();
      resetIntroAnim();
    });
  });
  const charSpeedEl = document.getElementById(`${id}CharSpeed`);
  if (charSpeedEl) {
    charSpeedEl.addEventListener('input', () => {
      introCharDurationMs = parseInt(charSpeedEl.value, 10);
      layerIds.forEach(lid => { const s = document.getElementById(`${lid}CharSpeed`); if (s && s !== charSpeedEl) s.value = introCharDurationMs; });
      saveSettings();
      resetIntroAnim();
    });
  }
  const charStaggerEl = document.getElementById(`${id}CharStagger`);
  if (charStaggerEl) {
    charStaggerEl.addEventListener('input', () => {
      introCharStagger = parseInt(charStaggerEl.value, 10);
      layerIds.forEach(lid => { const s = document.getElementById(`${lid}CharStagger`); if (s && s !== charStaggerEl) s.value = introCharStagger; });
      saveSettings();
      resetIntroAnim();
    });
  }
  initLayerEventHandlers(id);
  syncTextLayerUI(id);
  applyLayerLockUI(id);   // a mounted card starts enabled — see applyLayerLockUI
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

window._pendingDeleteLayerId = null;

function showDeleteLayerModal(id) {
  window._pendingDeleteLayerId = id;
  const body = document.getElementById('deleteLayerModalBody');
  if (body) {
    if (isPhotoLayer(id)) {
      body.textContent = 'Remove this photo/video layer? The scene background color will show instead.';
    } else {
      // "text layer" was hardcoded here, but this branch also handles image
      // layers (stickers/shapes/icons/logos) — call it what it is.
      const label = textLayers[id]?.text?.trim().split('\n')[0]?.slice(0, 30)
        || imageLayers[id]?.customLabel || id;
      const kind = isTextLayer(id) ? 'text layer' : 'layer';
      body.textContent = `Remove "${label}"? This ${kind} will be permanently deleted from your design.`;
    }
  }
  const modal = bootstrap.Modal.getOrCreateInstance(document.getElementById('deleteLayerModal'));
  modal.show();
}

// deleteLayerConfirmBtn is wired in the Bootstrap init block below (modal lives after main script)

function removeTextLayer(id) {
  const idx = layerIds.indexOf(id);
  if (idx === -1) return;
  const loIdx = layerOrder.indexOf(id);
  layerIds.splice(idx, 1);
  delete textLayers[id];
  if (loIdx !== -1) layerOrder.splice(loIdx, 1);
  const ioIdx = introOrder.indexOf(id);
  if (ioIdx !== -1) introOrder.splice(ioIdx, 1);
  const card = document.querySelector(`.layer-card[data-layer="${id}"]`);
  if (card) card.remove();
  // Drop the Fabric proxy here rather than relying on the caller. This
  // currently survives only because its single call site follows with
  // onFrameGeometryChanged(); any second caller (bulk delete, undo) would
  // otherwise leave an invisible, still-selectable proxy sitting over data
  // that no longer exists.
  rebuildTextProxies();
  saveSettings();
  kickRender();
  updateIntroOrderUI();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  // Nav can still land on a sensible fallback panel, but nothing gets
  // selected ON CANVAS — the user deleted a layer, they didn't ask for
  // whichever one happened to slide into its slot. Same pattern New Scene
  // uses (syncFabric: false + explicit deselect) for the same reason.
  const nearest = layerOrder[loIdx] ?? layerOrder[loIdx - 1] ?? null;
  if (nearest) window.__tvDesktopEditor?.selectLayerTab?.(nearest, { syncFabric: false });
  window.__fabricOverlayDeselect?.();
}

function duplicateTextLayer(srcId) {
  const newId = `text_${Date.now()}`;
  textLayers[newId] = { ...textLayers[srcId] };
  const srcLayerIdx = layerIds.indexOf(srcId);
  layerIds.splice(srcLayerIdx >= 0 ? srcLayerIdx + 1 : layerIds.length, 0, newId);
  // Index 0 in layerOrder is the FRONT (drawFrame reverses it before
  // drawing), so splicing at srcIdx — not srcIdx+1 — puts the copy in front
  // of, not behind, the original.
  const srcLoIdx = layerOrder.indexOf(srcId);
  layerOrder.splice(srcLoIdx >= 0 ? srcLoIdx : layerOrder.length, 0, newId);
  const srcIoIdx = introOrder.indexOf(srcId);
  introOrder.splice(srcIoIdx >= 0 ? srcIoIdx + 1 : introOrder.length, 0, newId);
  mountTextLayerPanel(newId);   // applies the inherited lock
  saveSettings(); kickRender();
  rebuildTextProxies();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__tvDesktopEditor?.selectLayerTab?.(newId);
}

function duplicatePhotoLayer(srcId) {
  const newId = `photo_${Date.now()}`;
  const { _gradeCache, _tornEdgeCache, _videoFrameCanvas, _decodeCanvas, ...data } = photoLayers[srcId];
  photoLayers[newId] = {
    ...data,
    _gradeCache: { key: '', canvas: null },
    _tornEdgeCache: null,
    _videoFrameCanvas: null,
  };
  const srcIdx = photoLayerIds.indexOf(srcId);
  photoLayerIds.splice(srcIdx >= 0 ? srcIdx + 1 : photoLayerIds.length, 0, newId);
  // Index 0 in layerOrder is the FRONT (drawFrame reverses it before
  // drawing), so splicing at srcIdx — not srcIdx+1 — puts the copy in front
  // of, not behind, the original.
  const srcLoIdx = layerOrder.indexOf(srcId);
  layerOrder.splice(srcLoIdx >= 0 ? srcLoIdx : layerOrder.length, 0, newId);
  // Copy IndexedDB blob for user-uploaded images (fire-and-forget)
  if (photoLayers[newId]._imgEl) {
    const srcKey = srcId === 'photo' ? SESSION_IMAGE_KEY : `img-${srcId}`;
    sessionGet(srcKey).then(blob => { if (blob) sessionPut(`img-${newId}`, blob); });
  }
  mountPhotoLayerPanel(newId);   // applies the lock inherited from the spread
  saveSettings(); kickRender();
  // duplicateTextLayer rebuilds its proxies; this never did, so a duplicated
  // photo layer had no proxy (and so no handles, and no lock enforcement on
  // canvas) until some unrelated rebuild happened to run.
  rebuildPhotoProxies();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__tvDesktopEditor?.selectLayerTab?.(newId);
  // Open (or keep open) the settings drawer on the copy — a duplicate is an
  // edit-intent action, same as adding a text layer, not just a selection.
  window.__tvDesktopNav?.showDrawerPane?.('settings');
}

// `preset` is an optional { text, style } from text-presets.js. Passed in
// rather than applied afterwards so the proxy rebuild and save stay on one
// path — an out-of-band edit needs rebuildTextProxies by hand (see setLayerAlign).
function duplicateImageLayer(srcId) {
  const id = `img_${Date.now()}`;
  const src = imageLayers[srcId];
  // shape is a flat object of primitives — a shallow clone is enough to stop
  // the two layers sharing (and fighting over) the same object, the bug a
  // plain spread of `src` would leave in place.
  imageLayers[id] = { ...src, shape: src.shape ? { ...src.shape } : null, customLabel: null };
  const srcIdx = imageLayerIds.indexOf(srcId);
  imageLayerIds.splice(srcIdx >= 0 ? srcIdx + 1 : imageLayerIds.length, 0, id);
  // Same front-of-array-is-top convention addImageLayer documents: insert
  // BEFORE the source's current position so the copy renders above it.
  const srcLoIdx = layerOrder.indexOf(srcId);
  layerOrder.splice(srcLoIdx >= 0 ? srcLoIdx : layerOrder.length, 0, id);
  if (imageLayers[id].imgEl) {
    sessionGet(`img-${srcId}`).then(blob => { if (blob) sessionPut(`img-${id}`, blob); });
  }
  mountImageLayerPanel(id);
  saveSettings(); kickRender();
  rebuildImageProxies();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__tvDesktopEditor?.selectLayerTab?.(id);
  window.__tvDesktopNav?.showDrawerPane?.('settings');
}

function addTextLayer(preset) {
  window.tvCapture?.('layer_added', { type: 'text' });
  const id = `text_${Date.now()}`;
  // Real copy, not ''. An empty layer renders nothing, so the only feedback
  // for "add text" was a new row in a list. This shows on the artboard at once.
  const defaults = { ...LAYER_DEFAULTS.text1, text: 'Your text', x: 0.5, y: 0.5,
    ...(preset?.text ? { text: preset.text } : {}), ...(preset?.style || {}) };
  textLayers[id] = defaults;
  if (preset) Object.assign(defaults, centeredPlacement({ canvasH: canvas.height, blockH: measureLayerTextBlock(defaults)?.h }));
  layerIds.push(id);
  // Place it just below the bottommost text layer in layerOrder
  const lastTextIdx = layerOrder.reduce((max, lid, i) => isTextLayer(lid) ? i : max, -1);
  if (lastTextIdx >= 0) {
    layerOrder.splice(lastTextIdx + 1, 0, id);
  } else {
    layerOrder.unshift(id);
  }
  introOrder.push(id);
  mountTextLayerPanel(id);
  saveSettings(); kickRender();
  rebuildTextProxies();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__tvDesktopEditor?.selectLayerTab?.(id);
  // Focus and select so the first keystroke replaces the placeholder. Deferred
  // a frame: selectLayerTab reflows the panel, and a field that is not laid
  // out yet cannot take focus.
  requestAnimationFrame(() => {
    // The field lives in the drawer's settings pane; a hidden element cannot
    // take focus, so the panel has to be showing first.
    window.__tvDesktopNav?.showDrawerPane?.('settings');
    const input = document.getElementById(`${id}Input`);
    if (input) { input.focus(); input.select?.(); }
  });
}

// Wrapped: a bare reference would hand addTextLayer the click MouseEvent as its preset.
document.getElementById('addTextLayerBtn')?.addEventListener('click', () => addTextLayer());

// ─── Image overlay layers ─────────────────────────────────────────────────────

const BLEND_MODE_OPTIONS = [
  { value: 'normal', label: 'Normal', icon: 'square' },
  { value: 'screen', label: 'Screen', icon: 'sun' },
  { value: 'multiply', label: 'Multiply', icon: 'moon' },
  { value: 'overlay', label: 'Overlay', icon: 'layers' },
  { value: 'color-dodge', label: 'Dodge', icon: 'zap' },
  { value: 'hard-light', label: 'H.Light', icon: 'contrast' },
];


// mountShapeControls moved to shape-panel.js (module-budget) — imported
// above, called below and from shapes-picker.js's place() directly.

// Repaints one image layer's background swatch from imageLayers[id].bgColor.
// Two visual states: a solid fill when a color is set, the checkerboard plus a
// dimmed "None" when it is null.
function syncImageLayerBgSwatch(id) {
  const card = document.querySelector(`.layer-card[data-layer="${id}"]`);
  const swatch = card?.querySelector(`#${id}BgColorSwatch`);
  if (!swatch) return;
  const clearBtn = card.querySelector(`#${id}BgColorClear`);
  const color = imageLayers[id]?.bgColor;
  swatch.style.background = color || 'transparent';
  swatch.style.backgroundImage = color ? 'none' : 'linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%),linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%)';
  swatch.style.backgroundSize = '8px 8px';
  swatch.style.backgroundPosition = '0 0,4px 4px';
  if (clearBtn) clearBtn.style.opacity = color ? '1' : '0.4';
}

// Slider table shared by the DOM builder (wires the listeners) and
// syncImageLayerPanel (re-reads values + badges), so the two cannot drift.
function imageLayerSliderSpecs(id) {
  return [
    [`#${id}Scale`,         'scale',          v => parseFloat(v),   v => Math.round(v * 100) + '%'],
    [`#${id}Opacity`,       'opacity',        v => parseFloat(v),   v => Math.round(v * 100) + '%'],
    [`#${id}ReactIntensity`,'motionIntensity',v => parseInt(v, 10), v => v + '%'],
    [`#${id}DriftSpeed`,    'driftSpeed',     v => parseFloat(v),   v => parseFloat(v).toFixed(1) + '×'],
    [`#${id}Brightness`,    'brightness',     v => parseInt(v, 10), v => v + '%'],
    [`#${id}Contrast`,      'contrast',       v => parseInt(v, 10), v => v + '%'],
    [`#${id}Saturation`,    'saturation',     v => parseInt(v, 10), v => v + '%'],
    [`#${id}Warmth`,        'warmth',         v => parseInt(v, 10), v => (v > 0 ? '+' : '') + v],
    [`#${id}BlendOpacity`,  'blendOpacity',   v => parseFloat(v),   v => Math.round(v * 100) + '%'],
  ];
}

// Blend-mode grid. Rebuilt from scratch every call — its click listeners live
// and die with their buttons, so re-syncing cannot accumulate handlers.
function buildImageBlendCards(card, id, currentVal) {
  const blendGrid = card.querySelector(`#${id}BlendGrid`);
  if (!blendGrid) return;
  const blendSel = card.querySelector(`#${id}BlendMode`);
  const blendAmountRow = card.querySelector(`#${id}BlendAmountRow`);
  if (blendSel) blendSel.value = currentVal;
  if (blendAmountRow) blendAmountRow.hidden = (currentVal === 'normal');
  blendGrid.innerHTML = '';
  BLEND_MODE_OPTIONS.forEach(({ value, label, icon }) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'motion-card' + (value === currentVal ? ' active' : '');
    btn.dataset.value = value;
    btn.innerHTML = `<i data-lucide="${icon}" class="motion-card-icon" aria-hidden="true"></i><span>${label}</span>`;
    btn.addEventListener('click', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer.blendMode = value;
      buildImageBlendCards(card, id, value);
      saveSettings(); kickRender();
    });
    blendGrid.appendChild(btn);
  });
  window.TVIcons?.refresh(blendGrid);
}

// Builds the card and wires every listener, exactly once per id. Deliberately
// reads NONE of imageLayers[id]'s values into the controls — that is
// syncImageLayerPanel's job, and keeping it out of here is what makes the panel
// re-populatable for a layer whose card outlives its data.
// Listeners look imageLayers[id] up at fire time instead of closing over the
// object, so a layer reset in place — or replaced outright, which
// applySettingsObject does on every load — keeps working without re-wiring.
function buildImageLayerPanelDOM(id) {
  const list = document.getElementById('imageLayerList');
  if (!list || document.querySelector(`.layer-card[data-layer="${id}"]`)) return;
  const div = document.createElement('div');
  div.innerHTML = buildImageLayerPanelHTML(id).trim();
  const card = div.firstElementChild;
  list.appendChild(card);

  // The hidden legacy `#${id}Visible` checkbox. The desktop nav's eye icon owns
  // visibility and never touches it (syncNavEyeStates only WRITES it), but the
  // mobile editor's Show switch mirrors this element and dispatches `change` on
  // it. Routed through setLayerVisible so both entry points do the same thing,
  // including the proxy-visibility refresh and the intro reset.
  card.querySelector(`#${id}Visible`)?.addEventListener('change', e => {
    window.__tvApp?.setLayerVisible?.(id, e.target.checked);
  });

  const fx = window.TrackVisEffects;

  const motSel = card.querySelector(`#${id}Motion`);
  if (fx && motSel) {
    motSel.addEventListener('change', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer.motion = motSel.value;
      card.querySelector(`#${id}DriftRow`).hidden = (motSel.value !== 'drift');
      buildMotionCardGrid(card.querySelector(`#${id}MotionCardGrid`), motionOptionsForImageLayer(id), motSel.value);
      saveSettings(); kickRender();
    });
  }

  // Intro animation — image/shape layers already carry introAnimate/
  // introAnimStyle in their data model and drawImageOverlayLayer already
  // renders it (see IMAGE_LAYER_DEFAULTS, and the `layer.introAnimate` check
  // there); this panel just never had the toggle+grid to reach it. Same
  // markup and wiring as mountPhotoLayerPanel's, id-for-id.
  const introCheck = card.querySelector(`#${id}AnimateCheckMotion`);
  if (introCheck) {
    introCheck.addEventListener('change', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer.introAnimate = introCheck.checked;
      // Replay the intro so the toggle SHOWS you what it just turned on:
      // flipping it on used to appear to do nothing until the next reload.
      saveSettings(); resetIntroAnim(); kickRender();
    });
  }
  const introStyleSel = card.querySelector(`#${id}AnimStyle`);
  if (introStyleSel) {
    introStyleSel.addEventListener('change', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer.introAnimStyle = normalizeAnimStyle(introStyleSel.value, layer.introAnimStyle);
      saveSettings(); resetIntroAnim(); kickRender();
    });
  }

  // Sliders — wiring only. Two listeners each, same as before the split: one
  // repaints the badge, one writes the model.
  imageLayerSliderSpecs(id).forEach(([sel, key, parse, fmt]) => {
    const el = card.querySelector(sel);
    if (!el) return;
    const badge = el.parentElement.querySelector('.slider-value');
    if (badge) el.addEventListener('input', () => { badge.textContent = fmt(parseFloat(el.value)); });
    el.addEventListener('input', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer[key] = parse(el.value);
      if (key === 'brightness' || key === 'contrast' || key === 'saturation' || key === 'warmth') layer._gradeCache = null;
      saveSettings(); kickRender();
    });
  });

  // React toggle
  const reactChk = card.querySelector(`#${id}ReactCheck`);
  if (reactChk) {
    reactChk.addEventListener('change', () => {
      const layer = imageLayers[id]; if (!layer) return;
      layer.motionReact = reactChk.checked;
      saveSettings(); kickRender();
    });
  }

  // Background color. The swatch opens the shared picker through the delegated
  // [data-open-color-picker] handler like every other color control in this
  // editor, so only the clear button and the paint are per-card.
  card.querySelector(`#${id}BgColorClear`)?.addEventListener('click', () => {
    const layer = imageLayers[id]; if (!layer) return;
    layer.bgColor = null;
    syncImageLayerBgSwatch(id);
    saveSettings(); kickRender();
  });

  // GL FX tab
  const glFxSel = card.querySelector(`#${id}GlFxSelect`);
  if (glFxSel) glFxSel.addEventListener('change', e => applyLayerFxSelection(id, e.target.value));

  // Pexels button
  card.querySelector(`#${id}PexelsBtn`)?.addEventListener('click', () => openPexelsPicker(id));

  // Sticker button (image overlay layers)
  card.querySelector(`#${id}StickerBtn`)?.addEventListener('click', () => {
    window._stickerLayerTarget = id;
    window._stickerLayerType = 'image';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('stickerModal')).show();
  });

  // File upload
  const fileInput = card.querySelector(`#${id}FileInput`);
  const uploadLabel = card.querySelector(`#${id}UploadLabel`);
  const clearBtn = card.querySelector(`#${id}ClearBtn`);
  const uploadIcon = card.querySelector(`#${id}UploadIcon`);
  if (fileInput) {
    fileInput.addEventListener('change', async () => {
      const layer = imageLayers[id];
      const file = fileInput.files[0];
      if (!file || !layer) return;
      if (file.type.startsWith('video/') && rejectOversizeVideo(file)) { fileInput.value = ''; return; }
      const url = URL.createObjectURL(file);
      if (file.type.startsWith('video/')) {
        applyVideoToImageLayer(id, url, file.name.replace(/\.[^.]+$/, ''));
      } else {
        const img = new Image();
        if (await sniffAnimated(file, file.name)) img.dataset.tvAnimated = '1';
        img.onload = () => {
          _destroyLottie(layer);
          if (layer.imgEl instanceof HTMLVideoElement) layer.imgEl.pause();
          if (layer.imgUrl?.startsWith('blob:')) URL.revokeObjectURL(layer.imgUrl);
          _releaseGif(layer.imgEl);
          layer.imgEl = img; layer.imgUrl = url; layer.isVideo = false; layer._imgBlob = file;
          _retainGif(img);
          const name = file.name.replace(/\.[^.]+$/, '');
          layer.imgDisplayName = name;
          if (uploadLabel) uploadLabel.textContent = name.length > 22 ? name.slice(0, 22) + '…' : name;
          if (uploadIcon) uploadIcon.className = 'bi bi-check2 text-success';
          if (clearBtn) clearBtn.hidden = false;
          syncMediaThumb(id, { _imgEl: img, _videoEl: null });
          window.__tvDesktopEditor?.syncNavEyeStates?.();
          window.__tvDesktopNav?.syncLayerLabels?.();
          rebuildImageProxies(); // media just loaded — build this layer's proxy
          saveSettings(); updateGenerateState(); kickRender();
        };
        img.src = url;
      }
    });
  }
  if (clearBtn) {
    clearBtn.addEventListener('click', e => {
      e.preventDefault();
      const layer = imageLayers[id]; if (!layer) return;
      _destroyLottie(layer);
      if (layer.imgEl instanceof HTMLVideoElement) layer.imgEl.pause();
      if (layer.imgUrl?.startsWith('blob:')) URL.revokeObjectURL(layer.imgUrl);
      _releaseGif(layer.imgEl);
      layer.imgEl = null; layer.imgUrl = null; layer.isVideo = false;
      layer.imgDisplayName = null;
      layer._gradeCache = null;
      const uploadLabelEl = document.getElementById(`${id}UploadLabel`);
      if (uploadLabelEl) uploadLabelEl.textContent = 'Upload image or video';
      if (uploadIcon) uploadIcon.className = 'bi bi-image text-muted';
      clearBtn.hidden = true;
      syncMediaThumb(id, { _imgEl: null, _videoEl: null });
      window.__tvDesktopNav?.hostMediaCard?.(id); // see the matching comment on clearImage's own call
      window.__tvDesktopNav?.syncLayerLabels?.();
      rebuildImageProxies(); // media cleared — drop the now-orphaned proxy so it isn't a ghost hit target
      saveSettings(); updateGenerateState(); kickRender();
    });
  }
}

// Re-populates every control on an ALREADY-BUILT card from the current
// imageLayers[id]. Values and visibility only — never creates the card, never
// attaches a listener to a long-lived element — so it is safe to call any
// number of times, on a card that is showing or hidden. Generic overlays needed
// this only once (their cards are pruned and remounted on every settings load).
function syncImageLayerPanel(id) {
  const card = document.querySelector(`.layer-card[data-layer="${id}"]`);
  const layer = imageLayers[id];
  if (!card || !layer) return;
  const fx = window.TrackVisEffects;

  // Lottie stickers: Adjust (grading), Motion and bgColor are not applied —
  // drawImageOverlayLayer skips all three — so hide the controls that reach
  // them. Assigned (not just set) so a layer that stops being a Lottie gets
  // them back. Must run before mountShapeControls, which owns the Adjust tab
  // button's visibility for shape layers.
  card.querySelectorAll(`[data-settings-tab="adjust"],[data-settings-tab="motion"],#${id}BgColorRow`)
    .forEach(el => { el.hidden = !!layer.isLottie; });

  mountShapeControls(card, id); // shape-panel.js; idempotent, also called from shapes-picker.js's place()

  // Motion select + card grid. Drift and Wobble are pulled from the options
  // for a shape layer — hand-tested against a real shape and reported as not
  // worth keeping ("these aren't too impressive anyways"), unlike on a photo
  // or video where they stay. A shape saved with either from before this
  // change falls back to Off rather than mounting on a motion it can no
  // longer pick again.
  if (layer.shape && (layer.motion === 'drift' || layer.motion === 'wobble')) layer.motion = 'off';
  const motSel = card.querySelector(`#${id}Motion`);
  if (fx && motSel) {
    const motionOptions = motionOptionsForImageLayer(id);
    fx.populateSelect(motSel, motionOptions, layer.motion || 'off');
    card.querySelector(`#${id}DriftRow`).hidden = (layer.motion !== 'drift');
    buildMotionCardGrid(card.querySelector(`#${id}MotionCardGrid`), motionOptions, layer.motion || 'off');
  }

  // Intro animation
  const introCheck = card.querySelector(`#${id}AnimateCheckMotion`);
  if (introCheck) introCheck.checked = layer.introAnimate ?? false;
  buildIntroAnimCardGrid(card.querySelector(`#${id}IntroAnimCardGrid`), `${id}AnimStyle`, layer.introAnimStyle || 'fade');

  // Sliders + badges. `?? el.defaultValue`, not `?? el.value`: on a re-sync the
  // element still holds the PREVIOUS state, which is the leak this exists to stop.
  imageLayerSliderSpecs(id).forEach(([sel, key, parse, fmt]) => {
    const el = card.querySelector(sel);
    if (!el) return;
    el.value = layer[key] ?? el.defaultValue;
    const badge = el.parentElement.querySelector('.slider-value');
    if (badge) badge.textContent = fmt(parseFloat(el.value));
  });

  const reactChk = card.querySelector(`#${id}ReactCheck`);
  if (reactChk) reactChk.checked = layer.motionReact ?? true;
  buildImageBlendCards(card, id, layer.blendMode || 'normal'); // grid + hidden select + Amount row
  syncImageLayerBgSwatch(id);

  // GL FX tab
  const glFxSel = card.querySelector(`#${id}GlFxSelect`);
  const glFxGrid = card.querySelector(`#${id}GlFxCardGrid`);
  if (glFxSel && glFxGrid && typeof GL_FX_OPTIONS !== 'undefined') {
    populateFxSelect(glFxSel, layer.fx?.effect ?? 'off');
    buildMotionCardGrid(glFxGrid, GL_FX_OPTIONS, layer.fx?.effect ?? 'off');
    renderLayerFxSettings(id);
  }

  // Pexels button — appConfig can land after the card is built, so this is a
  // sync-time read, not a build-time one.
  const pexelsBtn = card.querySelector(`#${id}PexelsBtn`);
  if (pexelsBtn && appConfig?.pexelsEnabled) pexelsBtn.hidden = false;

  // Media state. The else-branch is new: on a re-sync the card can be showing
  // the PREVIOUS layer's filename, so "no media" has to be painted, not skipped.
  const uploadLabel = card.querySelector(`#${id}UploadLabel`);
  const clearBtn = card.querySelector(`#${id}ClearBtn`);
  const uploadIcon = card.querySelector(`#${id}UploadIcon`);
  const media = !!layer.imgUrl;
  if (uploadLabel) uploadLabel.textContent = media
    ? (layer.imgDisplayName || layer.imgUrl.split('/').pop()?.slice(0, 22) || (layer.isVideo ? 'Video' : 'Image'))
    : 'Upload image or video';
  if (clearBtn) clearBtn.hidden = !media;
  if (uploadIcon) uploadIcon.className = !media ? 'bi bi-image text-muted'
    : layer.isVideo ? 'bi bi-play-circle text-muted' : 'bi bi-check2 text-success';
  // media-thumb.js expects photoLayers' _imgEl/_videoEl split; imageLayers
  // keeps one imgEl field disambiguated by isVideo, so adapt it here rather
  // than changing the shared module's contract for one caller.
  syncMediaThumb(id, layer.isVideo
    ? { _imgEl: null, _videoEl: layer.imgEl }
    : { _imgEl: layer.imgEl, _videoEl: null });
  applyLayerLockUI(id);   // a mounted card starts enabled — see applyLayerLockUI
  window.__tvDesktopEditor?.syncNavEyeStates?.();
}

function mountImageLayerPanel(id) {
  buildImageLayerPanelDOM(id); // no-ops if this id's card already exists
  syncImageLayerPanel(id);
  // AFTER the sync, not at the end of the builder: rebuildLayerNavItems reads a
  // layer's nav label and its is-layer-empty state out of `#${id}UploadLabel`
  // (desktop-editor.js:117 and :168), which syncImageLayerPanel is what paints.
  // Running it first labels a layer mounted WITH media — the scene-load path at
  // settings-snapshot.js:440 — as an empty "Image". This is the pre-split order.
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

function addImageLayer() {
  window.tvCapture?.('layer_added', { type: 'image' });
  const id = `img_${Date.now()}`;
  imageLayers[id] = { ...IMAGE_LAYER_DEFAULTS };
  imageLayerIds.push(id);
  // Grouped with any existing image layers, defaulting to the very FRONT of
  // layerOrder (== top of the stack, since drawFrame draws
  // [...layerOrder].reverse()) when this is the first one — same "appears on
  // top immediately" convention addTextLayer already uses. Used to insert
  // relative to 'photo' instead, on the theory that reverse() alone put
  // image layers above the background; that missed every SECONDARY photo
  // layer (Pexels overlays etc.), which can sit between 'photo' and the
  // front of the array and so still drew on top, burying the image layer
  // completely — confirmed live: a placed shape was 100% invisible, pixel-
  // verified, until this changed. Shapes are the first real UI path that
  // exercises this function, per ROADMAP.md's own note that it was
  // previously unreachable.
  // FIRST existing image layer's index, not last — array FRONT is the TOP
  // of the visual stack (see comment above), so inserting before the
  // frontmost one puts each newly-placed shape above every earlier one,
  // matching the "just-added things appear on top" convention every other
  // layer type in this app already has. Inserting after the LAST one (the
  // addTextLayer pattern this was first copied from) does the opposite for
  // an image cluster — confirmed live: a second shape placed on top of a
  // first one rendered BEHIND it instead.
  const firstImgIdx = layerOrder.findIndex(lid => isImageLayer(lid));
  const insertIdx = firstImgIdx >= 0 ? firstImgIdx : 0;
  layerOrder.splice(insertIdx, 0, id);
  mountImageLayerPanel(id);
  saveSettings(); kickRender();
  window.__tvDesktopEditor?.selectLayerTab?.(id);
  return id;
}

function addStickerLayer() {
  addImageLayer();
  const id = imageLayerIds[imageLayerIds.length - 1];
  if (!id) return;
  window._stickerLayerTarget = id;
  window._stickerLayerType = 'image';
  bootstrap.Modal.getOrCreateInstance(document.getElementById('stickerModal')).show();
}

function removeImageLayer(id) {
  const idx = imageLayerIds.indexOf(id);
  if (idx >= 0) imageLayerIds.splice(idx, 1);
  const loIdx = layerOrder.indexOf(id);
  if (loIdx >= 0) layerOrder.splice(loIdx, 1);
  _destroyLottie(imageLayers[id]);
  if (imageLayers[id]?.imgEl instanceof HTMLVideoElement) imageLayers[id].imgEl.pause();
  _releaseGif(imageLayers[id]?.imgEl);
  if (imageLayers[id]?.imgUrl?.startsWith('blob:')) URL.revokeObjectURL(imageLayers[id].imgUrl);
  delete imageLayers[id];
  document.querySelector(`.layer-card[data-layer="${id}"]`)?.remove();
  // Drop the Fabric proxy with the layer. Same reasoning as removeTextLayer:
  // an orphaned proxy is invisible but still a live, selectable hit target
  // pointing at data that no longer exists. Verified: without this, deleting
  // an image layer left its proxy on the canvas.
  rebuildImageProxies();
  saveSettings();
  kickRender();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  // Nav can still land on a sensible fallback panel, but nothing gets
  // selected ON CANVAS — the user deleted a layer, they didn't ask for
  // whichever one happened to slide into its slot. Same pattern New Scene
  // uses (syncFabric: false + explicit deselect) for the same reason.
  const nearest = layerOrder[loIdx] ?? layerOrder[loIdx - 1] ?? null;
  if (nearest) window.__tvDesktopEditor?.selectLayerTab?.(nearest, { syncFabric: false });
  window.__fabricOverlayDeselect?.();
}

function _destroyLottie(layer) {
  if (!layer) return;
  if (layer._lottieAnim) { try { layer._lottieAnim.destroy(); } catch (_) {} }
  if (layer._lottieContainer) { try { layer._lottieContainer.remove(); } catch (_) {} }
  layer._lottieAnim = null;
  layer._lottieCanvas = null;
  layer._lottieContainer = null;
  layer.isLottie = false;
}

async function applyLottieToImageLayer(id, lottieUrl, name) {
  const layer = imageLayers[id];
  if (!layer) return;
  // Clean up previous media
  _destroyLottie(layer);
  _releaseGif(layer.imgEl);
  if (layer.imgEl instanceof HTMLVideoElement) layer.imgEl.pause();
  if (layer.imgUrl?.startsWith('blob:')) URL.revokeObjectURL(layer.imgUrl);

  // Fetch the Lottie JSON
  let jsonData;
  try {
    const r = await fetch(lottieUrl);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    jsonData = await r.json();
  } catch (err) {
    console.warn('[lottie] fetch failed:', err);
    return;
  }
  if (!window.lottie) { console.warn('[lottie] lottie-web not loaded'); return; }

  // Lottie canvas renderer requires a real DOM container — it creates its own <canvas> inside it.
  // Park it off-screen so it's in the DOM but invisible.
  const container = document.createElement('div');
  container.style.cssText = 'position:fixed;left:-9999px;top:0;width:512px;height:512px;pointer-events:none;overflow:hidden;';
  document.body.appendChild(container);

  const anim = window.lottie.loadAnimation({
    container,
    renderer: 'canvas',
    loop: true,
    autoplay: false,
    animationData: jsonData,
    rendererSettings: { clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' },
  });

  // With animationData (not a path), lottie sets up synchronously — canvas is ready immediately.
  const lottieCanvas = container.querySelector('canvas');
  if (!lottieCanvas) {
    console.warn('[lottie] canvas not created by lottie renderer');
    anim.destroy();
    container.remove();
    return;
  }

  // imgEl points to lottie's canvas so drawImageOverlayLayer can composite it
  layer.imgEl = lottieCanvas;
  layer.imgUrl = lottieUrl;
  layer.imgDisplayName = name;
  layer.isVideo = false;
  layer.isLottie = true;
  layer.bgColor = null;
  layer._gradeCache = null;
  layer._lottieAnim = anim;
  layer._lottieCanvas = lottieCanvas;
  layer._lottieContainer = container;
  layer._lottieFps = anim.frameRate || 30;
  layer._lottieFrames = anim.totalFrames || 60;
  rebuildImageProxies(); // imgEl now points at a sized canvas — proxy can be built

  // Render frame 0 immediately so the canvas has valid pixels
  anim.goToAndStop(0, true);

  saveSettings();
  updateGenerateState();
  kickRender();

  const lbl = document.getElementById(`${id}UploadLabel`);
  if (lbl) lbl.textContent = name.length > 22 ? name.slice(0, 22) + '…' : name;
  window.__tvDesktopNav?.syncLayerLabels?.();
  const clearBtn = document.getElementById(`${id}ClearBtn`);
  if (clearBtn) clearBtn.hidden = false;
  const uploadIcon = document.getElementById(`${id}UploadIcon`);
  if (uploadIcon) uploadIcon.className = 'bi bi-check2 text-success';
}

function applyVideoToImageLayer(id, url, name) {
  const layer = imageLayers[id];
  if (!layer) return;
  url = proxiedMediaUrl(url); // same-origin proxy — see applyLoadedVideo
  if (layer.imgEl instanceof HTMLVideoElement) layer.imgEl.pause();
  if (layer.imgUrl?.startsWith('blob:')) URL.revokeObjectURL(layer.imgUrl);
  const vid = document.createElement('video');
  vid.muted = true; vid.loop = true; vid.playsInline = true; vid.crossOrigin = 'anonymous';
  vid.src = url;
  vid.play().catch(() => {});
  // videoWidth/videoHeight (which the proxy needs for its aspect) aren't
  // available until the first frame decodes.
  vid.addEventListener('loadeddata', () => { rebuildImageProxies(); kickRender(); }, { once: true });
  layer.imgEl = vid; layer.imgUrl = url; layer.isVideo = true;
  layer.imgDisplayName = name || null;
  const displayName = name ? (name.length > 22 ? name.slice(0, 22) + '…' : name) : 'Video';
  const uploadLabel = document.getElementById(`${id}UploadLabel`);
  const uploadIcon = document.getElementById(`${id}UploadIcon`);
  const clearBtn = document.getElementById(`${id}ClearBtn`);
  if (uploadLabel) uploadLabel.textContent = displayName;
  if (uploadIcon) uploadIcon.className = 'bi bi-play-circle text-muted';
  if (clearBtn) clearBtn.hidden = false;
  window.__tvDesktopEditor?.syncNavEyeStates?.();
  window.__tvDesktopNav?.syncLayerLabels?.();
  saveSettings(); kickRender();
}

// ──────────────────────────────────────────────────────────────────────────────
// Photo layer system: dynamic builder, mount, sync

// Writes for the PRIMARY photo layer.
//
// Each of these used to assign twice — the module global AND
// photoLayers.photo — which is exactly the duplication that made the two able
// to disagree. The layer is authoritative now (the draw path, the UI and the
// save all read it), so each setter writes the layer once and
// syncPrimaryPhotoGlobalsFromLayer pushes the value out to the globals that
// still have readers. When those readers are gone the sync call goes with them
// and nothing else here changes.
//
// setPrimary is the shape every simple field wants: write, mirror, persist.
// The handful with extra work (cache invalidation, a UI refresh, a mode helper)
// pass it in.
function setPrimary(key, v, after) {
  const P = photoLayers.photo;
  if (!P) return;
  P[key] = v;
  syncPrimaryPhotoGlobalsFromLayer();
  after?.();
  saveSettings();
}

const PHOTO_SETTERS = {
  // Placement. Without these, writePhotoLayerProp('photo', 'frame', ...) hits
  // PHOTO_SETTERS[key]?.() and silently does nothing — so the Fill artboard
  // button no-opped on the primary layer, and the overlay's gesture COMMIT
  // no-opped too. Dragging appeared to work only because the live-update path
  // assigns to the layer directly and saveSettings then caught the mutation.
  frame:           v => setPrimary('frame', v),
  content:         v => setPrimary('content', v),
  rotation:        v => setPrimary('rotation', v),
  exposure:        v => setPrimary('exposure', v),
  brightness:      v => setPrimary('brightness', v),
  contrast:        v => setPrimary('contrast', v),
  saturation:      v => setPrimary('saturation', v),
  warmth:          v => setPrimary('warmth', v),
  motion:          v => setImgMotionMode(v),
  texture:         v => setImgTextureMode(v),
  motionReact:      v => setPrimary('motionReact', v),
  motionIntensity:  v => setPrimary('motionIntensity', v),
  driftSpeed:      v => setPrimary('driftSpeed', v),
  pixelBlock:      v => setPrimary('pixelBlock', v, () => window.TrackVisEffects?.invalidatePhotoFxCache?.()),
  tornEdgeSpeed:   v => setPrimary('tornEdgeSpeed', v),
  // frame/content need entries here because the Fabric overlay writes back
  // through writePhotoLayerProp for EVERY layer including 'photo'; without them
  // a primary-photo drag or scale silently no-ops (it did — see git log).
  introAnimate:    v => setPrimary('introAnimate', v),
  introAnimStyle:       v => setPrimary('introAnimStyle', normalizeAnimStyle(v, photoLayers.photo?.introAnimStyle)),
  rotation:        v => { setRotation('img', v); setPrimary('rotation', v); },
  opacity:            v => setPrimary('opacity', v, kickRender),
  blendMode:          v => setPrimary('blendMode', v, kickRender),
};

// Any write that changes a layer's SIZE has to re-clamp its focus.
//
// A photo layer stores no position — only a focus fraction, mapped as
// `near edge = (extent - size) * focus`. So the same fraction means a different
// place at a different size: shrink the layer and it slides. The MIN_REACH
// guarantee ("at least 40px stays on the artboard so you can grab it again")
// is stated in pixels, and therefore has to be re-asserted whenever size moves.
//
// The layer's centre in artboard px, or null if its media isn't measurable yet.
// Re-solve focus after a size change so the layer stays put, then re-apply the
// reach rule.
//
// Holding the focus FRACTION constant across a resize is what made the Inset
// slider feel unpredictable: focus maps to `near edge = (extent - size) * focus`,
// so it anchors the layer's near EDGE, not the layer. Shrink a layer whose focus
// is near 1 and it lunges across the artboard. Anchoring the centre instead is
// what every editor does, and it is what a corner drag already does implicitly
// by scaling about the opposite corner.
//
// `centreBefore` is captured by the caller BEFORE the size actually changes —
// it cannot be recovered afterwards, since the old size is gone.
function writePhotoLayerProp(layerId, key, val) {
  if (layerId === 'photo') {
    PHOTO_SETTERS[key]?.(val);
  } else {
    const pl = photoLayers[layerId];
    if (!pl) return;
    pl[key] = val;
    if (key === 'texture') {   // was 'imgTexture' — never matched, caches went stale
      pl._tornEdgeCache = null;
      pl._gradeCache = { key: '', canvas: null };
      window.TrackVisEffects?.invalidatePhotoFxCache?.();
    }
    saveSettings();
    kickRender();
  }
}


// Repaint every surface that shows a layer's lock state, from the stored data.
//
// There are three of them and they used to be updated independently: the nav
// row's padlock (repainted only by its own click handler), the on-canvas
// toolbar's padlock (repainted only by ITS own click handler), and the panel's
// controls (disabled only inside setLayerLocked). So locking from one place
// left the other two showing the opposite — reported as "clicking lock on the
// mini menu above an image doesn't trigger the lock in the layer panel and
// vice versa".
//
// Also called when a panel is mounted, because a freshly built card starts with
// every control enabled: duplicating a locked layer produced a card that looked
// fully editable even though the data said locked.
/**
 * Reflect a layer's lock in its UI.
 *
 * Called from MOUNT as well as from the lock toggle: a freshly built card
 * starts fully enabled, so a layer restored in the locked state used to have
 * lock in its data and nothing disabled on screen until you toggled it.
 * duplicateLayer already worked around that individually; mounting is where it
 * belongs, so every entry point (restore, add, duplicate, ratio rebuild) is
 * covered by one call.
 */
function applyLayerLockUI(id) {
  const locked = id === 'wave'
    ? !!waveLocked
    : !!(textLayers[id] || photoLayers[id] || imageLayers[id])?.locked;

  // The wave's controls live in a plain #waveSection div, not a .layer-card, so
  // it needs its own selector; every other layer type renders inside
  // .layer-card[data-layer="id"].
  // The drawer BORROWS live DOM out of the layer card (mask grid, media card),
  // and a borrowed node is no longer a descendant of it — so scoping this
  // sweep to the card left all 28 shape tiles live on a locked layer. Each
  // host stamps data-layer with what it holds: ownership, not containment.
  const roots = id === 'wave'
    ? ['#waveSection']
    : [`.layer-card[data-layer="${id}"]`,
       `#drawerMaskHost[data-layer="${id}"]`,
       `#assetsCurrentHost[data-layer="${id}"]`];
  const selector = roots
    .flatMap(r => [`${r} input`, `${r} select`, `${r} button`])
    .join(', ');
  document.querySelectorAll(selector)
    .forEach(el => { if (!el.classList.contains('tv-lock')) el.disabled = locked; });
  // The sweep above is imperative and therefore ORDER-DEPENDENT: it only
  // disables controls that exist when it runs, and this app builds controls
  // from many places at many times (mount, async mask catalogue, motion/FX
  // grid rebuilds, settings restore). Four separate builders were found racing
  // it. This class is the declarative backstop — pointer-events on the card
  // covers every control it will ever contain, including ones built later, so
  // correctness stops depending on call order. The sweep stays for keyboard
  // and assistive tech, which pointer-events does not address.
  const cardEl = document.querySelector(`.layer-card[data-layer="${id}"]`);
  if (cardEl) {
    cardEl.classList.toggle('is-locked', locked);
    // `inert` rather than pointer-events alone: it also removes the subtree
    // from the tab order and from assistive tech, so a control the sweep
    // missed cannot be reached by keyboard either.
    cardEl.inert = locked;
  }

  window.__tvDesktopEditor?.syncNavLockStates?.();
  window.__fabricOverlaySyncToolbar?.();
  // Fourth lock surface: the contextual toolbar. Its verbs are not panel
  // controls, so the `disabled` sweep above does not reach them.
  window.__tvDesktopNav?.syncCtxToolbar?.();
}

function mountPhotoLayerPanel(id) {
  const list = document.getElementById('photoLayerList');
  if (!list) return;
  if (document.querySelector(`.layer-card[data-layer="${id}"]`)) {
    // Already mounted — just sync UI. The lock still has to be re-asserted:
    // the primary photo layer's card is static markup in index.html, so it
    // ALWAYS takes this path and never reached the call at the end of this
    // function. That is why a restored lock disabled every secondary layer and
    // left the primary one fully editable.
    syncPhotoLayerUI(id);
    applyLayerLockUI(id);
    return;
  }
  // Initialize layer state if missing. There used to be a separate `id ===
  // 'photo'` branch here that seeded the object from the module globals
  // (imgFit, imgFocusX, …) — it is gone because it can no longer run:
  // photoLayers.photo exists from module init and is never deleted, so this
  // guard is only ever true for a secondary layer.
  if (!photoLayers[id]) photoLayers[id] = makePhotoLayer();

  const div = document.createElement('div');
  div.innerHTML = buildPhotoLayerPanelHTML(id).trim();
  const card = div.firstElementChild;
  list.appendChild(card);
  refreshIcons(card); // Fit-to-image / Fill-artboard use Lucide, not Bootstrap Icons

  // Register slider badges
  const photoSliderDefs = [
    [`${id}ExposureSlider`,       v => (v > 0 ? '+' : '') + v],
    [`${id}BrightnessSlider`,     v => v + '%'],
    [`${id}ContrastSlider`,       v => v + '%'],
    [`${id}SaturationSlider`,     v => v + '%'],
    [`${id}WarmthSlider`,         v => (v > 0 ? '+' : '') + v],
    [`${id}ReactSlider`,          v => v + '%'],
    [`${id}InsetScaleSlider`,     v => Math.round(v * 100) + '%'],
    [`${id}InsetBgOpacitySlider`, v => Math.round(v * 100) + '%'],
    [`${id}InsetBgExposureSlider`,v => (v > 0 ? '+' : '') + v],
    [`${id}InsetBgContrastSlider`,v => v + '%'],
    [`${id}InsetBgSaturationSlider`, v => v + '%'],
    [`${id}InsetBgWarmthSlider`,  v => (v > 0 ? '+' : '') + v],
    [`${id}PixelBlockSlider`,     v => String(v)],
    [`${id}DriftSpeedSlider`,     v => parseFloat(v).toFixed(1) + '×'],
    [`${id}OpacitySlider`,        v => Math.round(v * 100) + '%'],
  ];
  for (const [elId, fmt] of photoSliderDefs) {
    SLIDER_FMT[elId] = fmt;
    const el = card.querySelector(`#${elId}`);
    if (!el) continue;
    const span = el.parentElement.querySelector('.slider-value');
    if (!span) continue;
    const update = () => { span.textContent = fmt(el.value); };
    el.addEventListener('input', update);
    update();
    sliderBadges.push(update);
  }

  // File input handler
  const fileInput = card.querySelector(`#${id}ImgInput`);
  fileInput?.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type.startsWith('video/') && rejectOversizeVideo(file)) { e.target.value = ''; return; }
    const url = URL.createObjectURL(file);
    if (file.type.startsWith('video/')) {
      // The original plays immediately; the downscaled copy replaces it in
      // the background. See startVideoProxy — the wait is meant to be
      // invisible, not short.
      applyLoadedVideo(url, file.name, { revoke: false, persist: true, layerId: id });
      // Adopt the audio only when the scene has none — an existing track was a
      // deliberate choice, so the layer offers a swap instead. NOT chained on
      // startVideoProxy: decoding needs the bytes we already hold, not the
      // proxy a minute away, and waiting left the video silent for the encode.
      if (!audioBuf) void useLayerAudio(id, file).then(ok => { if (ok) syncPhotoLayerUI(id); });
      void startVideoProxy(id, file);
    } else {
      const img = new Image();
      const animated = await sniffAnimated(file, file.name);
      if (animated) img.dataset.tvAnimated = '1'; // keep blob URL alive so frames decode
      img.onload = () => {
        if (!animated) URL.revokeObjectURL(url);
        applyLoadedImage(img, file.name, { layerId: id, sessionBlob: file });
      };
      img.onerror = () => URL.revokeObjectURL(url);
      img.src = url;
    }
  });

  // Clear button
  card.querySelector(`#${id}ClearBtn`)?.addEventListener('click', () => clearImage(id));

  // One button for every source. Which library the media comes from is a
  // question for the chooser, not for the layer panel — see media-source.js.
  card.querySelector(`#${id}ReplaceBtn`)?.addEventListener('click', () => openMediaSourceChooser(id));
  card.querySelector(`#${id}TrimBtn`)?.addEventListener('click', () => openVideoTrim(id));
  card.querySelector(`#${id}UseAudioBtn`)?.addEventListener('click', async () => {
    if (await useLayerAudio(id)) { showToast('Now using this video\u2019s audio.'); syncPhotoLayerUI(id); }
  });

  // The color control, if this layer already holds a streaming mark.
  initIconLayerPanel(card, id);
  mountMaskGrid(card, id); // Shape grid, with Fit to image / Fill artboard

  // Sticker button (photo layers)
  card.querySelector(`#${id}StickerBtn`)?.addEventListener('click', () => {
    window._stickerLayerTarget = id;
    window._stickerLayerType = 'photo';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('stickerModal')).show();
  });

  // Adjust sliders
  card.querySelector(`#${id}ExposureSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'exposure', parseFloat(e.target.value)));
  card.querySelector(`#${id}BrightnessSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'brightness', parseFloat(e.target.value)));
  card.querySelector(`#${id}ContrastSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'contrast', parseFloat(e.target.value)));
  card.querySelector(`#${id}SaturationSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'saturation', parseFloat(e.target.value)));
  card.querySelector(`#${id}WarmthSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'warmth', parseFloat(e.target.value)));

  // Fill artboard: snap the mask back to the whole frame. This is the only
  // capability the retired Full/Inset pills had that a crop gesture cannot
  // express, so it survives them as a single button.
  // Fit to image: the way back from a crop. Reshapes the frame to the media's
  // own aspect and clears the crop, keeping the frame's centre and area so the
  // layer changes shape without jumping or resizing.
  card.querySelector(`#${id}FitFrameBtn`)?.addEventListener('click', () => {
    const layer = photoLayers[id];
    const media = getPhotoLayerMediaSize(id);
    if (!layer?.frame || !media) return;
    const fitted = fitFrameToMedia(layer.frame, canvas.width, canvas.height, media.width, media.height);
    writePhotoLayerProp(id, 'frame', fitted.frame);
    writePhotoLayerProp(id, 'content', fitted.content);
    onFrameGeometryChanged();
  });

  card.querySelector(`#${id}FillFrameBtn`)?.addEventListener('click', () => {
    const layer = photoLayers[id];
    if (!layer) return;
    writePhotoLayerProp(id, 'frame', { ...FULL_FRAME });
    writePhotoLayerProp(id, 'content', clampContent(layer.content || DEFAULT_CONTENT));
    onFrameGeometryChanged();
  });

  // Opacity slider
  const opacitySlider = card.querySelector(`#${id}OpacitySlider`);
  if (opacitySlider) {
    const layerState = id === 'photo' ? photoLayers.photo : photoLayers[id];
    opacitySlider.value = layerState?.opacity ?? 1.0;
    opacitySlider.addEventListener('input', e => writePhotoLayerProp(id, 'opacity', parseFloat(e.target.value)));
  }

  // Blend mode card grid
  const blendGrid = card.querySelector(`#${id}BlendGrid`);
  if (blendGrid) {
    const getLayerBlend = () => (id === 'photo' ? photoLayers.photo : photoLayers[id])?.blendMode ?? 'normal';
    function buildPhotoBlendCards(currentVal) {
      blendGrid.innerHTML = '';
      BLEND_MODE_OPTIONS.forEach(({ value, label, icon }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'motion-card' + (value === currentVal ? ' active' : '');
        btn.dataset.value = value;
        btn.innerHTML = `<i data-lucide="${icon}" class="motion-card-icon" aria-hidden="true"></i><span>${label}</span>`;
        btn.addEventListener('click', () => {
          writePhotoLayerProp(id, 'blendMode', value);
          buildPhotoBlendCards(value);
        });
        blendGrid.appendChild(btn);
      });
      window.TVIcons?.refresh(blendGrid);
    }
    buildPhotoBlendCards(getLayerBlend());
  }

  // Motion sliders/selects
  const motSel = card.querySelector(`#${id}MotionSelect`);
  motSel?.addEventListener('change', e => writePhotoLayerProp(id, 'motion', e.target.value));
  card.querySelector(`#${id}DriftSpeedSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'driftSpeed', parseFloat(e.target.value)));
  card.querySelector(`#${id}ReactCheck`)?.addEventListener('change', e => writePhotoLayerProp(id, 'motionReact', e.target.checked));
  card.querySelector(`#${id}ReactSlider`)?.addEventListener('input', e => writePhotoLayerProp(id, 'motionIntensity', parseFloat(e.target.value)));

  // Intro anim toggle
  card.querySelector(`#${id}AnimateCheckMotion`)?.addEventListener('change', e => writePhotoLayerProp(id, 'introAnimate', e.target.checked));

  // Intro anim style select (hidden, driven by card grid)
  card.querySelector(`#${id}AnimStyle`)?.addEventListener('change', e => writePhotoLayerProp(id, 'introAnimStyle', e.target.value));

  // FX select → GPU per-layer effect
  const texSel = card.querySelector(`#${id}TextureSelect`);
  texSel?.addEventListener('change', e => applyLayerFxSelection(id, e.target.value));

  // Build card grids + populate selects
  const fx = window.TrackVisEffects;
  const state = photoLayers[id];
  const fxEffect = photoLayers[id]?.texture === 'grunge' ? 'tornEdges' : ((photoLayers[id]?.fx?.effect) ?? 'off');
  if (fx) {
    fx.populateSelect(motSel, fx.IMG_MOTION_OPTIONS, state?.motion ?? 'off');
    buildMotionCardGrid(card.querySelector(`#${id}MotionCardGrid`), getVisibleMotionOptions(), state?.motion ?? 'off');
    buildIntroAnimCardGrid(card.querySelector(`#${id}IntroAnimCardGrid`), `${id}AnimStyle`, state?.introAnimStyle ?? 'fade');
  }
  populateFxSelect(texSel, fxEffect, PHOTO_FX_OPTIONS);
  buildMotionCardGrid(card.querySelector(`#${id}FxCardGrid`), PHOTO_FX_OPTIONS, fxEffect);
  renderLayerFxSettings(id);

  // Visibility checkbox
  card.querySelector(`#${id}Visible`)?.addEventListener('change', e => {
    if (id === 'photo') { /* photo visibility not yet gated */ return; }
    const pl = photoLayers[id];
    if (pl) pl.visible = e.target.checked;
    saveSettings();
    kickRender();
  });

  syncPhotoLayerUI(id);
  applyLayerLockUI(id);   // a mounted card starts enabled — see applyLayerLockUI
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
}

function addPhotoLayer() {
  window.tvCapture?.('layer_added', { type: 'photo' });
  const newId = `photo_${Date.now()}`;
  photoLayerIds.push(newId);
  photoLayers[newId] = makePhotoLayer();
  if (!layerOrder.includes(newId)) layerOrder.splice(photoInsertIndex(layerOrder, isPhotoLayer), 0, newId);
  mountPhotoLayerPanel(newId);
  saveSettings();
  kickRender();
  rebuildPhotoProxies();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  window.__tvDesktopEditor?.selectLayerTab?.(newId);
  return newId;
}

function removePhotoLayer(id) {
  const idx = photoLayerIds.indexOf(id);
  if (idx === -1) return;
  // Before the layer goes: if it was supplying the scene's audio, that audio
  // goes with it. Falling back to silence is the honest outcome — whatever
  // track preceded it is not recoverable from here.
  dropLayerAudioIfOwned(id);
  cancelProxy(id); // as in clearImage: nothing left to optimise for a dead layer

  photoLayerIds.splice(idx, 1);
  const pl = photoLayers[id];
  if (pl?._videoEl) { try { pl._videoEl.pause(); } catch (_) {} }
  if (id === 'photo') {
    // Reset all globals so bgColor becomes the sole background
    if (bgVideoUrl?.startsWith('blob:')) URL.revokeObjectURL(bgVideoUrl);
    bgImage = null; bgVideo = null; bgVideoUrl = null; bgVideoDisplayName = null;
    // The globals used to be reset field-by-field here, duplicating
    // PHOTO_LAYER_DEFAULTS in a second place that had to be kept in step (and
    // was already drifting — this list hardcoded values rather than reading the
    // defaults). photoLayers.photo is reset to makePhotoLayer() below, so the
    // globals are simply derived from it afterwards.
    invalidateTornEdgeCache(); invalidateGradeCache();
    void sessionDelete?.(SESSION_IMAGE_KEY);
    void sessionDelete?.(SESSION_VIDEO_KEY);
  } else {
    void sessionDelete?.(`img-${id}`);
    void sessionDelete?.(`vid-${id}`);
  }
  // The primary layer is reset, not removed: "removing" it means falling back
  // to a plain bgColor background, which the globals-reset branch above has
  // already done. Deleting the object would break the invariant that
  // photoLayers.photo always exists (see its declaration) — and it would be
  // recreated by the next write anyway, just lazily and inconsistently.
  if (id === 'photo') { photoLayers.photo = makePhotoLayer({ visible: false }); syncPrimaryPhotoGlobalsFromLayer(); } // nothing left to draw
  else delete photoLayers[id];
  const loIdx = layerOrder.indexOf(id);
  if (loIdx !== -1) layerOrder.splice(loIdx, 1);
  document.querySelector(`.layer-card[data-layer="${id}"]`)?.remove();
  saveSettings();
  kickRender();
  rebuildPhotoProxies(); // drop this layer's proxy (and the primary's, if id==='photo' reset the globals back to empty)
  updateGenerateState();
  updateHint();
  window.__tvDesktopEditor?.rebuildLayerNavItems?.();
  // Nav can still land on a sensible fallback panel, but nothing gets
  // selected ON CANVAS — the user deleted a layer, they didn't ask for
  // whichever one happened to slide into its slot. Same pattern New Scene
  // uses (syncFabric: false + explicit deselect) for the same reason.
  const nearest = layerOrder[loIdx] ?? layerOrder[loIdx - 1] ?? null;
  if (nearest) window.__tvDesktopEditor?.selectLayerTab?.(nearest, { syncFabric: false });
  window.__fabricOverlayDeselect?.();
}

// ──────────────────────────────────────────────────────────────────────────────

// Throttled: saveSettings() is called from 100+ sites, including every
// mousemove tick while dragging a layer (no per-call throttling at those call
// sites) — building a full settings snapshot, JSON.stringify-ing it, and a
// synchronous localStorage write on every single pixel of drag movement was a
// real, measured contributor to drag lag (profiled independent of the GPU
// rendering pipeline). Trailing-edge throttle: rapid calls coalesce into one
// write ~SAVE_SETTINGS_THROTTLE_MS later, always capturing the latest state
// (saveSettingsNow reads live globals, not arguments). mouseup handlers call
// saveSettings() explicitly for a guaranteed final persist — that call may
// itself be coalesced into an already-pending trailing write, delaying the
// save by at most one throttle window, which is imperceptible for a
// background persistence operation.
const SAVE_SETTINGS_THROTTLE_MS = 150;
let _saveSettingsTimer = null;
let _saveSettingsLastRun = 0;
let _saveSettingsWarned = false;

// Undo/redo rides the snapshot saveSettingsNow already builds every commit —
// no separate capture path, no instrumenting every drag/panel call site.
// Checkpoints are debounced independently of the 150ms save throttle so a
// multi-second drag becomes one undo step, not a dozen.
//
// MEDIA IDENTITY. A layer's image/video element is runtime state and cannot
// be serialised, so undo needs some way to pair a snapshot with the exact
// elements that were live when it was taken. Two earlier attempts tried to
// do that by WHEN the capture ran, and both were wrong:
//
//   1. Capture eagerly, when a state first became current. Broke the very
//      first checkpoint, which is taken at page load before async image
//      loads have resolved — so undoing all the way back always re-fetched.
//   2. Capture lazily, at commit time (500ms later), on the reasoning that
//      a geometry/style edit never touches _imgEl so "now" and "then" agree.
//      That is exactly false when the edit IS a media swap: the old JSON got
//      paired with the NEW element, so undoing a swap restored the old
//      layer data while leaving the new image on screen.
//
// A token fixes it by construction rather than by timing. `mediaToken` is a
// plain (non-underscore) field, so it rides inside the snapshot itself, and
// the registry maps it back to the element. Whenever the capture runs, the
// snapshot and its media agree, because they are the same object graph.
const UNDO_DEBOUNCE_MS = 500;
const MEDIA_REGISTRY_MAX = 300;
const undoStack = createUndoStack();
let _undoDebounceTimer = null;
let _lastUndoJson = null;
let _suppressUndoCapture = false;
let _mediaTokenSeq = 0;
const _mediaRegistry = new Map(); // token -> { imgEl, videoEl }

/** Give every layer holding live media a token, before the snapshot is built
 *  from it. Re-tokenises only when the element itself changed, so a token is
 *  stable across the many saves a drag produces. */
function syncMediaTokens() {
  const register = (layer, media) => {
    const cur = layer.mediaToken ? _mediaRegistry.get(layer.mediaToken) : null;
    if (cur && cur.imgEl === media.imgEl && cur.videoEl === media.videoEl) return;
    layer.mediaToken = `m${++_mediaTokenSeq}`;
    _mediaRegistry.set(layer.mediaToken, media);
  };
  for (const id of photoLayerIds) {
    const pl = photoLayers[id];
    if (!pl) continue;
    if (!pl._imgEl && !pl._videoEl) { pl.mediaToken = null; continue; }
    register(pl, { imgEl: pl._imgEl || null, videoEl: pl._videoEl || null });
  }
  for (const id of imageLayerIds) {
    const il = imageLayers[id];
    if (!il) continue;
    if (!il.imgEl) { il.mediaToken = null; continue; }
    register(il, { imgEl: il.imgEl, videoEl: null });
  }
  // Bounded: Map preserves insertion order, so the oldest tokens go first.
  // Anything evicted simply falls back to the normal reload path.
  while (_mediaRegistry.size > MEDIA_REGISTRY_MAX) {
    _mediaRegistry.delete(_mediaRegistry.keys().next().value);
  }
}

function scheduleUndoCheckpoint(newJson) {
  if (_suppressUndoCapture) return;
  if (_lastUndoJson === null) { _lastUndoJson = newJson; return; }
  if (newJson === _lastUndoJson) return;
  const previousJson = _lastUndoJson;
  clearTimeout(_undoDebounceTimer);
  _undoDebounceTimer = setTimeout(() => {
    // A stack entry is just the JSON: each layer's mediaToken is already
    // inside it, and _mediaRegistry resolves that back to the element. No
    // separate media capture, and so no way for the two to disagree.
    undoStack.commit(previousJson);
    _lastUndoJson = newJson;
    syncUndoRedoButtons();
  }, UNDO_DEBOUNCE_MS);
}

function syncUndoRedoButtons() {
  const undoBtn = document.getElementById('undoBtn');
  const redoBtn = document.getElementById('redoBtn');
  if (undoBtn) undoBtn.disabled = !undoStack.canUndo();
  if (redoBtn) redoBtn.disabled = !undoStack.canRedo();
}

function applyUndoSnapshot(json) {
  _suppressUndoCapture = true;
  try {
    applySettingsObject(JSON.parse(json), makeSettingsCtx(), { preserveMedia: true, mediaByToken: _mediaRegistry });
  } finally {
    _suppressUndoCapture = false;
  }
  _lastUndoJson = json;
  rebuildAllProxies?.();
  onFrameGeometryChanged?.();
  kickRender();
  syncUndoRedoButtons();
  saveSettingsNow();
}

function currentUndoEntry() {
  syncMediaTokens();
  return JSON.stringify(window.__tvApp.buildSettingsSnapshot());
}

function performUndo() {
  const target = undoStack.undo(currentUndoEntry());
  if (target !== null) applyUndoSnapshot(target);
}

function performRedo() {
  const target = undoStack.redo(currentUndoEntry());
  if (target !== null) applyUndoSnapshot(target);
}

function saveSettings() {
  // Settings-panel controls (align, size, rotate, inset-scale, etc.) mutate
  // layer data directly without going through the Fabric proxy — resync the
  // currently-selected proxy on every edit so its on-canvas selection box
  // never goes stale. Cheap (single object), so no throttle needed here
  // even though the persistence below is throttled.
  window.__fabricOverlayResyncActiveProxy?.();
  const now = Date.now();
  const elapsed = now - _saveSettingsLastRun;
  if (elapsed >= SAVE_SETTINGS_THROTTLE_MS) {
    _saveSettingsLastRun = now;
    saveSettingsNow();
  } else if (!_saveSettingsTimer) {
    _saveSettingsTimer = setTimeout(() => {
      _saveSettingsTimer = null;
      _saveSettingsLastRun = Date.now();
      saveSettingsNow();
    }, SAVE_SETTINGS_THROTTLE_MS - elapsed);
  }
}

function saveSettingsNow() {
  if (EMBED_MODE) return;
  try {
    captureRatioLayout(currentRatio);
    // Before the snapshot is built, not after: the token has to be on the
    // layer for buildSettingsSnapshot to serialise it.
    syncMediaTokens();
    const snapshot = buildSettingsSnapshot({
      waveStyle, waveVisible, waveColor, waveSize, waveHeight, waveOpacity, waveGlow,
      // Flat img*/insetBg* fields are the LEGACY save shape: older builds and
      // templates describe the primary photo only this way, and
      // applySettingsObject falls back to them when photoLayersData.photo is
      // absent. Serialised FROM the layer now, not from the globals that mirror
      // it, so a save cannot disagree with itself depending which half is read.
      ...primaryPhotoFlatFields(),
      sceneBeatFlash, sceneBeatFlashIntensity,
      waveX, waveY, waveLocked, currentRatio, clipStart, clipDuration, audioOrigin,
      bgColor,
      textAlignMode, textShadowEnabled, lastColor, textLayers, introOrder, layerOrder,
      introAnimEnabled, waveAnimate, introDurationMs,
      introCharSplit, introCharDurationMs, introCharStagger,
      bgVideoUrl, bgVideoDisplayName,
    ratioLayouts,
      layerIds, imageLayerIds, imageLayers,
      photoLayerIds, photoLayers,
    });
    const json = JSON.stringify(snapshot);
    localStorage.setItem(STORAGE_KEY, json);
    scheduleUndoCheckpoint(json);
    _saveSettingsWarned = false;
  } catch (err) {
    // This used to be a silent no-op. A single failure anywhere in the
    // snapshot/serialize/persist chain (a quota-exceeded localStorage write,
    // a serialization edge case) killed BOTH local and cloud persistence for
    // every edit after it, with nothing thrown to the console and nothing
    // shown on screen — confirmed live: a real scene never reached Supabase
    // at all, and reload silently reverted to the last save that HAD landed,
    // many edits earlier. One toast per failure streak, not per throttled
    // call, so a persistent failure doesn't spam every ~150ms.
    console.error('[saveSettings] failed, changes are NOT saved:', err);
    window.tvCaptureError?.(err, { where: 'saveSettingsNow' });
    if (!_saveSettingsWarned) {
      _saveSettingsWarned = true;
      showToast('Couldn’t save your changes — check your connection or storage space.', 'save-settings-failed');
    }
  }
}

/**
 * Returns a live context object used by applySettingsObject (imported from
 * settings-snapshot.js). The ctx object provides get/set accessors for every
 * mutable variable in main.js, direct refs for mutable objects, function refs,
 * and constants — all resolved at call time via closures over the module-level
 * `let` variables.
 */
function makeSettingsCtx() {
  return {
    // Passed in rather than reached for via window.__tvApp: the boot restore
    // runs during this module's evaluation, before __tvApp is assigned, so a
    // global lookup was undefined exactly when it mattered.
    applyLayerLockUI,
    // Primitive variable accessors (get reads the live let var; set writes it)
    get waveStyle() { return waveStyle; }, set waveStyle(v) { waveStyle = v; },
    get waveVisible() { return waveVisible; }, set waveVisible(v) { waveVisible = v; },
    get waveColor() { return waveColor; }, set waveColor(v) { waveColor = v; },
    get waveSize() { return waveSize; }, set waveSize(v) { waveSize = v; },
    get waveHeight() { return waveHeight; }, set waveHeight(v) { waveHeight = v; },
    get waveOpacity() { return waveOpacity; }, set waveOpacity(v) { waveOpacity = v; },
    get waveGlow() { return waveGlow; }, set waveGlow(v) { waveGlow = v; },
    get waveX() { return waveX; }, set waveX(v) { waveX = v; },
    get waveY() { return waveY; }, set waveY(v) { waveY = v; },
    get waveLocked() { return waveLocked; }, set waveLocked(v) { waveLocked = v; },
    get clipStart() { return clipStart; }, set clipStart(v) { clipStart = v; },
    get audioOrigin() { return audioOrigin; }, set audioOrigin(v) { audioOrigin = v; },
    get clipDuration() { return clipDuration; }, set clipDuration(v) { clipDuration = v; },
    get ratioLayouts() { return ratioLayouts; }, set ratioLayouts(v) { ratioLayouts = v; },
    // The primary photo's fields proxy photoLayers.photo, not the module
    // globals that mirror it. applySettingsObject writes the scene through this
    // ctx, so restore now populates the LAYER directly and the globals are
    // derived from it afterwards by syncPrimaryPhotoGlobalsFromLayer.
    //
    // The legacy fallback still works: applySettingsObject captures its
    // `fromGlobals` snapshot through these getters BEFORE it replaces
    // photoLayers.photo, so an old save with no photoLayersData still has its
    // flat fields read out and applied. Pinned by
    // tests/settings-restore-precedence.test.js.
    get imgExposure() { return photoLayers.photo?.exposure; }, set imgExposure(v) { if (photoLayers.photo) photoLayers.photo.exposure = v; },
    get imgBrightness() { return photoLayers.photo?.brightness; }, set imgBrightness(v) { if (photoLayers.photo) photoLayers.photo.brightness = v; },
    get imgContrast() { return photoLayers.photo?.contrast; }, set imgContrast(v) { if (photoLayers.photo) photoLayers.photo.contrast = v; },
    get imgSaturation() { return photoLayers.photo?.saturation; }, set imgSaturation(v) { if (photoLayers.photo) photoLayers.photo.saturation = v; },
    get imgWarmth() { return photoLayers.photo?.warmth; }, set imgWarmth(v) { if (photoLayers.photo) photoLayers.photo.warmth = v; },
    get imgMotion() { return photoLayers.photo?.motion; }, set imgMotion(v) { if (photoLayers.photo) photoLayers.photo.motion = v; },
    get imgDriftSpeed() { return photoLayers.photo?.driftSpeed; }, set imgDriftSpeed(v) { if (photoLayers.photo) photoLayers.photo.driftSpeed = v; },
    get imgTexture() { return photoLayers.photo?.texture; }, set imgTexture(v) { if (photoLayers.photo) photoLayers.photo.texture = v; },
    get imgPixelBlock() { return photoLayers.photo?.pixelBlock; }, set imgPixelBlock(v) { if (photoLayers.photo) photoLayers.photo.pixelBlock = v; },
    get imgReactAudio() { return photoLayers.photo?.motionReact; }, set imgReactAudio(v) { if (photoLayers.photo) photoLayers.photo.motionReact = v; },
    get imgReactIntensity() { return photoLayers.photo?.motionIntensity; }, set imgReactIntensity(v) { if (photoLayers.photo) photoLayers.photo.motionIntensity = v; },
    get sceneBeatFlash() { return sceneBeatFlash; }, set sceneBeatFlash(v) { sceneBeatFlash = v; },
    get sceneBeatFlashIntensity() { return sceneBeatFlashIntensity; }, set sceneBeatFlashIntensity(v) { sceneBeatFlashIntensity = v; },
    get bgColor() { return bgColor; }, set bgColor(v) { bgColor = v; },
    get textAlignMode() { return textAlignMode; }, set textAlignMode(v) { textAlignMode = v; },
    get textShadowEnabled() { return textShadowEnabled; }, set textShadowEnabled(v) { textShadowEnabled = v; },
    get lastColor() { return lastColor; }, set lastColor(v) { lastColor = v; },
    get introAnimEnabled() { return introAnimEnabled; }, set introAnimEnabled(v) { introAnimEnabled = v; },
    get imgIntroAnimate() { return photoLayers.photo?.introAnimate; }, set imgIntroAnimate(v) { if (photoLayers.photo) photoLayers.photo.introAnimate = v; },
    get waveAnimate() { return waveAnimate; }, set waveAnimate(v) { waveAnimate = v; },
    get introDurationMs() { return introDurationMs; }, set introDurationMs(v) { introDurationMs = v; },
    get textAnimStyle() { return textAnimStyle; }, set textAnimStyle(v) { textAnimStyle = v; },
    get imgAnimStyle() { return photoLayers.photo?.introAnimStyle; }, set imgAnimStyle(v) { if (photoLayers.photo) photoLayers.photo.introAnimStyle = v; },
    get introCharSplit() { return introCharSplit; }, set introCharSplit(v) { introCharSplit = v; },
    get introCharDurationMs() { return introCharDurationMs; }, set introCharDurationMs(v) { introCharDurationMs = v; },
    get introCharStagger() { return introCharStagger; }, set introCharStagger(v) { introCharStagger = v; },
    get imgRotation() { return photoLayers.photo?.rotation; }, set imgRotation(v) { if (photoLayers.photo) photoLayers.photo.rotation = v; },
    // Reassignable arrays (setter replaces the module-level variable)
    get layerOrder() { return layerOrder; }, set layerOrder(v) { layerOrder = v; },
    get introOrder() { return introOrder; }, set introOrder(v) { introOrder = v; },
    get photoLayerIds() { return photoLayerIds; }, set photoLayerIds(v) { photoLayerIds = v; },
    // Read-only globals (bgImage / bgVideo etc. are never written by applySettingsObject)
    get bgImage() { return bgImage; },
    get bgVideo() { return bgVideo; },
    get bgVideoUrl() { return bgVideoUrl; },
    get bgVideoDisplayName() { return bgVideoDisplayName; },
    // Object refs: mutated in-place — getter returns the live reference
    get textLayers() { return textLayers; },
    get imageLayers() { return imageLayers; },
    get photoLayers() { return photoLayers; },
    get layerIds() { return layerIds; },       // in-place push/splice only
    get imageLayerIds() { return imageLayerIds; }, // in-place push only
    // Function refs
    fns: {
      syncPrimaryPhotoGlobalsFromLayer,
      setClipDuration,
      applyRatio,
      applyRatioLayout,
      updateWaveColorSwatches,
      updateBgSwatches,
      syncPhotoUI,
      mountTextLayerPanel,
      mountImageLayerPanel,
      syncImageLayerPanel,
      removeImageLayer,
      mountPhotoLayerPanel,
      syncLayerForm,
      syncWaveUI,
      applyLoadedVideo,
      applyLoadedImage,
      // The primary background's single owner. applySettingsObject cannot
      // write bgImage/bgVideo (getter-only on ctx, deliberately), so it hands
      // the decision here instead of leaving it to whichever loader ran last.
      setPrimaryBackground,
      sessionGet,
      cacheImageForSession,
      loadImageFromUrl,
      templateAssetUrl,
      applyVideoToImageLayer,
      applyLottieToImageLayer,
      rebuildImageProxies,
      syncIntroOrderFromLayerOrder,
      normalizeIntroOrder,
      layerOrderWithIntroOrder,
      glFxDefaultParams,
      isTextLayer,
      isPhotoLayer,
      kickRender,
    },
    // Constants used inside applySettingsObject
    C: {
      ratioMap,
      LEGACY_LAYER_MAP,
      LAYER_DEFAULTS,
      FONT_PRESET_MAP,
      GL_FX_OPTIONS,
      PHOTO_LAYER_DEFAULTS,
      IMAGE_LAYER_DEFAULTS,
    },
  };
}

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    applySettingsObject(s, makeSettingsCtx());
    rebuildAllProxies();
    void rehydrateIconLayers(); // deterministic rebuild from iconFile — no reliance on the session-image cache
  } catch (_) {}
}

let appConfig = null;
let bootingSettings = false;

function getConvertRequestHeaders(pollToken) {
  return pollToken ? { 'X-Convert-Token': pollToken } : {};
}

/**
 * Runs any save that's still sitting in a debounce timer, right now.
 *
 * saveSettings() is a trailing-edge throttle (150ms) — correct for coalescing
 * rapid edits, wrong the instant the tab is about to go away, since a pending
 * timer that never fires is a save that never happened. Reported: reloading
 * lost the last template applied, because nothing here ever flushed on exit.
 */
function flushPendingSave() {
  if (_saveSettingsTimer) {
    clearTimeout(_saveSettingsTimer);
    _saveSettingsTimer = null;
    _saveSettingsLastRun = Date.now();
    saveSettingsNow();
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingSave();
});
window.addEventListener('pagehide', flushPendingSave);

function revealApp() {
  document.body.classList.remove('auth-pending');
}

// Reads the runtime config (/api/config) and reveals the app. Optional
// features — Pexels search, Sentry — switch on from what the server reports.
async function loadAppConfig() {
  if (EMBED_MODE) {
    revealApp();
    return;
  }

  try {
    const res = await fetch('/api/config');
    if (res.ok) appConfig = await res.json();
    else console.error('App config failed:', res.status);
  } catch (err) {
    console.error('App config failed:', err);
  }

  if (appConfig?.pexelsEnabled) {
    const pexelsBtn = document.getElementById('pexelsOpenBtn');
    if (pexelsBtn) pexelsBtn.hidden = false;
    document.querySelectorAll('.img-layer-pexels-btn').forEach(btn => btn.hidden = false);
  }

  const authDropdown = document.getElementById('authDropdown');
  const headerNav = document.getElementById('headerNav');
  if (headerNav) {
    headerNav.hidden = false;
    headerNav.querySelectorAll('.nav-pill').forEach((el) => { el.hidden = false; });
  }
  if (authDropdown) authDropdown.hidden = false;

  updateGenerateState();
  revealApp();
}

// Everything the user must not touch mid-export.
//
// Reported: settings, layer switching and format changes were all still live
// while a render was running. That is not merely untidy — export renders frame
// by frame from this same mutable state, so an edit part-way through produces a
// video whose first half disagrees with its second, and a format change resizes
// the canvas underneath the encoder.
//
// `inert` rather than a pointer-events class because it blocks keyboard and
// focus as well: without it, Tab still reaches the panels and a slider still
// responds to arrow keys. Note inert is inherited and CANNOT be undone on a
// descendant, so #genOverlay — which owns the Cancel button and lives inside
// .preview-col — must never sit inside a locked subtree. That is why the
// preview column is locked through its individual controls instead of wholesale.
const EXPORT_LOCK_SELECTORS = [
  '#appHeader',        // Templates, Preview, Download, Account
  '.controls-col',     // every settings panel, the layer nav, format pills
  '#zoomHud',
  '#resetLayoutBtn',   // "New scene" — destructive mid-render
  '#mobileAddTrack',
  '#mobileAddImage',
  '#toolbarActions',   // the floating selection toolbar
  // The format pills are physically MOVED between hosts by viewport
  // (placeFormatControls): .controls-col on desktop, this host on mobile. Both
  // have to be listed or the aspect-ratio buttons stay live on one of them.
  '#previewFormatHost',
];

function setExportUiLocked(locked) {
  for (const sel of EXPORT_LOCK_SELECTORS) {
    document.querySelectorAll(sel).forEach(el => {
      el.inert = locked;
      // Styling hook only; the interaction block is `inert` above.
      el.classList.toggle('is-export-locked', locked);
    });
  }
}

function setGeneratingUI(active, status = 'Generating…', substatus = '') {
  exportOverlayActive = active;
  setExportUiLocked(active);
  // Take the selection overlay out entirely while rendering. Two reasons it
  // has to be here rather than left to the preview-playback path: export never
  // went through that path, so whatever was selected stayed selected for the
  // whole render; and the overlay is parented above #stageWrap, so its box,
  // handles and floating toolbar painted on top of this very progress UI.
  window.__fabricOverlaySetInteractionLocked?.(active);
  window.__fabricOverlaySetVisible?.(!active);
  document.getElementById('genOverlay').classList.toggle('active', active);
  document.getElementById('genStatus').textContent = status;
  document.getElementById('genSubstatus').textContent = substatus;
  genBtn.classList.toggle('generating', active);
  if (!active) recBadge.classList.remove('active');
}

document.getElementById('genCancelBtn').addEventListener('click', () => {
  exportAbortController?.abort();
});

function formatElapsed(sec) {
  return formatTime(Math.max(0, Math.floor(sec)));
}

function estimateMp4EncodeSec(durationSec) {
  return Math.max(60, Math.ceil(durationSec * 2.5));
}

function formatDuration(sec) {
  return sec % 1 === 0 ? `${sec}s` : `${sec.toFixed(1)}s`;
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildTimelinePeaks() {
  if (!audioBuf) return;
  const data = audioBuf.getChannelData(0);
  timelinePeaks = computePeaks(data, audioBuf.sampleRate, 0, audioBuf.duration, 200);
  scheduleTimelineDraw();
}

function scheduleTimelineDraw() {
  requestAnimationFrame(() => {
    drawTimeline();
    if (timelineWidth <= 1 && audioBuf) {
      requestAnimationFrame(() => drawTimeline());
    }
  });
}

// The export length, shown on the Song nav row.
//
// Added because people were exporting the default 10s without realising the
// length was adjustable at all — the control lived one panel down, so the
// number was invisible from the row that owns it. Driven from setClipDuration,
// which is the single choke point every path already funnels through, so it
// stays correct while the slider is being dragged rather than only on commit.
function updateSongNavDuration() {
  const el = document.getElementById('songNavDuration');
  if (el) el.textContent = `(${Math.round(clipDuration)}s)`;
}

function setClipDuration(sec, { persist = true } = {}) {
  let maxAllowed = MAX_CLIP_SEC;
  if (audioBuf) maxAllowed = Math.min(MAX_CLIP_SEC, audioBuf.duration);
  const minAllowed = audioBuf && maxAllowed < MIN_CLIP_SEC ? maxAllowed : MIN_CLIP_SEC;
  const sliderMax = Math.max(minAllowed, Math.floor(maxAllowed));

  // Round the CLAMPED result, not just the input — maxAllowed comes straight
  // from audioBuf.duration (a real, near-never-integer float), so clamping
  // down to it produced a stored clipDuration like 5.077333333333334 whenever
  // a short file forced the clamp. Every label downstream just interpolates
  // clipDuration directly, so that float rendered raw in the UI (reported
  // live: "0:00 → 0:05 (5.077333333333334s)").
  //
  // Plain Math.round() on the clamped value can round UP past a fractional
  // maxAllowed (5.6 rounds to 6, longer than the actual audio) — re-clamp
  // after rounding so the stored duration can round down but never overflow
  // the real source length.
  const roundedClip = Math.round(Math.max(minAllowed, Math.min(maxAllowed, sec)));
  clipDuration = Math.min(roundedClip, Math.max(minAllowed, Math.floor(maxAllowed)));
  updateSongNavDuration();

  const slider = document.getElementById('clipDurationSlider');
  if (slider) {
    slider.min = minAllowed;
    slider.max = sliderMax;
    slider.value = clipDuration;
  }
  const label = document.getElementById('clipDurationLabel');
  if (label) label.textContent = `${clipDuration}s`;
  recLabel.textContent = `${clipDuration}s`;

  if (audioBuf) {
    const maxStart = Math.max(0, audioBuf.duration - clipDuration);
    if (clipStart > maxStart) clipStart = maxStart;
  }
  updateClipLabels();
  if (audioBuf) drawTimeline();
  if (persist) saveSettings();
}

function setClipStart(sec, { stopPlayback = false, persist = true } = {}) {
  if (!audioBuf) {
    clipStart = Math.max(0, sec);
    return;
  }
  const maxStart = Math.max(0, audioBuf.duration - clipDuration);
  clipStart = Math.max(0, Math.min(maxStart, sec));
  if (stopPlayback && isPlaying) stopAudio(clipStart);
  pausedAt = clipStart;
  updateClipLabels();
  drawTimeline();
  if (persist) saveSettings();
}

function timelinePct(e, canvasEl = timelineCanvas) {
  const rect = canvasEl.getBoundingClientRect();
  return Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
}

function timelineRenderWidth(canvasEl = timelineCanvas) {
  const rect = canvasEl.getBoundingClientRect();
  return Math.max(1, rect.width || timelineWidth);
}

function clipHitTest(pct, width = timelineWidth) {
  if (!audioBuf || !width) return false;
  const dur = audioBuf.duration;
  const x = pct * width;
  const x0 = (clipStart / dur) * width;
  const x1 = ((clipStart + clipDuration) / dur) * width;
  return x >= x0 && x <= x1;
}

function updateClipLabels() {
  document.getElementById('clipStartLabel').textContent = formatTime(clipStart);
  document.getElementById('clipEndLabel').textContent = formatTime(clipStart + clipDuration);
  document.getElementById('clipLenLabel').textContent = `(${clipDuration}s)`;
  if (window.__tvExportSheet?.syncMobileExportPanel) window.__tvExportSheet.syncMobileExportPanel();
}

/** Apply alpha to a colour token that may be hex or rgb(). Canvas has no
 *  colour-mix, and the accent is a token the user is free to change. */
function withAlpha(color, a) {
  const c = color.trim();
  if (c.startsWith('#')) {
    const hex = c.length === 4
      ? c.slice(1).split('').map((ch) => ch + ch).join('')
      : c.slice(1, 7);
    const num = parseInt(hex, 16);
    return `rgba(${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}, ${a})`;
  }
  if (c.startsWith('rgb(')) return c.replace('rgb(', 'rgba(').replace(')', `, ${a})`);
  return c;
}

function drawTimelineCanvas(canvasEl, ctxEl, wrapEl, height = 36) {
  if (!canvasEl || !ctxEl || !wrapEl) return;
  const dpr = window.devicePixelRatio || 1;
  const wrapStyle = getComputedStyle(wrapEl);
  const px = parseFloat(wrapStyle.paddingLeft || '0') + parseFloat(wrapStyle.paddingRight || '0');
  const w = Math.max(1, Math.floor(wrapEl.getBoundingClientRect().width - px));
  if (w <= 1) return;

  canvasEl.width = w * dpr;
  canvasEl.height = height * dpr;
  canvasEl.style.width = w + 'px';
  canvasEl.style.height = height + 'px';
  ctxEl.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctxEl.clearRect(0, 0, w, height);

  if (!audioBuf || !timelinePeaks.length) return w;

  const styles = getComputedStyle(document.documentElement);
  const accent = styles.getPropertyValue('--tv-accent').trim() || '#4c5bd4';

  const dur = audioBuf.duration;
  const x0 = (clipStart / dur) * w;
  const x1 = ((clipStart + clipDuration) / dur) * w;
  // 4px, not 28: the drawn window matches the real one, because the handles
  // provide the grab area a floored box used to. At the old floor a 5s
  // selection stopped shrinking and slid sideways instead, and the hit-test
  // (which uses the unfloored x1) disagreed with the paint.
  const selW = Math.max(4, x1 - x0);

  // Baseline half-wave, not a mirrored one: half the ink, and it leaves the top
  // of the strip clear so the selection tint reads as a band rather than a
  // wash behind noise. Drawn zone -> bars -> floor -> edges, in that order,
  // because each layer has to sit on top of the previous one.
  ctxEl.fillStyle = withAlpha(accent, 0.09);
  ctxEl.fillRect(x0, 0, selW, height);

  // Mirrored around the centre line. The baseline (half-wave) variant was
  // tried first; this reads as audio rather than as a bar chart, and the
  // symmetry gives the selection tint a band to sit behind rather than a
  // strip along the floor. Bar shape/spacing lives in waveform-bars-draw.js so
  // the automation lane's zoomed strip renders through this exact same call.
  drawPeakBars(ctxEl, timelinePeaks, { width: w, height, accentColor: accent, selStartX: x0, selEndX: x1 });

  // Hairline edges last, full height. The fill is soft, so these are what make
  // the window aimable — you can still see exactly where it starts and ends.
  ctxEl.strokeStyle = accent;
  ctxEl.lineWidth = 1.5;
  ctxEl.beginPath();
  ctxEl.moveTo(x0 + 0.75, 0); ctxEl.lineTo(x0 + 0.75, height);
  ctxEl.moveTo(x1 - 0.75, 0); ctxEl.lineTo(x1 - 0.75, height);
  ctxEl.stroke();

  return w;
}

function drawTimeline() {
  // Peaks are computed asynchronously after a track loads, well after the nav
  // decoration first tried to paint. Re-sync here, which is the exact moment
  // the data it needs becomes available.
  void import('./nav-waveform.js').then((m) => m.syncNavWaveform());
  // Height comes from the token, not a literal, so CSS and canvas cannot
  // disagree about how tall the strip is.
  const waveH = parseInt(getComputedStyle(document.documentElement)
    .getPropertyValue('--tv-wave-h'), 10) || 50;
  const desktopWidth = drawTimelineCanvas(timelineCanvas, timelineCtx, document.getElementById('timelineWrap'), waveH);
  if (desktopWidth) timelineWidth = desktopWidth;
  drawTimelineCanvas(mobileTimelineCanvas, mobileTimelineCtx, document.getElementById('mobileTimelineWrap'), 52);
  // The handles are DOM over the canvas, so they follow every redraw.
  syncClipHandles();
}

const timelineWrap = document.getElementById('timelineWrap');
const mobileTimelineWrap = document.getElementById('mobileTimelineWrap');

function beginClipDrag(pct, canvasEl = timelineCanvas, wrapEl = timelineWrap) {
  if (isPlaying) stopAudio(clipStart);
  clipDragging = true;
  activeClipCanvas = canvasEl;
  activeClipWrap = wrapEl;
  clipDragStartX = pct;
  clipDragStartClip = clipStart;
  wrapEl?.classList.add('dragging');
}

function endClipDrag() {
  if (!clipDragging) return;
  clipDragging = false;
  activeClipWrap?.classList.remove('dragging');
  activeClipCanvas = timelineCanvas;
  activeClipWrap = null;
  saveSettings();
}

document.getElementById('clipDurationSlider').addEventListener('input', e => {
  setClipDuration(parseFloat(e.target.value));
});

timelineCanvas.addEventListener('mousedown', e => {
  if (!audioBuf) return;
  const pct = timelinePct(e, timelineCanvas);
  if (!clipHitTest(pct, timelineRenderWidth(timelineCanvas))) return;
  e.preventDefault();
  beginClipDrag(pct, timelineCanvas, timelineWrap);
});

window.addEventListener('mousemove', e => {
  if (!clipDragging || !audioBuf) return;
  const pct = timelinePct(e, activeClipCanvas);
  const delta = (pct - clipDragStartX) * audioBuf.duration;
  setClipStart(clipDragStartClip + delta, { persist: false });
});

window.addEventListener('mouseup', endClipDrag);

timelineCanvas.addEventListener('touchstart', e => {
  if (!audioBuf) return;
  const pct = timelinePct(e.touches[0], timelineCanvas);
  if (!clipHitTest(pct, timelineRenderWidth(timelineCanvas))) return;
  beginClipDrag(pct, timelineCanvas, timelineWrap);
}, { passive: true });

mobileTimelineCanvas?.addEventListener('mousedown', e => {
  if (!audioBuf) return;
  const pct = timelinePct(e, mobileTimelineCanvas);
  if (!clipHitTest(pct, timelineRenderWidth(mobileTimelineCanvas))) return;
  e.preventDefault();
  beginClipDrag(pct, mobileTimelineCanvas, mobileTimelineWrap);
});

mobileTimelineCanvas?.addEventListener('touchstart', e => {
  if (!audioBuf) return;
  const pct = timelinePct(e.touches[0], mobileTimelineCanvas);
  if (!clipHitTest(pct, timelineRenderWidth(mobileTimelineCanvas))) return;
  beginClipDrag(pct, mobileTimelineCanvas, mobileTimelineWrap);
}, { passive: true });

window.addEventListener('touchmove', e => {
  if (!clipDragging || !audioBuf) return;
  const pct = timelinePct(e.touches[0], activeClipCanvas);
  const delta = (pct - clipDragStartX) * audioBuf.duration;
  setClipStart(clipDragStartClip + delta, { persist: false });
}, { passive: true });

window.addEventListener('touchend', endClipDrag);

window.addEventListener('resize', () => { if (audioBuf) scheduleTimelineDraw(); });

if (typeof ResizeObserver !== 'undefined') {
  const timelineResizeObserver = new ResizeObserver(() => {
    if (audioBuf && timelinePeaks.length) scheduleTimelineDraw();
  });
  timelineResizeObserver.observe(document.getElementById('timelineWrap'));
  if (mobileTimelineWrap) timelineResizeObserver.observe(mobileTimelineWrap);
}

async function wakeServer() {
  try {
    const res = await fetch('/health', { cache: 'no-store' });
    if (!res.ok) return;
    const health = await res.json();
    if (Number.isFinite(health.maxUploadMb) && health.maxUploadMb > 0) {
      serverMaxUploadMb = health.maxUploadMb;
    }
    if (health.serverToken) window._serverToken = health.serverToken;
    if (Number.isFinite(health.maxExportDurationSec) && health.maxExportDurationSec > 0) {
      const serverMax = health.maxExportDurationSec;
      document.getElementById('clipDurationSlider')?.setAttribute('max', serverMax);
      document.getElementById('mobileClipSlider')?.setAttribute('max', serverMax);
      if (clipDuration > serverMax) setClipDuration(serverMax);
    }
  } catch (_) {}
}


// Safe zone overlay toggle
document.getElementById('safeZoneToggle').addEventListener('change', e => {
  document.getElementById('safeZoneOverlay').hidden = !e.target.checked;
});

// Seamless loop toggle

document.addEventListener('visibilitychange', () => {
  if (isGenerating && document.visibilityState === 'visible') {
    void window.__tvApp?.acquireExportWakeLock?.();
  }
});


async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return 'clipboard';
  }
  throw new Error('Clipboard API unavailable');
}

function copyTextWithExecCommand(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  if (!ok) throw new Error('execCommand copy failed');
  return 'execCommand';
}

function downloadSettingsJson(text, filename = 'trackvis-settings.json') {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function copyLayoutJson() {
  saveSettings();
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    hint.textContent = 'No saved layout yet — tweak controls first.';
    return null;
  }
  let pretty;
  try {
    pretty = JSON.stringify(JSON.parse(raw), null, 2);
  } catch (_) {
    pretty = raw;
  }
  console.log('TrackVis settings JSON:', JSON.parse(raw));
  return pretty;
}

const copySettingsBtn = document.getElementById('copySettingsBtn');
if (copySettingsBtn) {
  copySettingsBtn.addEventListener('click', async () => {
    try {
      const pretty = await copyLayoutJson();
      if (!pretty) return;

      try {
        await copyTextToClipboard(pretty);
        showToast('Layout JSON copied to clipboard.');
        return;
      } catch (_) {}

      try {
        copyTextWithExecCommand(pretty);
        showToast('Layout JSON copied to clipboard.');
        return;
      } catch (_) {}

      downloadSettingsJson(pretty);
      showToast('Clipboard blocked — downloaded trackvis-settings.json.');
    } catch (err) {
      console.error('Copy layout JSON failed:', err);
      hint.textContent = 'Copy failed — open console and run exportTrackVisSettings().';
    }
  });
}

document.querySelectorAll('input[type=range]').forEach(slider => {
  const stop = e => e.stopPropagation();
  slider.addEventListener('mousedown', stop);
  slider.addEventListener('pointerdown', stop);
  slider.addEventListener('touchstart', stop, { passive: true });
});

initLayerDragDrop();
initRotateControls();
initZoomControls();
migrateStorageKeys();
populateFontSelects();
initEffectSelects();
initSliderBadges();
(async function bootApp() {
  bootingSettings = true;
  try {
    const _urlParams = new URLSearchParams(window.location.search);
    const pendingFromUrl = _urlParams.get('template');
    const pendingMyTpl = _urlParams.get('mytpl');
    const pendingTemplate = pendingFromUrl;

    await Promise.all([loadAppConfig(), wakeServer()]);

    if (pendingMyTpl) {
      _bootAppliedTemplate = true;
      try {
        await applyMyTemplate(pendingMyTpl);
      } catch (err) {
        console.error('My template load failed:', err);
      }
      history.replaceState(null, '', window.location.pathname);
    } else if (pendingTemplate) {
      _bootAppliedTemplate = true;
      try {
        await applyTemplateFromCatalog(pendingTemplate, { persist: true, skipAudio: true });
        if (!EMBED_MODE) {
          const restoredUserAudio = await restoreSessionAudio({ userOnly: true });
          if (!restoredUserAudio) clearAudio();
        }
      } catch (err) {
        console.error('Template apply failed:', pendingTemplate, err);
        if (!EMBED_MODE) hint.textContent = 'Could not load that template — try another or refresh.';
      }
      if (pendingFromUrl) {
        history.replaceState(null, '', window.location.pathname);
      }
    } else if (EMBED_TEMPLATE_ID) {
      _bootAppliedTemplate = true;
      await applyTemplateFromCatalog(EMBED_TEMPLATE_ID, { persist: false, skipAudio: true });
    } else if (localStorage.getItem(STORAGE_KEY)) {
      loadSettings();
    } else {
      // persist: false here on purpose — applyDefaultLayout would otherwise
      // save the STARTER copy an instant before stripStarterTextLayers
      // removes it, so a fresh visitor's first-ever save carried the
      // placeholder text, and reloading loaded that persisted (unstripped)
      // state right back rather than hitting this branch again. Strip first,
      // save once, after.
      applyDefaultLayout({ persist: false });
      // First boot gets the same blank slate New Scene does — see
      // stripStarterTextLayers's own comment for why this used to be
      // New-Scene-only and isn't any more.
      stripStarterTextLayers();
      saveSettings();
    }

    // Read before the restores below can overwrite it — see the note further down.
    const wantedLayerAudio = audioOrigin?.kind === 'layer' ? audioOrigin.layerId : null;

    if (!pendingTemplate && !pendingMyTpl && !EMBED_TEMPLATE_ID) {
      await restoreSessionUploads();
    }

    // Layer-sourced audio is re-decoded from the layer's own cached video, so
    // the audio is never stored twice. It has to happen AFTER the restores
    // above (the blob must be back before it can be decoded) — but the intent
    // has to be READ BEFORE them, because restoreSessionAudio re-decodes the
    // cached file track and applyLoadedAudio stamps the origin as 'file',
    // erasing the layer origin the settings restore had just set. That is why
    // this reverted to the song on every reload.
    if (wantedLayerAudio && photoLayers[wantedLayerAudio]) {
      await useLayerAudio(wantedLayerAudio).catch(() => {});
    }

    // Nothing in flight and the layer list has settled: the one safe moment to
    // reclaim video cached for layers that no longer exist. See
    // purgeOrphanVideoCache for why delete-on-remove cannot be trusted alone.
    void purgeOrphanVideoCache(photoLayerIds.map(id => (id === 'photo' ? SESSION_VIDEO_KEY : `vid-${id}`)));

    bootingSettings = false;

    setClipDuration(clipDuration, { persist: false });
    syncPreviewButtons();
    syncMobileMediaNames();
    refreshSliderBadges();
    updateGenerateState();
    if (!EMBED_MODE) initHelpGuide();

    if (EMBED_MODE) {
      if (SNAPSHOT_MODE) {
        window.__trackvisCaptureScene = captureSceneSnapshot;
      }

      window.addEventListener('message', async (event) => {
        const data = event.data;
        if (!data || data.type !== 'trackvis-preview') return;
        if (data.action === 'stop') {
          stopAudio(clipStart);
          return;
        }
        if (data.action !== 'play') return;
        try {
          if (!audioBuf && data.audioUrl) {
            await loadAudioFromUrl(data.audioUrl);
          }
          if (audioBuf) {
            const startSec = Number.isFinite(data.startSec) ? data.startSec : clipStart;
            const durationSec = Number.isFinite(data.durationSec) ? data.durationSec : clipDuration;
            await startEmbedPreview(startSec, durationSec);
          }
        } catch (err) {
          console.warn('Embed preview failed:', err);
        }
      });
    }

    revealStage();
  } catch (err) {
    bootingSettings = false;
    console.error('TrackVis boot failed:', err);
    if (!EMBED_MODE) {
      hint.textContent = 'App failed to start — hard refresh and check the console.';
      updateGenerateState();
    }
    revealStage();
  }
})();

function exportTrackVisSettings() {
  saveSettings();
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    console.warn('No trackvis-settings in localStorage');
    return null;
  }
  const parsed = JSON.parse(raw);
  const pretty = JSON.stringify(parsed, null, 2);
  console.log('TrackVis settings JSON:', parsed);
  console.log('Formatted JSON (copy below):\n', pretty);
  return parsed;
}
window.exportTrackVisSettings = exportTrackVisSettings;
console.info(`TrackVis build ${APP_BUILD}`);

window.__tvApp = {
  // ── Template apply bridge ──────────────────────────────────────────────
  // Two entries, because applying a template in place is an ORDINARY edit and
  // the existing undo stack already checkpoints it — media included, via the
  // mediaToken registry. Verified on a real scene: undo restores the
  // pre-template layers, media and ratio, both immediately after the apply and
  // after the debounce window.
  applyTemplateFromCatalog,
  applyMyTemplate,
  undo: performUndo,
  // For the durable restore point, which outlives the in-memory undo stack.
  applySettings: (obj) => { applySettingsObject(obj, makeSettingsCtx()); rebuildAllProxies(); },
  get LAYER_IDS() { return layerIds; },
  get layerIds() { return layerIds; },
  get imageLayerIds() { return imageLayerIds; },
  get photoLayerIds() { return photoLayerIds; },
  get photoLayers() { return photoLayers; },
  mountPhotoLayerPanel,
  flushGridBuilds,
  isTextLayer,
  isImageLayer,
  isPhotoLayer,
  getVisualLayerIds,
  VISUAL_LAYER_IDS,
  get textLayers() { return textLayers; },
  get waveStyle() { return waveStyle; },
  get waveColor() { return waveColor; },
  get waveLocked() { return waveLocked; },
  get bgColor() { return bgColor; },
  get imageFileName() { return imageFileName; },
  get audioFileName() { return audioFileName; },
  get hasImage() { return !!bgImage || photoLayerIds.some(id => id !== 'photo' && (photoLayers[id]?._imgEl || photoLayers[id]?._videoEl)); },
  get hasAudio() { return !!audioBuf; },
  get clipStart() { return clipStart; },
  get clipDuration() { return clipDuration; },
  // Read by export-pipeline to decide which layer, if any, plays from
  // clipStart rather than its own in-point.
  get audioOrigin() { return audioOrigin; },
  useLayerAudio, layerOwnsAudio,
  layerHasAudio: id => photoLayers[id]?._hasAudio === true,
  get audioDuration() { return audioBuf ? audioBuf.duration : 0; },
  get layerOrder() { return layerOrder; },
  setLayerOrder,
  setLayerVisible(id, visible) {
    const layer = textLayers[id] || imageLayers[id] || photoLayers[id];
    if (!layer) return;
    layer.visible = visible;
    const cb = document.getElementById(`${id}Visible`);
    if (cb) cb.checked = visible;
    // Take a hidden layer's proxy out of hit-testing immediately, whichever
    // entry point called this (nav eye icon or the panel checkbox). Without
    // it the invisible proxy stays a full-size click target sitting over
    // whatever IS visible underneath — same class of bug the lock toggle
    // already had a live-patch hook for.
    window.__fabricOverlayRefreshVisibility?.(id);
    saveSettings();
    // Repaint the nav's eye icons from the stored state, whichever entry point
    // toggled visibility — same single-writer rule as applyLayerLockUI.
    window.__tvDesktopEditor?.syncNavEyeStates?.();
    resetIntroAnim();
    kickRender();
  },
  // Scale the media inside its frame — the surviving form of "zoom" now that
  // cover-zoom is gone. Used by the mobile pinch gesture.
  get photoContentScale() { return photoLayers.photo?.content?.scale ?? 1; },
  setPhotoContentScale(v) {
    const pl = photoLayers.photo;
    if (!pl?.content) return;
    writePhotoLayerProp('photo', 'content', clampContent({ ...pl.content, scale: v }));
    onFrameGeometryChanged();
  },
  setLayerLocked(id, locked) {
    if (id === 'wave') { waveLocked = locked; repositionWaveProxy(); }
    else {
      // imageLayers included: without it, locking an image-overlay layer was a
      // silent no-op -- the icon toggled, nothing else happened.
      const layer = textLayers[id] || photoLayers[id] || imageLayers[id];
      if (!layer) return;
      layer.locked = locked;
      // Live-patch the Fabric proxy's interactivity immediately, whichever UI
      // entry point called this (nav list lock icon or the Fabric toolbar's
      // own Lock button) -- without this, only the toolbar's own click
      // handler (which does this same patch itself) reflected a lock
      // instantly; the nav icon path set the data correctly but left the
      // on-canvas proxy fully draggable until an unrelated rebuild happened
      // to run (ratio switch, layer add/remove, etc).
      window.__fabricOverlayRefreshLock?.(id);
    }
    saveSettings();
    applyLayerLockUI(id);
  },
  // List the real layer ids to target with setLayerFx (ids are internal like
  // 'photo'/'text1', NOT the UI labels). Logs a table and returns the rows.
  listLayers() {
    const rows = getVisualLayerIds().map((id) => {
      const l = photoLayers[id] || textLayers[id] || imageLayers[id] || null;
      const type = isPhotoLayer(id) ? 'photo/video'
        : isTextLayer(id) ? 'text'
        : isImageLayer(id) ? 'image'
        : id;
      const label = textLayers[id] ? String(textLayers[id].text || '').slice(0, 24) : '';
      return { id, type, label, fx: l && l.fx ? l.fx.effect : '' };
    });
    try { console.table(rows); } catch (_) {}
    return rows;
  },
  // Per-layer GPU effect (prototype). Pass effect=null to clear. params:
  // { seed, intensity, speed } — seed auto-assigned (stable) if omitted so two
  // layers with the same effect don't animate in lockstep.
  setLayerFx(layerId, effect, params = {}) {
    const layer = photoLayers[layerId] || textLayers[layerId] || imageLayers[layerId];
    if (!layer) return false;
    if (!effect) {
      layer.fx = null;
    } else {
      layer.fx = {
        effect,
        params: {
          seed: params.seed ?? Math.floor(Math.random() * 1000),
          intensity: params.intensity ?? 1,
          speed: params.speed ?? 1,
          ...params,
        },
      };
    }
    kickRender();
    return true;
  },
  // Same fix as the five above: write the layer, not just the global.
  setClipStart,
  setClipDuration,
  setImgExposure,
  setImgBrightness,
  setImgContrast,
  setImgSaturation,
  setImgWarmth,
  setImgMotionMode,
  setImgTextureMode,
  applyGlobalColor,
  setColorTarget(t) { colorPickerTarget = t; },
  hitTextLayer,
  hitPhoto,
  inWaveRegion,
  canvasCoords,
  saveSettings,
  togglePreview,
  primeAudioContext,
  canvas,
  stageWrap,
  get playBtn() { return playBtn; },
  get genBtn() { return genBtn; },
  get hint() { return hint; },
  syncPreviewButtons,
  syncPhotoLayerUI,
  gradingAvailableFor,
  syncMobileMediaNames,
  scheduleTimelineDraw,
  setupAudioChain,
  ensureAudioContextSync,
  unlockPreviewAudio,
  get introOrder() { return introOrder; },
  get introDurationMs() { return introDurationMs; },
  // The one list both the timing lane (its node colours) and the layers
  // panel (its row borders) derive colour position from — a single source so
  // the two can never assign the same layer two different colours by
  // filtering introOrder slightly differently in two places.
  // A text layer with its own "Intro animation" toggle off has no business
  // in the timing lane — it isn't animating, dragging its node would lie.
  get animatableTextOrder() { return introOrder.filter((id) => textLayers[id]?.text?.trim() && textLayers[id]?.animate); },
  resetIntroAnim,
  setIntroScrubSec,
  endIntroScrub,
  refreshLayerDragDrop: initLayerDragDrop,
  addTextLayer,
  applyWaveStyle,
  addPhotoLayer,
  applyLayerLockUI,   // async-built grids re-apply the lock after they mount
  addImageLayer,
  addStickerLayer,
  applyLottieToImageLayer,
  removeImageLayer,
  removePhotoLayer,
  removeTextLayer,
  showDeleteLayerModal,
  applyLoadedVideo,
  applyLoadedImage,
  loadImageFromUrl,
  applyVideoToImageLayer,
  get imageLayers() { return imageLayers; },
  get hasVideo() { return !!bgVideo; },
  kickRender,

  // ── State needed by export-pipeline.js ──────────────────────────────────
  get bgImage() { return bgImage; },
  get bgVideo() { return bgVideo; },
  get audioBuf() { return audioBuf; },
  get currentRatio() { return currentRatio; },
  get ratioLayouts() { return ratioLayouts; },
  get ratioMap() { return ratioMap; },
  get trackName() { return trackName; },
  get appConfig() { return appConfig; },
  get serverMaxUploadMb() { return serverMaxUploadMb; },
  set serverMaxUploadMb(v) { serverMaxUploadMb = v; },
  get exportAbortController() { return exportAbortController; },
  set exportAbortController(v) { exportAbortController = v; },
  get isPlaying() { return isPlaying; },
  // Used by the transport's source menu to drop back to silence.
  clearAudio,
  set isPlaying(v) { isPlaying = v; },
  get isGenerating() { return isGenerating; },
  set isGenerating(v) { isGenerating = v; },
  get gainNode() { return gainNode; },
  get recordVideoTrack() { return recordVideoTrack; },
  set recordVideoTrack(v) { recordVideoTrack = v; },
  get recordCaptureStream() { return recordCaptureStream; },
  set recordCaptureStream(v) { recordCaptureStream = v; },
  get exportCaptureCanvas() { return exportCaptureCanvas; },
  set exportCaptureCanvas(v) { exportCaptureCanvas = v; },
  get exportCaptureCtx() { return exportCaptureCtx; },
  set exportCaptureCtx(v) { exportCaptureCtx = v; },
  get exportAudioFrames() { return exportAudioFrames; },
  set exportAudioFrames(v) { exportAudioFrames = v; },
  get introAnimStart() { return introAnimStart; },
  set introAnimStart(v) { introAnimStart = v; },
  get bgVideoFrameSource() { return bgVideoFrameSource; },
  set bgVideoFrameSource(v) { bgVideoFrameSource = v; },
  get audioSrc() { return audioSrc; },
  set audioSrc(v) { audioSrc = v; },
  get audioCtx() { return audioCtx; },
  // Seconds into the SONG right now. Derived from the same startedAt the
  // audio graph uses, so the line cannot drift from what you hear.
  get playheadSec() {
    if (!audioCtx) return pausedAt;
    return isPlaying ? audioCtx.currentTime - startedAt : pausedAt;
  },
  get analyser() { return analyser; },
  // Read by the nav waveform to describe the song while it is PAUSED — the
  // analyser only produces data while audio is running.
  get timelinePeaks() { return timelinePeaks; },
  get exportSuppressRaf() { return exportSuppressRaf; },
  set exportSuppressRaf(v) { exportSuppressRaf = v; },
  get exportFrameIndex() { return exportFrameIndex; },
  set exportFrameIndex(v) { exportFrameIndex = v; },
  get exportFrameTimeSec() { return exportFrameTimeSec; },
  set exportFrameTimeSec(v) { exportFrameTimeSec = v; },
  get exportFrameTimer() { return exportFrameTimer; },
  set exportFrameTimer(v) { exportFrameTimer = v; },
  get exportAudioEpoch() { return exportAudioEpoch; },
  get freqData() { return freqData; },
  get timeData() { return timeData; },
  get toolbarExportEl() { return toolbarExportEl; },
  get navDownloadBtn() { return navDownloadBtn; },
  get saveFrameBtn() { return saveFrameBtn; },
  get exportAllBtn() { return exportAllBtn; },

  // ── Functions needed by export-pipeline.js ───────────────────────────────
  wakeServer,
  setGeneratingUI,
  resetExportPlayback,
  getConvertRequestHeaders,
  updateGenerateState,
  anyPhotoMedia,
  applyRatio,
  applyRatioLayout,
  stopExportAudio,
  startExportAudio,
  stopAudio,
  clearClipTimer,
  startIntroAnimAt,
  drawFrame,
  formatDuration,
  formatTime,
  formatElapsed,
  estimateMp4EncodeSec,

  // ── State needed by my-templates.js ─────────────────────────────────────
  buildSettingsSnapshot() {
    // Zero-arg wrapper so callers outside main.js (e.g. my-templates.js) get a
    // fully-populated snapshot without needing access to main.js locals.
    captureRatioLayout(currentRatio);
    return buildSettingsSnapshot({
      waveStyle, waveVisible, waveColor, waveSize, waveHeight, waveOpacity, waveGlow,
      // Flat img*/insetBg* fields are the LEGACY save shape: older builds and
      // templates describe the primary photo only this way, and
      // applySettingsObject falls back to them when photoLayersData.photo is
      // absent. Serialised FROM the layer now, not from the globals that mirror
      // it, so a save cannot disagree with itself depending which half is read.
      ...primaryPhotoFlatFields(),
      sceneBeatFlash, sceneBeatFlashIntensity,
      waveX, waveY, waveLocked, currentRatio, clipStart, clipDuration, audioOrigin,
      bgColor,
      textAlignMode, textShadowEnabled, lastColor, textLayers, introOrder, layerOrder,
      introAnimEnabled, waveAnimate, introDurationMs,
      introCharSplit, introCharDurationMs, introCharStagger,
      bgVideoUrl, bgVideoDisplayName,
    ratioLayouts,
      layerIds, imageLayerIds, imageLayers,
      photoLayerIds, photoLayers,
    });
  },
  get EMBED_MODE() { return EMBED_MODE; },
  sessionGet,
  SESSION_IMAGE_KEY,
  cacheImageForSession,
  getImageSessionSourceUrl,
  persistSessionAudio,
  get sessionAudioCache() { return sessionAudioCache; },
};

initExportPipeline();
initPexelsPicker();
initStreamingIcons();
initElementsPicker();
initShapesPicker();
initVideoTrim();
initAudioTransport();
initMediaSourceChooser();
initAddLayerMenu();
initLottiePicker();
initMyTemplates();

// Add shared duplicate+delete icon buttons to text and photo section headers.
// These delegate to whichever layer card is currently visible in the panel.
(function initSectionActionButtons() {
  function makeLayerActionBtns(dupFn, delFn) {
    const wrap = document.createElement('div');
    wrap.className = 'd-flex gap-1';
    wrap.innerHTML = `
      <button type="button" class="layer-action-btn" title="Duplicate layer" aria-label="Duplicate layer"><i data-lucide="copy-plus" aria-hidden="true"></i></button>
      <button type="button" class="layer-action-btn layer-action-btn--danger" title="Remove layer" aria-label="Remove layer"><i data-lucide="trash-2" aria-hidden="true"></i></button>`;
    wrap.children[0].addEventListener('click', dupFn);
    wrap.children[1].addEventListener('click', delFn);
    window.TVIcons?.refresh(wrap);
    return wrap;
  }
  const textHost = document.getElementById('textSectionActions');
  if (textHost) {
    textHost.appendChild(makeLayerActionBtns(
      () => { const c = document.querySelector('#layerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) duplicateTextLayer(c.dataset.layer); },
      () => { const c = document.querySelector('#layerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) showDeleteLayerModal(c.dataset.layer); }
    ));
  }
  const photoHost = document.getElementById('photoSectionActions');
  if (photoHost) {
    photoHost.appendChild(makeLayerActionBtns(
      () => { const c = document.querySelector('#photoLayerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) duplicatePhotoLayer(c.dataset.layer); },
      () => { const c = document.querySelector('#photoLayerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) showDeleteLayerModal(c.dataset.layer); }
    ));
  }
  // Image/shape layers had only an unbordered, delete-only button here
  // (addDeleteButtonToImageSection, now folded into this shared path) — the
  // "left panel has one plain icon, right panel has two bordered ones"
  // mismatch reported live. Same helper, same markup, as text and photo.
  const imageHost = document.getElementById('imageSectionActions');
  if (imageHost) {
    imageHost.appendChild(makeLayerActionBtns(
      () => { const c = document.querySelector('#imageLayerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) duplicateImageLayer(c.dataset.layer); },
      () => { const c = document.querySelector('#imageLayerList .layer-card:not(.is-layer-pane-hidden)'); if (c?.dataset.layer) showDeleteLayerModal(c.dataset.layer); }
    ));
  }
})();


document.getElementById('deleteLayerConfirmBtn')?.addEventListener('click', () => {
  bootstrap.Modal.getInstance(document.getElementById('deleteLayerModal'))?.hide();
  const id = window._pendingDeleteLayerId;
  if (id) {
    if (isPhotoLayer(id)) removePhotoLayer(id);
    else if (isImageLayer(id)) removeImageLayer(id);
    else removeTextLayer(id);
    // The Fabric overlay's proxy for this layer isn't torn down by the
    // remove*Layer() calls above — onFrameGeometryChanged() rebuilds the
    // proxy set (dropping proxies for ids that no longer exist) so the
    // deleted layer's proxy disappears from the canvas overlay too.
    onFrameGeometryChanged();
  }
  window._pendingDeleteLayerId = null;
});


// Ratio buttons: hover-only — clicking leaves focus which keeps tooltip shown on next hover
document.querySelectorAll('[data-ratio][data-bs-toggle="tooltip"]').forEach(el =>
  new bootstrap.Tooltip(el, { trigger: 'hover' })
);
document.querySelectorAll('[data-bs-toggle="tooltip"]:not([data-ratio])').forEach(el =>
  new bootstrap.Tooltip(el, { trigger: 'hover focus' })
);
document.querySelectorAll('[data-bs-toggle="popover"]').forEach(el =>
  new bootstrap.Popover(el)
);
// Dismiss any lingering ratio tooltips on click
document.querySelectorAll('[data-ratio]').forEach(btn =>
  btn.addEventListener('click', () =>
    document.querySelectorAll('[data-ratio][data-bs-toggle="tooltip"]').forEach(el =>
      bootstrap.Tooltip.getInstance(el)?.hide()
    )
  )
);

// ─── Settings context tab switching (persisted per panel) ───────────────────
(function() {
  let _settingsTab = {};
  try { _settingsTab = JSON.parse(localStorage.getItem('tv-settings-tabs') || '{}') || {}; } catch (_) {}

  function applyTab(panel, tab) {
    if (!panel) return;
    // No remembered tab (or a stale one from a tab set that changed) — every
    // pane starts `hidden` in the raw template, so falling through here left
    // a brand-new layer's card completely blank. Fall back to whichever
    // button the template itself marks active, so a layer that has never
    // had a tab clicked still opens on one.
    if (!tab || !panel.querySelector(`.tab-btn[data-settings-tab="${tab}"], .settings-tab[data-settings-tab="${tab}"]`)) {
      tab = panel.querySelector('.tab-btn.active, .settings-tab.active')?.dataset.settingsTab
        || panel.querySelector('.tab-btn, .settings-tab')?.dataset.settingsTab;
    }
    if (!tab) return;
    panel.querySelectorAll('.settings-tab-pane').forEach(p => { p.hidden = p.dataset.tab !== tab; });
    panel.querySelectorAll('.tab-btn, .settings-tab').forEach(b => b.classList.toggle('active', b.dataset.settingsTab === tab));
  }

  // Re-apply the remembered sub-tab to every present panel (called when the nav
  // shows a layer panel, so the last-active sub-tab is restored on reload).
  window.__tvApplySettingsTabs = function() {
    document.querySelectorAll('[data-settings-panel]').forEach(panel => {
      applyTab(panel, _settingsTab[panel.dataset.settingsPanel]);
    });
  };

  document.addEventListener('click', e => {
    const btn = e.target.closest('.tab-btn[data-settings-tab], .settings-tab[data-settings-tab]');
    if (!btn) return;
    const panel = btn.closest('[data-settings-panel]');
    if (!panel) return;
    const tab = btn.dataset.settingsTab;
    _settingsTab[panel.dataset.settingsPanel] = tab;
    try { localStorage.setItem('tv-settings-tabs', JSON.stringify(_settingsTab)); } catch (_) {}
    applyTab(panel, tab);
  });
})();


// ── What's new ────────────────────────────────────────────────────────────
(function () {
  const WHATS_NEW_KEY = 'tv_whats_new_seen';
  const TAG_COLORS = { feature: '#4f46e5', design: '#0891b2', fix: '#16a34a', performance: '#d97706' };

  function renderWhatsNewModal(entries) {
    const body = document.getElementById('whatsNewModalBody');
    if (!body) return;
    const recent = entries.slice(0, 3);
    body.innerHTML = recent.map(e => `
      <div style="margin-bottom:1.25rem;padding-bottom:1.25rem;border-bottom:1px solid var(--tv-line,#e5e7eb)">
        <div class="d-flex align-items-center gap-2 mb-1">
          <span style="font-size:.7rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${TAG_COLORS[e.tag]||'#6b7280'}">${e.tag}</span>
          <span style="color:var(--tv-ink-soft,#9ca3af);font-size:.75rem">${new Date(e.date).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</span>
        </div>
        <div style="font-weight:600;margin-bottom:.4rem">${e.title}</div>
        <ul style="margin:0;padding-left:1.1rem;color:var(--tv-ink-soft,#6b7280)">
          ${e.items.map(i => `<li style="margin-bottom:.2rem">${i}</li>`).join('')}
        </ul>
      </div>`).join('').replace(/<div[^>]*style="[^"]*border-bottom[^"]*"([^>]*)>([\s\S]*?)<\/div>$/, (m) => m.replace('border-bottom:1px solid var(--tv-line,#e5e7eb)', 'border-bottom:none'));
  }

  async function initWhatsNew() {
    try {
      const res = await fetch('/changelog.json');
      if (!res.ok) return;
      const { entries } = await res.json();
      if (!entries?.length) return;
      const newest = entries[0].date;
      const seen = localStorage.getItem(WHATS_NEW_KEY);
      const dot = document.getElementById('whatsNewDot');
      if (dot && newest > (seen || '')) dot.hidden = false;
      document.getElementById('whatsNewBtn')?.addEventListener('click', () => {
        renderWhatsNewModal(entries);
        localStorage.setItem(WHATS_NEW_KEY, newest);
        if (dot) dot.hidden = true;
        bootstrap.Modal.getOrCreateInstance(document.getElementById('whatsNewModal')).show();
      });
    } catch (_) {}
  }
  initWhatsNew();

  // ─── Busy banner ──────────────────────────────────────────────────────────
  // Show a slim top bar only when the server is under load (FFmpeg slots full or
  // jobs queued), so users know exports may be slower. Polls /health; hides when
  // load clears. /health is cheap (no FFmpeg work).
  (function initBusyBanner() {
    const banner = document.getElementById('busyBanner');
    if (!banner) return;
    let timer = null;

    async function check() {
      try {
        const res = await fetch('/health', { cache: 'no-store' });
        if (!res.ok) return;
        const h = await res.json();
        const busy = (h.queue || 0) > 0 ||
          (Number(h.activeConverts) || 0) >= (Number(h.maxConcurrent) || Infinity);
        banner.hidden = !busy;
      } catch (_) {
        // Network/health error — never surface the banner on failure.
      }
    }

    function schedule() {
      clearTimeout(timer);
      if (document.hidden) return;
      check();
      timer = setTimeout(schedule, 45000);
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) clearTimeout(timer);
      else schedule();
    });
    schedule();
  })();

})();

