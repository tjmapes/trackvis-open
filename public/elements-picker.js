// The Elements picker — decorative graphics (arrows, blobs, doodles,
// scribbles, shapes…) and Fluent Emoji, in one modal with two sources.
//
// One entry point rather than two: both answer "put a small decorative thing
// on the artboard", and a separate menu item for each would make the user
// choose a library before knowing which one has what they want. The source
// segment is the same shell as the Pexels picker's Video/Photo tabs.
//
// Graphics browses as a two-level drill-down (category tiles -> back button
// + item grid), driven by drill-down-panel.js — the first real caller of
// that module. Emoji is untouched: still a scrolling chip row of groups +
// search, since "as they are" was the explicit call on this rewrite. The two
// sources no longer share one grid/status pair (#elementGraphicsRoot vs
// #elementGraphicsItem for graphics, #elementEmojiGrid/#elementEmojiStatus
// for emoji) — renderChunked takes its target elements as parameters instead
// of assuming one shared #elementGrid, which is what makes that split safe.
//
// Tiles are plain `<img loading="lazy">` and render in chunks (see
// CHUNK_SIZE): the emoji library is 1,595 files, and building that many DOM
// nodes at once is what made an earlier attempt at this stall on open.
// Native lazy-loading handles the decode; chunking handles the DOM.
//
// All parsing/ordering/search lives in elements-catalog.js and
// emoji-catalog.js, both pure and unit-tested. This file is the DOM half.

import { buildElementCatalog, orderedCategories, categoryLabel, svgRasterSize } from './elements-catalog.js';
import { buildEmojiCatalog, orderedEmojiGroups, emojiGroupLabel, searchEmoji } from './emoji-catalog.js';
import { initDrillDown } from './drill-down-panel.js';

import { markSource } from './pexels.js';

const app = () => window.__tvApp;
const ELEMENTS_DIR = '/elements';
const EMOJI_DIR = '/emoji';
/** Tiles rendered per batch; the rest follow as the sentinel scrolls in. */
const CHUNK_SIZE = 120;

let _source = 'graphics'; // 'graphics' | 'emoji'
let _catalog = null;      // graphics: category -> entries
let _order = [];
let _activeCategory = null;
let _emojiManifest = null;
let _emojiCatalog = null;
let _emojiOrder = [];
let _activeEmojiGroup = null;
let _emojiQuery = '';
let _chunkObserver = null;
let _graphicsController = null; // drill-down-panel.js instance for #elementGraphicsPane

async function fetchCatalog() {
  if (_catalog) return _catalog;
  const resp = await fetch(`${ELEMENTS_DIR}/index.json`);
  if (!resp.ok) throw new Error(`Elements index ${resp.status}`);
  const data = await resp.json();
  _catalog = buildElementCatalog(data.files);
  _order = orderedCategories(_catalog);
  return _catalog;
}

async function fetchEmoji() {
  if (_emojiManifest) return _emojiManifest;
  const resp = await fetch(`${EMOJI_DIR}/manifest.json`);
  if (!resp.ok) throw new Error(`Emoji manifest ${resp.status}`);
  _emojiManifest = await resp.json();
  _emojiCatalog = buildEmojiCatalog(_emojiManifest);
  _emojiOrder = orderedEmojiGroups(_emojiCatalog);
  return _emojiManifest;
}

// ── Tiles ────────────────────────────────────────────────────────────────────

function buildTile({ src, title, onPick, isEmoji }) {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'pexels-item' + (isEmoji ? ' emoji-item' : '');
  tile.title = title;
  const img = document.createElement('img');
  img.src = src;
  img.loading = 'lazy';
  img.alt = '';
  tile.appendChild(img);
  tile.addEventListener('click', onPick);
  return tile;
}

function graphicTile(entry) {
  return buildTile({
    src: `${ELEMENTS_DIR}/${entry.file}`,
    title: categoryLabel(entry.category),
    isEmoji: false,
    onPick: () => void place(`${ELEMENTS_DIR}/${entry.file}`, categoryLabel(entry.category)),
  });
}

