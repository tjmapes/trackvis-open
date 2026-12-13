// How much of a template did someone actually change before exporting?
//
// template_applied and export_completed each know their own half of the
// story — which template, and that an export happened — but neither knows
// whether the scene that got exported still resembles the template, or
// whether every field was rewritten. "12 template applies, 1 export" told us
// people browse; this tells us whether the ones who commit are using the
// library as a starting point or as a coat of paint.
//
// Pure by design: two plain objects in, a summary out. Both objects are
// produced by the SAME function (buildSettingsSnapshot, in
// settings-snapshot.js) at two different moments — once right after a
// template lands, once at export time — so the shapes always match and this
// never needs to know what canvas or DOM state either came from.

/**
 * Which category a top-level settings key belongs to, for a human-readable
 * summary ("they kept the layout, rewrote the text"). A key not listed here
 * still counts toward the total — it lands in 'other' rather than being
 * silently dropped, which matters because a field added later (a new wave
 * property, say) should show up as SOMETHING changing, not vanish from the
 * count until someone remembers to categorise it.
 */
const CATEGORY_OF = {
  waveStyle: 'wave', waveVisible: 'wave', waveColor: 'wave', waveSize: 'wave',
  waveHeight: 'wave', waveOpacity: 'wave', waveGlow: 'wave', waveX: 'wave',
  waveY: 'wave', waveLocked: 'wave', waveAnimate: 'wave',

  imgExposure: 'photo', imgBrightness: 'photo', imgContrast: 'photo',
  imgSaturation: 'photo', imgWarmth: 'photo', imgMotion: 'photo',
  imgDriftSpeed: 'photo', imgTexture: 'photo', imgPixelBlock: 'photo',
  imgReactAudio: 'photo', imgReactIntensity: 'photo', imgIntroAnimate: 'photo',
  imgAnimStyle: 'photo', imgRotation: 'photo', bgColor: 'photo',
  bgVideoUrl: 'photo', bgVideoDisplayName: 'photo',
  photoLayerIds: 'photo', photoLayersData: 'photo',

  imageLayerIds: 'images', imageLayers: 'images',

  textLayers: 'text', textAlignMode: 'text', textShadowEnabled: 'text',
  lastColor: 'text', introOrder: 'text', layerIds: 'text',
  introCharSplit: 'text', introCharDurationMs: 'text', introCharStagger: 'text',

  logoAsset: 'logo', logoAnimStyle: 'logo', logoX: 'logo', logoY: 'logo',
  logoWidth: 'logo', logoRotation: 'logo', logoAnimate: 'logo',
  logoVisible: 'logo', logoOpacity: 'logo', logoBlendMode: 'logo',
  logoBgColor: 'logo', logoBrightness: 'logo', logoContrast: 'logo',
  logoSaturation: 'logo', logoWarmth: 'logo', logoMotion: 'logo',
  logoDriftSpeed: 'logo', logoMotionReact: 'logo', logoMotionIntensity: 'logo',
  logoFx: 'logo',

  currentRatio: 'layout', clipStart: 'layout', clipDuration: 'layout',
  audioOrigin: 'layout', layerOrder: 'layout', ratioLayouts: 'layout',
  sceneBeatFlash: 'layout', sceneBeatFlashIntensity: 'layout',
  introAnimEnabled: 'layout', introDurationMs: 'layout',
};

const CATEGORIES = ['wave', 'photo', 'images', 'text', 'logo', 'layout', 'other'];

function categoryOf(key) {
  return CATEGORY_OF[key] || 'other';
}

/** Order-independent structural equality for two settings-snapshot values. */
function sameValue(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  const ak = Object.keys(a), bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  // Sorted so key ORDER (which can differ across two otherwise-identical
  // objects, e.g. photoLayersData keyed by insertion order) never produces a
  // false "changed" — only actual content differences should.
  for (const k of ak.sort()) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
    if (!sameValue(a[k], b[k])) return false;
  }
  return true;
}

/**
 * Compare a template's settings right after it was applied against the scene
 * at export time.
 *
 * @param {object|null} before - snapshot captured right after the template
 *   landed. Null means no template was ever applied this session (a blank
 *   scene exported as-is) — returns null rather than a fabricated "0% changed".
 * @param {object} after - snapshot at export time.
 * @returns {{
 *   changedKeys: string[],
 *   totalKeys: number,
 *   pctChanged: number,
 *   categoriesChanged: Record<string, boolean>,
 * }|null}
 */
export function diffSettings(before, after) {
  if (!before || typeof before !== 'object') return null;
  if (!after || typeof after !== 'object') return null;

  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changedKeys = [];
  const categoriesChanged = Object.fromEntries(CATEGORIES.map((c) => [c, false]));

  for (const key of keys) {
    if (!sameValue(before[key], after[key])) {
      changedKeys.push(key);
      categoriesChanged[categoryOf(key)] = true;
    }
  }

  const totalKeys = keys.size;
  return {
    changedKeys: changedKeys.sort(),
    totalKeys,
    pctChanged: totalKeys > 0 ? Math.round((changedKeys.length / totalKeys) * 100) : 0,
    categoriesChanged,
  };
}
