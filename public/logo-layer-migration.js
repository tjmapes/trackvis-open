// The logo stops being a special case.
//
// `logo` was a singleton with its own object, its own 21 hand-written
// persistence fields (logoX, logoY, logoWidth, logoRotation, …), its own
// storage key and its own column on public_templates. Structurally it was
// already an image layer — the live object is literally
// `{ ...IMAGE_LAYER_DEFAULTS, ... }` — so all that specialness bought nothing
// except two places to remember whenever a field was added. Fields that were
// only added to one side were silently dropped on save; that is exactly how
// image layers kept their `fx` through a reload and the logo did not.
//
// This module converts the old flat shape into an ordinary imageLayers entry.
// It is pure so the conversion can be proven against real saved values without
// a browser.
//
// ONE genuine difference survives the merge: `anchorY`. The logo positions from
// its TOP edge, every other image layer from its centre. Both types already
// carry the field — IMAGE_LAYER_DEFAULTS has `anchorY: 'center'` — and the
// renderer already honours it, so the merge preserves 'top' rather than
// converting the coordinate. Converting would need the media's aspect ratio,
// which is not known at settings-restore time, and getting it wrong moves every
// existing logo by half its height.

/** Old flat save key -> image-layer field. */
export const LOGO_FIELD_MAP = Object.freeze({
  logoX: 'x',
  logoY: 'y',
  logoWidth: 'scale',
  logoRotation: 'rotation',
  logoAnimate: 'introAnimate',
  logoAnimStyle: 'introAnimStyle',
  logoVisible: 'visible',
  logoOpacity: 'opacity',
  logoBlendMode: 'blendMode',
  logoBgColor: 'bgColor',
  logoBrightness: 'brightness',
  logoContrast: 'contrast',
  logoSaturation: 'saturation',
  logoWarmth: 'warmth',
  logoMotion: 'motion',
  logoDriftSpeed: 'driftSpeed',
  logoMotionReact: 'motionReact',
  logoMotionIntensity: 'motionIntensity',
  logoAsset: 'assetUrl',
});

/** The id the merged logo layer takes. Kept as 'logo' so layerOrder survives. */
export const LOGO_LAYER_ID = 'logo';

/**
 * What the logo singleton's own defaults added on top of IMAGE_LAYER_DEFAULTS.
 *
 * The singleton itself is gone, but a save written before it went away carries
 * only the fields it actually stored — so anything it left implicit (the bottom
 * -third placement, the top anchor, the zoom intro) has to come from somewhere
 * or a restored logo lands centred at the frame's middle. This IS that
 * somewhere: the old `LOGO_LAYER_DEFAULTS` literal from main.js, kept next to
 * the conversion functions that are now its only consumers.
 */
export const LEGACY_LOGO_GEOMETRY = Object.freeze({
  x: 0.5, y: 0.775, scale: 0.42, rotation: 0,
  motion: 'off', motionReact: false,
  introAnimate: true, introAnimStyle: 'zoom',
  visible: true, isVideo: false, anchorY: 'top',
  imgEl: null, imgUrl: null, assetUrl: null, fileName: '', bgColor: null,
});

/**
 * The pre-IndexedDB localStorage key the logo bitmap lived in.
 *
 * Still live in two situations, which is why the migration cannot look in
 * IndexedDB alone: anyone who has not opened the app since the IndexedDB move,
 * and every signed-in user on a new device — the cloud pull writes `logo_data`
 * straight to this key. Shared with main.js so the two cannot drift apart.
 */
export const LEGACY_LOGO_STORAGE_KEY = 'trackvis-logo';

/**
 * Build an imageLayers entry from an old flat save.
 *
 * Returns null when the save carries no logo at all, so a caller can tell
 * "no logo" apart from "a logo at its defaults" — the difference between
 * leaving layerOrder alone and inserting an empty layer into it.
 */
export function logoLayerFromFlatSave(saved, defaults = {}) {
  if (!saved || typeof saved !== 'object') return null;
  const present = Object.keys(LOGO_FIELD_MAP).some(k => saved[k] !== undefined)
    || saved.logoFx !== undefined;
  if (!present) return null;

  const layer = { ...defaults };
  for (const [flatKey, field] of Object.entries(LOGO_FIELD_MAP)) {
    if (saved[flatKey] !== undefined) layer[field] = saved[flatKey];
  }
  // fx is a nested object, so it is deep-copied rather than aliased — a shared
  // reference here would let one layer's effect params mutate another's.
  if (saved.logoFx) {
    layer.fx = { effect: saved.logoFx.effect, params: { ...(saved.logoFx.params || {}) } };
  } else if (saved.logoFx === null) {
    layer.fx = null;
  }
  // The logo's defining geometry. Explicit rather than inherited, because
  // IMAGE_LAYER_DEFAULTS says 'center' and silently re-anchoring every existing
  // logo would move it by half its height.
  layer.anchorY = 'top';
  return layer;
}