function emojiTile(entry) {
  return buildTile({
    src: `${EMOJI_DIR}/${entry.slug}.svg`,
    title: entry.name,
    isEmoji: true,
    onPick: () => void place(`${EMOJI_DIR}/${entry.slug}.svg`, entry.name),
  });
}

/**
 * Render `items` into `grid` a chunk at a time.
 *
 * A sentinel after the last rendered tile pulls in the next batch when it
 * scrolls into view, so a 343-emoji group (or a 200-hit search) costs the
 * same on open as a 12-item one. Takes its target grid/status elements as
 * parameters rather than looking up one hardcoded id, since graphics and
 * emoji now render into two different grids.
 */
function renderChunked(items, makeTile, grid, status) {
  if (!grid) return;
  _chunkObserver?.disconnect();
  grid.innerHTML = '';
  if (status) {
    status.hidden = items.length > 0;
    if (!items.length) status.textContent = 'Nothing here.';
  }
  if (!items.length) return;

  let rendered = 0;
  const sentinel = document.createElement('div');
  sentinel.style.cssText = 'grid-column:1/-1;height:1px';

  const renderNext = () => {
    const slice = items.slice(rendered, rendered + CHUNK_SIZE);
    slice.forEach(entry => grid.insertBefore(makeTile(entry), sentinel));
    rendered += slice.length;
    if (rendered >= items.length) {
      _chunkObserver?.disconnect();
      sentinel.remove();
    }
  };

  grid.appendChild(sentinel);
  renderNext();
  if (rendered < items.length) {
    _chunkObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) renderNext();
    }, { root: grid, rootMargin: '400px' });
    _chunkObserver.observe(sentinel);
  }
}

// ── Views ────────────────────────────────────────────────────────────────────

function renderGrid() {
  if (_source === 'graphics') {
    // Nothing to render until a category has been entered — the root view
    // IS the empty/landing state now, unlike the old chip row which always
    // had some category pre-selected.
    if (!_activeCategory) return;
    renderChunked(
      _catalog?.[_activeCategory] || [], graphicTile,
      document.getElementById('elementGrid'), document.getElementById('elementStatus'),
    );
    return;
  }
  const items = _emojiQuery
    ? searchEmoji(_emojiManifest, _emojiQuery)
    : (_emojiCatalog?.[_activeEmojiGroup] || []);
  renderChunked(
    items, emojiTile,
    document.getElementById('elementEmojiGrid'), document.getElementById('elementEmojiStatus'),
  );
}

/** Emoji-only now — graphics browses via renderGraphicsRoot()'s tile grid
 *  instead of a chip row. */
function renderTabs() {
  const host = document.getElementById('elementTabs');
  if (!host) return;
  host.innerHTML = '';
  // A search spans every group, so highlighting one would be a lie.
  const searching = !!_emojiQuery;
  for (const cat of _emojiOrder) {
    const btn = document.createElement('button');
    btn.className = 'seg-btn' + (!searching && cat === _activeEmojiGroup ? ' active' : '');
    btn.textContent = emojiGroupLabel(cat);
    btn.style.flexShrink = '0';
    btn.addEventListener('click', () => {
      _activeEmojiGroup = cat;
      _emojiQuery = '';
      const inp = document.getElementById('emojiSearchInput');
      if (inp) inp.value = '';
      renderTabs();
      renderGrid();
    });
    host.appendChild(btn);
  }
}

/** Root of the Graphics drill-down: one tile per category, built once per
 *  catalog fetch (categories don't change within a session, unlike the
 *  chip row this replaces which had to rebuild on every selection). The
 *  tile's icon is the category's own first asset, not an invented Lucide
 *  glyph — accurate by construction, and there's no existing category ->
 *  icon mapping in the catalog to guess from. */
