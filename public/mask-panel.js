// The SHAPE grid in a photo layer's Media tab.
//
// Inline, not a modal: you try six masks before one looks right, and a modal
// that opens and closes on every attempt makes that miserable. The Blend,
// Motion and FX grids are already inline card grids for the same reason, so
// this looks like the rest of the app rather than a new thing.
//
// Thumbnails are the real files, painted through a CSS mask — so a tile cannot
// disagree with what the canvas will draw. Same self-verifying trick the
// streaming-icon picker uses.
//
// The library (paths included) arrives in one response from /masks/index.json
// and is cached here, which is what lets the renderer stay synchronous.

import { buildMaskCatalog, isValidMaskPath, normalizeMaskFit, DEFAULT_MASK_FIT, squareFrameWithin } from './mask-math.js';
import { isFullFrame } from './frame-content-math.js';
import { rebuildPhotoProxies } from './fabric-overlay.js';

const app = () => window.__tvApp;
const MASK_DIR = '/masks';

/** slug -> path `d`. Also read by the renderer via getMaskPath(). */
const _paths = new Map();
/** slug -> Path2D, built once. */
const _path2d = new Map();
let _catalog = [];
let _loading = null;

export function getMaskPath(slug) {
  return slug ? _paths.get(slug) || null : null;
}

/** The Path2D for a slug, or null. Cached — this runs every frame. */
export function getMaskPath2D(slug) {
  if (!slug) return null;
  if (_path2d.has(slug)) return _path2d.get(slug);
  const d = _paths.get(slug);
  if (!d) return null;
  const p = new Path2D(d);
  _path2d.set(slug, p);
  return p;
}

/** Loaded catalog (slug/name pairs) — empty until ensureMaskLibrary()
 *  resolves at least once. Read by shapes-picker.js to build the mask-source
 *  tiles alongside the parametric kinds; it does not fetch its own copy of
 *  /masks/index.json, it shares this cache. */
export function getMaskCatalog() { return _catalog; }

/** Public trigger for the same load loadLibrary() already does internally
 *  for the crop-mask grid — exported so a second caller (shapes-picker.js)
 *  can await the same cache instead of fetching /masks/index.json twice. */
export function ensureMaskLibrary() { return loadLibrary(); }

async function loadLibrary() {
  if (_loading) return _loading;
  _loading = (async () => {
    const resp = await fetch(`${MASK_DIR}/index.json`);
    if (!resp.ok) throw new Error(`Mask index ${resp.status}`);
    const data = await resp.json();
    for (const m of data.masks || []) {
      const slug = m.file.replace(/\.svg$/, '');
      // Validated again on this side: the server is not the only thing that
      // could hand us a `d`, and a bad one reaches Path2D otherwise.
      if (isValidMaskPath(m.d)) _paths.set(slug, m.d);
    }
    _catalog = buildMaskCatalog(data.files);
    // A scene restored from a save may already reference a mask, and nothing
    // has drawn it yet because the paths were not here.
    app()?.kickRender?.();
    return _catalog;
  })();
  return _loading;
}

// ── Applying ─────────────────────────────────────────────────────────────────

function layerOf(id) {
  return app()?.photoLayers?.[id] || null;
}

function setMask(id, slug) {
  const layer = layerOf(id);
  if (!layer) return;
  const hadShape = !!layer.maskShape;
  layer.maskShape = slug || null;
  // Stamp the fit explicitly the first time a shape is chosen, so a layer's
  // appearance is recorded in its own data rather than inherited from a
  // default that might later change under scenes already saved.
  if (slug && !layer.maskFit) layer.maskFit = DEFAULT_MASK_FIT;
  // Give a NEW shape honest proportions. Masks are authored square, so one
  // applied to a full-bleed 9:16 layer is born as an extreme ellipse — a shape
  // nobody chose. Squaring the frame is what Canva does when you add a shape,
  // and stretching it afterwards is then a deliberate drag.
  //
  // Only when the layer is still full-bleed, and only on the FIRST shape: a
  // frame the user has already sized is a decision, and swapping between
  // shapes must not keep resetting it.
  if (slug && !hadShape && isFullFrame(layer.frame)) {
    // From ratioMap, not a hardcoded 1080x1920: "square in pixels" depends on
    // the artboard, and assuming 9:16 would put a squashed shape on every 1:1
    // and 4:5 scene — the exact bug being fixed.
    const a = app();
    const art = a?.ratioMap?.[a?.currentRatio];
    if (art?.w && art?.h) {
      layer.frame = squareFrameWithin(layer.frame, art.w, art.h);
      // The frame moved, so the selection box must be rebuilt from it — a
      // stale proxy writes its old geometry back on the next drag.
      rebuildPhotoProxies();
    }
  }
  syncGrid(id);
  app()?.saveSettings?.();
  app()?.kickRender?.();
}

function setMaskFit(id, fit) {
  const layer = layerOf(id);
  if (!layer) return;
  layer.maskFit = normalizeMaskFit(fit);
  syncGrid(id);
  app()?.saveSettings?.();
  app()?.kickRender?.();
}

/**
 * Preview a mask without committing it.
 *
 * Read by the renderer, the same way _motionHoverPreview is for the FX grid:
 * the answer depends entirely on where the subject sits, so seeing it beats
 * clicking through 25 of them.
 */
let _hover = null;
export function maskHoverPreview() { return _hover; }

function setHover(id, slug) {
  _hover = slug ? { layerId: id, slug } : null;
  app()?.kickRender?.();
}

// ── Grid ─────────────────────────────────────────────────────────────────────