/**
 * Fold a resolved logo layer into the generic image-layer collection.
 *
 * The logo stops being a product concept, not just a data shape: no singleton,
 * no dedicated panel, no reserved id. Any scene still carrying logo data — the
 * old flat keys via logoLayerFromFlatSave(), or an `imageLayers.logo` object
 * from the merged build — gets it converted, silently and on load, into an
 * ordinary image-overlay layer that the user can rename, reorder and delete
 * like any other.
 *
 * @param {object|null} logoObj  The resolved logo, already in imageLayers shape.
 * @param {string[]} existingIds Every id already taken in this scene.
 * @param {number} nowMs         Injected clock, so the conversion is testable.
 * @returns {{ id: string, layer: object }|null} null when there is nothing to
 *   migrate — a fresh scene, or one that already went through this once.
 */
export function migrateLogoToImageLayer(logoObj, existingIds = [], nowMs = Date.now()) {
  if (!logoObj || typeof logoObj !== 'object') return null;
  const taken = new Set(existingIds || []);
  // `img_<timestamp>` is what addImageLayer() and duplicateImageLayer() mint,
  // and the migrated layer has to be indistinguishable from one the user added.
  // The increment covers the case addImageLayer never had to: two layers minted
  // in the same millisecond, or a scene that already owns this exact id.
  let n = nowMs;
  while (taken.has(`img_${n}`)) n++;
  // Shallow copy, with the two nested objects cloned. Nothing is STRIPPED:
  // anchorY in particular travels as-is — see this module's header. The source
  // stays alive as main.js's orphaned `logo` alias for the rest of the session,
  // so a shared nested reference would let one object's edits leak into the
  // other.
  const layer = { ...logoObj };
  if (logoObj.fx) layer.fx = { effect: logoObj.fx.effect, params: { ...(logoObj.fx.params || {}) } };
  if (logoObj.shape) layer.shape = { ...logoObj.shape };
  return { id: `img_${n}`, layer };
}

/**
 * Does this resolved logo carry a reference to its own picture?
 *
 * ONE definition, because the two spellings are not interchangeable by
 * provenance: `assetUrl` is a template's declared art path, `imgUrl` is a
 * resolved URL — and a PUBLISHED template row can carry the wordmark in either
 * (in-the-clouds' live row has `imgUrl` and no `logo` column, while its disk
 * JSON has neither). Checking only `assetUrl`, which is what the first cut of
 * decideLogoMigration did, silently discarded those rows' wordmarks.
 */
export function logoHasOwnArt(logoObj) {
  if (!logoObj) return false;
  // A `blob:` URL does not survive the session that minted it, so it is not art
  // this predicate may vouch for: counting it would route decideLogoMigration to
  // 'migrate', and adoptLogoMedia — which drops dead blob: URLs on sight — would
  // then find no assetUrl either and leave an empty layer behind.
  const usableImgUrl = logoObj.imgUrl && !String(logoObj.imgUrl).startsWith('blob:');
  return !!(logoObj.assetUrl || usableImgUrl);
}

/**
 * Whether — and on what evidence — a resolved legacy logo becomes a layer.
 *
 * Pure and four-input so the rule can be proven without a browser. The three
 * outcomes:
 *
 *  - `'migrate'`      convert it into a generic image layer now, synchronously.
 *  - `'check-storage'` no evidence in the save itself, but a bitmap in storage
 *                      would be evidence. Look, then migrate only if one exists.
 *  - `'skip'`          there is nothing here, or nothing this caller may use.
 *
 * The rules, and why each is not the obvious simpler thing:
 *
 *  - "the save has logo* keys" is NOT evidence. They were serialised
 *    unconditionally before the merge, so every pre-merge save has them
 *    including those of people who never had a logo. Migrating on their
 *    presence alone litters every scene with an empty layer.
 *  - A CATALOG template apply may only use art the template itself supplies.
 *    This browser's `img-logo` bitmap belongs to the previous scene, so
 *    'check-storage' is never a legal answer for one — it would stamp someone
 *    else's wordmark onto a shipped design.
 *  - A MY-TEMPLATE apply may use `img-logo` if the logo is in the stack (it is
 *    the same user's own logo) but not go hunting in storage for one the
 *    template never mentioned.
 *
 * @param {object} o
 * @param {boolean} o.hasLogoData    a logo was resolved out of the save at all.
 * @param {boolean} o.inLayerOrder   'logo' is in the final layerOrder.
 * @param {boolean} o.hasOwnArt      see logoHasOwnArt().
 * @param {boolean} o.isTemplateApply a catalog template supplied this design.
 * @param {boolean} o.fromTemplate   any template apply, catalog or user-saved.
 * @returns {'migrate'|'check-storage'|'skip'}
 */