function renderGraphicsRoot() {
  const host = document.getElementById('elementGraphicsRoot');
  if (!host || host.childElementCount) return;
  for (const cat of _order) {
    const entries = _catalog?.[cat] || [];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'motion-card motion-card--stacked';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'motion-card-icon';
    if (entries[0]) {
      const img = document.createElement('img');
      img.src = `${ELEMENTS_DIR}/${entries[0].file}`;
      img.alt = '';
      img.loading = 'lazy';
      iconSpan.appendChild(img);
    }
    const label = document.createElement('span');
    label.textContent = categoryLabel(cat);
    btn.append(iconSpan, label);
    btn.addEventListener('click', () => enterCategory(cat));
    host.appendChild(btn);
  }
}

function enterCategory(cat) {
  _activeCategory = cat;
  const crumb = document.getElementById('elementGraphicsCrumbTitle');
  if (crumb) crumb.textContent = categoryLabel(cat);
  _graphicsController?.goto('item');
  renderGrid();
}

async function setSource(source) {
  _source = source;
  document.getElementById('elementTabGraphics')?.classList.toggle('active', source === 'graphics');
  document.getElementById('elementTabEmoji')?.classList.toggle('active', source === 'emoji');
  const graphicsPane = document.getElementById('elementGraphicsPane');
  const emojiPane = document.getElementById('elementEmojiPane');
  if (graphicsPane) graphicsPane.hidden = source !== 'graphics';
  if (emojiPane) emojiPane.hidden = source !== 'emoji';
  const searchWrap = document.getElementById('emojiSearchWrap');
  if (searchWrap) searchWrap.hidden = source !== 'emoji';
  // The emoji chip row lives in the always-visible sticky header, not inside
  // #elementEmojiPane, so it needs its own visibility toggle.
  const tabsHost = document.getElementById('elementTabs');
  if (tabsHost) tabsHost.hidden = source !== 'emoji';
  if (source !== 'graphics') _chunkObserver?.disconnect();

  try {
    if (source === 'emoji') {
      const status = document.getElementById('elementEmojiStatus');
      if (status) { status.hidden = false; status.textContent = 'Loading emoji…'; }
      await fetchEmoji();
      if (!_activeEmojiGroup || !_emojiCatalog[_activeEmojiGroup]) _activeEmojiGroup = _emojiOrder[0] || null;
      renderTabs();
      renderGrid();
    } else {
      await fetchCatalog();
      renderGraphicsRoot();
      // Resume into the drilled view only if a category was already chosen
      // this session — otherwise land on the root grid, which is now the
      // correct empty/landing state (the old chip row always forced some
      // category active; a drill-down doesn't need to).
      if (_activeCategory && _catalog[_activeCategory]) {
        const crumb = document.getElementById('elementGraphicsCrumbTitle');
        if (crumb) crumb.textContent = categoryLabel(_activeCategory);
        _graphicsController?.goto('item');
        renderGrid();
      } else {
        _graphicsController?.reset();
      }
    }
  } catch (err) {
    console.error('[elements] could not load catalog', err);
    const status = document.getElementById(source === 'emoji' ? 'elementEmojiStatus' : 'elementStatus');
    if (status) { status.hidden = false; status.textContent = 'Could not load that library.'; }
  }
}

// ── Placing ──────────────────────────────────────────────────────────────────

/**
 * Fetch an SVG and hand back a data URI with a large intrinsic size.
 *
 * The canvas rasterises an SVG at the size the FILE declares, not the size
 * the layer occupies — so a 32×32 Fluent emoji blown up to fill a layer
 * arrives pixelated. Rewriting the root width/height (viewBox untouched, so
 * the artwork is unchanged) fixes it at the only point that matters: before
 * the image is decoded.
 *
 * The data URI is also what gets handed to applyLoadedImage as the source,
 * so a reload restores the crisp version rather than re-fetching the 32px
 * original. Falls back to the plain URL if anything here fails — a slightly
 * soft emoji beats no emoji.
 */
