// One name per concept, across the two media layer types.
//
// Photo layers and image-overlay layers describe the same thirteen concepts
// under different names — `imgBrightness` vs `brightness`, `imgReactAudio` vs
// `motionReact`, and so on. That duplication is why the two types need two draw
// functions, two panels and two persistence paths, and it is what Stage C step 5
// merges. Step 2 is agreeing the vocabulary first.
//
// The IMAGE-layer names win. Two reasons: the `img` prefix is noise on a type
// that IS an image, and the merged type inherits whatever the surviving model
// uses — image-overlay layers are the model shapes will ride on, so matching
// them now avoids renaming twice.
//
// Deliberately NOT renamed, because Stage C step 3 deletes them outright:
//   imgFit, imgInsetScale, imgCoverZoom, imgFocusX, imgFocusY
//     -> replaced by a frame (mask) plus a content transform.
//   insetBgMode/Opacity/Blur/Exposure/Contrast/Saturation/Warmth/FocusX/FocusY
//     -> the inset backdrop is dropped with inset mode (owner's call).
// Migrating a field that is about to be deleted would churn every save and
// template twice for no gain.

/** Old photo-layer name -> canonical name. */
export const PHOTO_FIELD_ALIASES = Object.freeze({
  imgBrightness: 'brightness',
  imgContrast: 'contrast',
  imgSaturation: 'saturation',
  imgWarmth: 'warmth',
  imgExposure: 'exposure',
  imgMotion: 'motion',
  imgDriftSpeed: 'driftSpeed',
  imgReactAudio: 'motionReact',
  imgReactIntensity: 'motionIntensity',
  imgIntroAnimate: 'introAnimate',
  imgAnimStyle: 'introAnimStyle',
  imgRotation: 'rotation',
  imgTexture: 'texture',
  imgPixelBlock: 'pixelBlock',
});

/** Canonical name -> old photo-layer name, for writing legacy-shaped saves. */
export const PHOTO_FIELD_ALIASES_REVERSED = Object.freeze(
  Object.fromEntries(Object.entries(PHOTO_FIELD_ALIASES).map(([oldName, canonical]) => [canonical, oldName]))
);

/**
 * Rewrite a saved photo layer (or a flat legacy settings object) to canonical
 * names.
 *
 * Rules that matter:
 *  - A canonical value already present WINS over its alias. A save written by a
 *    newer build and then re-read by one is the common case, and the alias may
 *    be a stale copy left behind for older builds.
 *  - `undefined` does not count as present, so a key explicitly set to undefined
 *    cannot mask a real aliased value.
 *  - Unknown keys pass through untouched. This runs over whole layer objects,
 *    including the runtime `_`-prefixed handles, and must not drop anything.
 *  - Pure: returns a new object, mutates nothing.
 */
export function migratePhotoFields(source) {
  if (!source || typeof source !== 'object') return source;
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    const canonical = PHOTO_FIELD_ALIASES[key];
    if (!canonical) { out[key] = value; continue; }
    // Alias: only fills a canonical slot that nothing else has claimed.
    if (source[canonical] === undefined) out[canonical] = value;
  }
  return out;
}

/**
 * The inverse, for emitting a save an older build can still read.
 *
 * Only the aliased fields are duplicated back under their old names; everything
 * else is left alone. The canonical keys stay too, so the result is readable by
 * both vocabularies.
 */
export function addLegacyPhotoFieldAliases(source) {
  if (!source || typeof source !== 'object') return source;
  const out = { ...source };
  for (const [canonical, oldName] of Object.entries(PHOTO_FIELD_ALIASES_REVERSED)) {
    if (source[canonical] !== undefined) out[oldName] = source[canonical];
  }
  return out;
}