export function decideLogoMigration({
  hasLogoData = false,
  inLayerOrder = false,
  hasOwnArt = false,
  isTemplateApply = false,
  fromTemplate = false,
} = {}) {
  if (!hasLogoData) return 'skip';
  // A catalog apply is barred from the local bitmap, so being in the stack is
  // not by itself enough for one — only its own art is.
  const mayUseLocalBitmap = !isTemplateApply;
  if ((inLayerOrder || hasOwnArt) && (mayUseLocalBitmap || hasOwnArt)) return 'migrate';
  if (isTemplateApply || fromTemplate) return 'skip';
  return 'check-storage';
}

/** The per-ratio geometry fields an image-overlay layer stores. */
const RATIO_IMAGE_FIELDS = ['x', 'y', 'scale', 'rotation'];

/** Legacy flat per-ratio logo keys -> the image-layer fields they became. */
const RATIO_FLAT_LOGO_MAP = Object.freeze({
  logoX: 'x', logoY: 'y', logoWidth: 'scale', logoRotation: 'rotation',
});

/**
 * Re-key a scene's stored per-format layouts onto the migrated logo's new id.
 *
 * Without this the migration is silent, unrecoverable data loss for anyone who
 * placed their logo differently in 9:16 than in 1:1. `ratioLayouts[ratio]`
 * stores geometry BY LAYER ID; the migrated layer's id is freshly minted, so
 * every stored `logo` entry stops resolving the instant the migration runs —
 * applyRatioLayout looks the id up, gets undefined, and skips it. The entry is
 * then destroyed outright the next time that ratio is captured, because nothing
 * writes a `logo` key any more.
 *
 * Handles BOTH stored shapes: the current `layers.logo` object (written by
 * every build since 2026-07-27) and the older flat `logoX/logoY/logoWidth/
 * logoRotation` keys that predate it.
 *
 * Mutates in place — `ratioLayouts` is a live reference shared with the editor —
 * and is otherwise pure: no DOM, no storage, no clock.
 *
 * @returns {number} how many ratio slots carried logo geometry.
 */
export function remapRatioLayoutsToLogoLayer(ratioLayouts, newId) {
  if (!ratioLayouts || typeof ratioLayouts !== 'object' || !newId) return 0;
  let moved = 0;
  for (const slot of Object.values(ratioLayouts)) {
    if (!slot || typeof slot !== 'object') continue;
    let entry = null;
    // Current shape wins: if a slot somehow carries both, the per-layer object
    // is the one this build wrote and the flat keys are its stale ancestor.
    if (slot.layers && typeof slot.layers === 'object' && slot.layers[LOGO_LAYER_ID]) {
      entry = slot.layers[LOGO_LAYER_ID];
      delete slot.layers[LOGO_LAYER_ID];
    } else if (Object.keys(RATIO_FLAT_LOGO_MAP).some(k => slot[k] !== undefined)) {
      entry = {};
      for (const [flatKey, field] of Object.entries(RATIO_FLAT_LOGO_MAP)) {
        if (slot[flatKey] !== undefined) entry[field] = slot[flatKey];
      }
    }
    if (!entry) continue;
    // Only the fields an image layer actually stores per-ratio. A `layers.logo`
    // object written by the merged build can carry more than that; letting the
    // extras through would write fields applyRatioLayout never reads.
    const picked = {};
    for (const f of RATIO_IMAGE_FIELDS) if (entry[f] !== undefined) picked[f] = entry[f];
    if (!Object.keys(picked).length) continue;
    if (!slot.layers || typeof slot.layers !== 'object') slot.layers = {};
    slot.layers[newId] = picked;
    moved++;
  }
  return moved;
}

/**
 * Emit the old flat keys from a merged layer, so a save written by this build is
 * still readable by one that predates the merge.
 *
 * Worth keeping only until the merge has shipped long enough that nobody is
 * rolling back to a build that reads them.
 */
export function flatSaveFromLogoLayer(layer) {
  if (!layer || typeof layer !== 'object') return {};
  const out = {};
  for (const [flatKey, field] of Object.entries(LOGO_FIELD_MAP)) {
    if (layer[field] !== undefined) out[flatKey] = layer[field];
  }
  out.logoFx = layer.fx
    ? { effect: layer.fx.effect, params: { ...(layer.fx.params || {}) } }
    : null;
  return out;
}