async function svgSourceAtRasterSize(url) {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return url;
    const doc = new DOMParser().parseFromString(await resp.text(), 'image/svg+xml');
    const svg = doc.querySelector('svg');
    if (!svg || doc.querySelector('parsererror')) return url;
    const vb = (svg.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
    const { width, height } = svgRasterSize(
      vb.length === 4 ? vb[2] : svg.getAttribute('width'),
      vb.length === 4 ? vb[3] : svg.getAttribute('height'),
    );
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    const markup = new XMLSerializer().serializeToString(svg);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
  } catch (_) {
    return url;
  }
}

async function place(url, displayName) {
  const a = app();
  if (!a) return;
  bootstrap.Modal.getInstance(document.getElementById('elementPickerModal'))?.hide();

  const target = window._elementLayerTarget || null;
  window._elementLayerTarget = null;

  try {
    const src = await svgSourceAtRasterSize(url);
    const img = await a.loadImageFromUrl(src);
    const layerId = target || a.addPhotoLayer?.();
    if (!layerId) return;
    a.applyLoadedImage?.(img, displayName, { layerId, sessionSourceUrl: src });
    markSource(layerId, 'elements');
    a.saveSettings?.();
    window.__fabricOverlaySelectProxy?.(layerId);
  } catch (err) {
    console.error('[elements] could not place', err);
  }
}

/** Open the picker. Pass a layer id to replace that layer's media instead of
 *  creating a new layer. */
export function openElementPicker(layerTarget = null) {
  window._elementLayerTarget = layerTarget;
  bootstrap.Modal.getOrCreateInstance(document.getElementById('elementPickerModal')).show();
}

/** Wires a layer's own "Elements" button to replace that layer's media in
 *  place, mirroring initIconLayerPanel in streaming-icons.js. */
export function initElementLayerPanel(card, id) {
  card.querySelector(`#${id}ElementsBtn`)?.addEventListener('click', () => openElementPicker(id));
}

/** Render inside the Assets panel rather than the modal. See the note in
 *  pexels.js mountPexelsInline — the body is moved, not copied. */
export function mountElementsInline(host) {
  const body = document.querySelector('#elementPickerModal .modal-body');
  if (!host || !body) return;
  if (body.parentElement !== host) host.appendChild(body);
  void setSource(_source);
}

/** Where the next pick should land. null = create a layer for it. */
export function setElementTarget(layerTarget) {
  window._elementLayerTarget = layerTarget;
}

export function initElementsPicker() {
  const modalEl = document.getElementById('elementPickerModal');
  if (!modalEl) return;

  const graphicsPane = document.getElementById('elementGraphicsPane');
  if (graphicsPane) {
    _graphicsController = initDrillDown(graphicsPane, { initial: 'root' });
    // Leaving the item view — via the back button or a source switch away
    // from graphics — means whatever chunk-load was in flight for it is no
    // longer relevant. The chunking logic itself never had to handle
    // "navigated away mid-load" before (the old single-grid design only
    // ever swapped WHICH items rendered into the same always-visible grid,
    // never hid the grid itself), so this is a real gap the drill-down
    // makes reachable in normal use, not just on modal close.
    graphicsPane.addEventListener('drilldown:change', e => {
      if (e.detail.view !== 'item') _chunkObserver?.disconnect();
    });
  }

  document.getElementById('elementTabGraphics')?.addEventListener('click', () => {
    if (_source !== 'graphics') void setSource('graphics');
  });
  document.getElementById('elementTabEmoji')?.addEventListener('click', () => {
    if (_source !== 'emoji') void setSource('emoji');
  });

  let searchTimer = null;
  document.getElementById('emojiSearchInput')?.addEventListener('input', e => {
    const q = e.target.value;
    clearTimeout(searchTimer);
    // Debounced: ranking 1,595 entries per keystroke is cheap but rebuilding
    // the grid is not.
    searchTimer = setTimeout(() => {
      _emojiQuery = q;
      renderTabs();
      renderGrid();
    }, 120);
  });

  modalEl.addEventListener('show.bs.modal', () => { void setSource(_source); });
  modalEl.addEventListener('hidden.bs.modal', () => { _chunkObserver?.disconnect(); });
}
