// Streaming-icon catalogue, derived from filenames.
//
// The whole catalogue is the directory listing. Naming carries the metadata:
//
//   spotify-icon.svg   Spotify, the symbol
//   spotify-logo.svg   Spotify, the wordmark
//
// so adding a platform is dropping files in — no code change, no registry to
// keep in sync. Same principle as `/templates/index.json`, which builds itself
// from whatever `.json` files exist.
//
// ONE FILE PER SHAPE. Every mark is authored with `fill="currentColor"` and is
// recolored on placement, so a brand-color asset would be a second file that
// only ever produces what the color already produces. Brand color lives here as
// data instead, and is just the default a freshly placed icon starts at.
//
// Pure: no DOM, no fetch. The caller supplies the filenames.

/** Display names for platforms whose slug does not title-case cleanly. */
const DISPLAY_NAMES = Object.freeze({
  'apple-music': 'Apple Music',
  'youtube-music': 'YouTube Music',
  'youtube-shorts': 'YouTube Shorts',
  'amazon-music': 'Amazon Music',
  'youtube': 'YouTube',
  'soundcloud': 'SoundCloud',
  'listen-now': 'Listen now',
  'out-now': 'Out now',
});

/**
 * The color a freshly placed mark starts at.
 *
 * Not a constraint — the layer's Adjust tab changes it to anything. This is
 * only so the first thing you see is the mark as people know it.
 */
const BRAND_COLORS = Object.freeze({
  'spotify': '#1ed760',
  'apple-music': '#fa243c',
  'youtube': '#ff0000',
  'youtube-music': '#ff0000',
  'youtube-shorts': '#ff0000',
  'soundcloud': '#ff5500',
  'bandcamp': '#629aa9',
  // Tidal's mark is black or white depending on the background; white is the
  // one that reads on a video, and on the picker's own dark tile.
  'tidal': '#ffffff',
  'deezer': '#a238ff',
  'amazon-music': '#25d1da',
});

/** Fallback for a platform with no brand color on file. */
export const DEFAULT_ICON_COLOR = '#ffffff';

/** Order platforms appear in the picker. Anything unlisted sorts after, A-Z. */
const PLATFORM_ORDER = [
  'spotify', 'apple-music', 'youtube-music', 'youtube', 'soundcloud',
  'bandcamp', 'tidal', 'deezer', 'amazon-music',
];

const SHAPES = ['icon', 'logo'];

/** Brand color for a platform slug, or the fallback. */
export function brandColorFor(platform) {
  return BRAND_COLORS[platform] || DEFAULT_ICON_COLOR;
}

/**
 * Parse one filename into a catalogue entry, or null if it does not match.
 *
 * Returns null rather than guessing for anything unrecognised — a README or a
 * stray file must not become a broken picker tile.
 */
export function parseIconFilename(filename) {
  if (typeof filename !== 'string' || !filename.toLowerCase().endsWith('.svg')) return null;
  const parts = filename.slice(0, -4).split('-');
  if (parts.length < 2) return null;

  const shape = parts.pop();
  if (!SHAPES.includes(shape)) return null;

  const platform = parts.join('-');
  if (!platform) return null;

  return {
    file: filename,
    platform,
    name: DISPLAY_NAMES[platform] || platform.replace(/(^|-)([a-z])/g, (_, s, c) => (s ? ' ' : '') + c.toUpperCase()),
    shape,
    color: brandColorFor(platform),
  };
}

/**
 * Reject anything that is not a plain hex color.
 *
 * The value ends up inside SVG markup that gets loaded as an image, so an
 * unvalidated string is a markup-injection hole — `"/><script>` would break out
 * of the attribute. Hex-only is all the picker offers and all it needs.
 */
export function isValidCssColor(color) {
  return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color.trim());
}

/**
 * Recolor a mark's markup.
 *
 * Every mark is authored with `fill="currentColor"`, so substituting that token
 * is the whole job. An invalid color leaves the markup alone rather than
 * corrupting it.
 */
export function recolorSvgMarkup(svgText, color) {
  if (typeof svgText !== 'string') return '';
  if (!isValidCssColor(color)) return svgText;
  return svgText.replace(/currentColor/g, color);
}

/**
 * Encode SVG markup as a data URI an <img> can load.
 *
 * `encodeURIComponent` rather than base64: it stays readable in devtools, and
 * the result is what gets persisted as the layer's `sourceUrl`, so a scene can
 * restore an icon with no network fetch and no blob in IndexedDB.
 */
export function svgToDataUri(svgText) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
}

/**
 * Build the catalogue from a directory listing, grouped by shape.
 *
 * Grouped by shape rather than by platform because the picker offers symbols
 * and wordmarks as two tabs — with one file each, a per-platform group would be
 * a heading over a single tile.
 */
export function buildIconCatalog(filenames) {
  const entries = (filenames || []).map(parseIconFilename).filter(Boolean);
  const rank = p => {
    const i = PLATFORM_ORDER.indexOf(p);
    return i === -1 ? PLATFORM_ORDER.length : i;
  };
  const byPlatform = (a, b) => rank(a.platform) - rank(b.platform) || a.platform.localeCompare(b.platform);
  return {
    icon: entries.filter(e => e.shape === 'icon').sort(byPlatform),
    logo: entries.filter(e => e.shape === 'logo').sort(byPlatform),
  };
}
