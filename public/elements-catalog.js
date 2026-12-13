// Decorative "Elements" library geometry — filename parsing and catalogue
// ordering. Pure: no DOM, no fetch, no canvas.
//
// Same directory-as-catalogue principle as masks/streaming-icons: the folder
// listing IS the library. Unlike a mask (one path, stripped of paint) or a
// streaming icon (one recolorable mark), an Element is a full decorative SVG
// rendered as-is — arrows, blobs, scribbles, underlines — so nothing here
// touches the file's markup, only its name.

/** Curated category order for the tab strip; anything unlisted sorts after, A-Z. */
const CATEGORY_ORDER = [
  'shape', 'blob', 'doodle', 'scribble', 'line', 'loop',
  'spiral', 'whirl', 'arrow', 'underline', 'sprinkle', 'punctuation',
];

/** Category id -> tab label. Anything unlisted is titlecased from its id. */
const CATEGORY_LABELS = {
  shape: 'Shapes', blob: 'Blobs', doodle: 'Doodles', scribble: 'Scribbles',
  line: 'Lines', loop: 'Loops', spiral: 'Spirals', whirl: 'Whirls',
  arrow: 'Arrows', underline: 'Underlines', sprinkle: 'Sprinkles', punctuation: 'Punctuation',
};

export function categoryLabel(category) {
  return CATEGORY_LABELS[category] || (category.charAt(0).toUpperCase() + category.slice(1));
}

/**
 * Turn a filename into a catalogue entry, or null.
 *
 * Filenames are `category-N.svg`, kebab-case, N a plain integer — that N is
 * used only for stable sort order, never shown to the user.
 */
export function parseElementFilename(filename) {
  if (typeof filename !== 'string' || !filename.toLowerCase().endsWith('.svg')) return null;
  const slug = filename.slice(0, -4);
  const m = /^([a-z]+(?:-[a-z]+)*)-(\d+)$/.exec(slug);
  if (!m) return null;
  return { file: filename, slug, category: m[1], index: parseInt(m[2], 10) };
}

/** Group + order a directory listing into { category: [entries...] }. */
/**
 * The intrinsic size to give an SVG before it is rasterised onto the canvas.
 *
 * An SVG is drawn at its OWN width/height, not at the size it ends up on the
 * artboard — so a 32×32 Fluent emoji scaled up to fill a layer rasterises at
 * 32px and lands on the canvas as mush. Rewriting the root width/height (the
 * viewBox is untouched, so nothing reflows) makes the browser rasterise at a
 * useful resolution instead.
 *
 * Fits the long edge to `target` and keeps the aspect ratio, so a wide
 * underline does not become a 1024×1024 sheet of mostly-nothing.
 *
 * @returns {{width:number,height:number}}
 */
export function svgRasterSize(viewBoxW, viewBoxH, target = 1024) {
  const w = Number(viewBoxW) || 0;
  const h = Number(viewBoxH) || 0;
  if (w <= 0 || h <= 0) return { width: target, height: target };
  const scale = target / Math.max(w, h);
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

export function buildElementCatalog(filenames) {
  const entries = (filenames || []).map(parseElementFilename).filter(Boolean);
  const byCategory = {};
  for (const e of entries) {
    (byCategory[e.category] ||= []).push(e);
  }
  for (const cat of Object.keys(byCategory)) {
    byCategory[cat].sort((a, b) => a.index - b.index);
  }
  return byCategory;
}

/** Category ids present, in curated-then-alphabetical order. */
export function orderedCategories(byCategory) {
  const present = Object.keys(byCategory || {});
  const rank = cat => {
    const i = CATEGORY_ORDER.indexOf(cat);
    return i === -1 ? CATEGORY_ORDER.length : i;
  };
  return present.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