function tile(id, slug, name) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'mask-card';
  btn.dataset.maskSlug = slug || '';
  btn.title = name;
  if (slug) {
    const mark = document.createElement('span');
    mark.className = 'mask-card-shape';
    const url = `url("${MASK_DIR}/${slug}.svg")`;
    mark.style.webkitMaskImage = url;
    mark.style.maskImage = url;
    btn.appendChild(mark);
  } else {
    btn.innerHTML = '<span class="mask-card-none">None</span>';
  }
  btn.addEventListener('click', () => { _hover = null; setMask(id, slug); });
  if (slug) {
    btn.addEventListener('mouseenter', () => setHover(id, slug));
    btn.addEventListener('mouseleave', () => setHover(id, null));
  }
  return btn;
}

/** Exported so the drawer can re-sync after borrowing the grid: hosting moves
 *  the DOM but does not re-run the render that sets the active tile. */
export function syncMaskGrid(id) { syncGrid(id); }

function syncGrid(id) {
  // Searched document-wide, NOT scoped to the layer card.
  //
  // The Mask panel borrows this grid out of the layer card and into the
  // drawer, so while that view is open the grid is not a descendant of the
  // card. Rooting these lookups at the card meant every one of them found
  // nothing exactly when the grid was on screen: switching layers showed no
  // active shape for either, because the active class was being applied to a
  // node set that was empty. Every selector below already carries ${id}, which
  // is unique per layer, so the card scope bought nothing to begin with.
  const $$ = sel => document.querySelectorAll(sel);
  const $1 = sel => document.querySelector(sel);

  const current = layerOf(id)?.maskShape || '';
  $$(`[data-mask-grid="${id}"] .mask-card`).forEach(el => {
    el.classList.toggle('active', el.dataset.maskSlug === current);
  });
  // The collapsed row has to carry the current shape, or closing the section
  // hides the only evidence that a mask is applied at all.
  const label = $1(`[data-mask-label="${id}"]`);
  if (label) {
    label.textContent = current
      ? (_catalog.find(e => e.slug === current)?.name || current)
      : 'None';
  }
  const swatch = $1(`[data-mask-swatch="${id}"]`);
  if (swatch) {
    swatch.hidden = !current;
    if (current) {
      const url = `url("${MASK_DIR}/${current}.svg")`;
      swatch.style.webkitMaskImage = url;
      swatch.style.maskImage = url;
    }
  }
  // Stretch vs contain means nothing without a mask.
  const fitRow = $1(`[data-mask-fit-row="${id}"]`);
  if (fitRow) fitRow.hidden = !current;
  const fit = normalizeMaskFit(layerOf(id)?.maskFit);
  $$(`[data-mask-fit="${id}"] .seg-btn`).forEach(b => {
    b.classList.toggle('active', b.dataset.fit === fit);
  });
}

/**
 * Append the SHAPE block to a photo layer's Media tab.
 *
 * Placed with Fit to image / Fill artboard rather than beside Opacity and
 * Blend: those three all answer "what shape does this layer occupy", while
 * opacity and blend answer how it mixes with what is under it.
 */
export function mountMaskGrid(card, id) {
  const pane = card?.querySelector('[data-tab="bg"]');
  if (!pane || card.querySelector(`[data-mask-grid="${id}"]`)) return;

  // Open by default, but placed last (below Blend) and at six-per-row rather
  // than four. The original problem was not that the grid was visible — it
  // was that twenty-five large tiles sat ABOVE everything else, so the panel
  // led with its rarest decision. Moving it to the end and shrinking the
  // tiles fixes the ordering without hiding a visual control behind a click,
  // which for a shape picker is the wrong trade: you choose these by looking.
  //
  // Still <details>, so it can be collapsed once chosen, and so it survives
  // the eventual move into the Stage D drill-down shell.
  const wrap = document.createElement('details');
  wrap.open = true;
  wrap.className = 'settings-group mask-collapse';
  wrap.innerHTML = `
    <summary class="mask-summary">
      <span class="settings-section-label mb-0">Shape</span>
      <span class="mask-summary-value">
        <span class="mask-summary-swatch" data-mask-swatch="${id}" hidden></span>
        <span data-mask-label="${id}">None</span>
      </span>
      <i class="bi bi-chevron-right mask-summary-caret" aria-hidden="true"></i>
    </summary>
    <div class="mask-card-grid mt-2" data-mask-grid="${id}"></div>
    <div class="d-flex align-items-center gap-2 mt-2" data-mask-fit-row="${id}" hidden>
      <span class="text-muted small">Fit</span>
      <div class="tv-segment" role="group" aria-label="Mask fit" data-mask-fit="${id}">
        <button type="button" class="seg-btn" data-fit="stretch">Stretch</button>
        <button type="button" class="seg-btn" data-fit="contain">Contain</button>
      </div>
    </div>`;

  // Last in the Media tab, after Opacity and Blend. Shape is the least-used
  // control here and the tallest, so it is the one that should be scrolled
  // to rather than scrolled past.
  pane.appendChild(wrap);

  wrap.querySelector(`[data-mask-fit="${id}"]`).addEventListener('click', e => {
    const btn = e.target.closest('[data-fit]');
    if (btn) setMaskFit(id, btn.dataset.fit);
  });

  const grid = wrap.querySelector(`[data-mask-grid="${id}"]`);
  loadLibrary().then(catalog => {
    grid.appendChild(tile(id, '', 'No shape'));
    for (const e of catalog) grid.appendChild(tile(id, e.slug, e.name));
    syncGrid(id);
    // These tiles are built here, asynchronously, well after the layer card
    // mounted and ran its lock sweep — so on a locked layer they were born
    // enabled and stayed clickable. Anything that adds controls to a card
    // after mount has to re-assert the lock.
    window.__tvApp?.applyLayerLockUI?.(id);
  }).catch(() => {
    grid.innerHTML = '<div class="text-muted small">Could not load shapes.</div>';
  });

  syncGrid(id);
}
