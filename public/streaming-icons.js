// Streaming-icon picker, and the color control for a placed mark.
//
// The picker is deliberately the same shell as the Pexels one — same dialog,
// same header, same segmented tabs, same grid geometry — because it is the same
// job: browse a set, pick one.
//
// Color is NOT chosen in the modal. Choosing it there meant that once a mark
// was on the artboard there was no way to change it, which reads as broken. A
// mark arrives in its brand color and its own Adjust tab recolors it, like
// every other layer property.
//
// All the string and arithmetic work lives in `icon-catalog.js`, which is pure
// and unit-tested. This file is the DOM half.

import {
  buildIconCatalog, recolorSvgMarkup, svgToDataUri, isValidCssColor, DEFAULT_ICON_COLOR,
} from './icon-catalog.js';

import { markSource } from './pexels.js';

const app = () => window.__tvApp;
const ICON_DIR = '/icons/streaming';

let _catalog = null;
let _shape = 'icon';
/** Fetched SVG markup, by filename. Marks are a few KB and never change. */
const _markup = {};

async function fetchCatalog() {
  if (_catalog) return _catalog;
  const resp = await fetch(`${ICON_DIR}/index.json`);
  if (!resp.ok) throw new Error(`Icon index ${resp.status}`);
  const data = await resp.json();
  // The listing is raw filenames; the pure module owns naming and ordering, so
  // there is one source of truth for both.
  _catalog = buildIconCatalog(data.files);
  return _catalog;
}

async function fetchMarkup(file) {
  if (!_markup[file]) {
    const resp = await fetch(`${ICON_DIR}/${file}`);
    if (!resp.ok) throw new Error(`Icon ${file} ${resp.status}`);
    _markup[file] = await resp.text();
  }
  return _markup[file];
}

/** Markup for `file` painted in `color`, as a data URI. */
async function iconDataUri(file, color) {
  return svgToDataUri(recolorSvgMarkup(await fetchMarkup(file), color));
}

// ── Picker ───────────────────────────────────────────────────────────────────

function buildTile(entry) {
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'pexels-item icon-item';
  tile.title = `${entry.name} ${entry.shape === 'logo' ? 'wordmark' : 'symbol'}`;

  // A CSS mask paints the mark in its brand color straight from the file — no
  // fetch, no re-encoding, and the tile shows exactly what will be placed.
  const mark = document.createElement('span');
  mark.className = 'icon-mark';
  const url = `url("${ICON_DIR}/${entry.file}")`;
  mark.style.webkitMaskImage = url;
  mark.style.maskImage = url;
  mark.style.background = entry.color;
  tile.appendChild(mark);

  const label = document.createElement('span');
  label.className = 'icon-item-label';
  label.textContent = entry.name;
  tile.appendChild(label);

  tile.addEventListener('click', () => { void pickIcon(entry); });
  return tile;
}

function renderGrid() {
  const grid = document.getElementById('iconGrid');
  if (!grid || !_catalog) return;
  grid.innerHTML = '';
  const items = _catalog[_shape] || [];
  if (!items.length) {
    grid.innerHTML = '<div class="text-muted small text-center py-4">Nothing here yet.</div>';
    return;
  }
  items.forEach(entry => grid.appendChild(buildTile(entry)));
}

function setShape(shape) {
  _shape = shape;
  document.getElementById('iconTabIcon')?.classList.toggle('active', shape === 'icon');
  document.getElementById('iconTabLogo')?.classList.toggle('active', shape === 'logo');
  renderGrid();
}

async function pickIcon(entry) {
  const a = app();
  if (!a) return;
  bootstrap.Modal.getInstance(document.getElementById('iconPickerModal'))?.hide();

  const target = window._iconLayerTarget || null;
  window._iconLayerTarget = null;

  try {
    const url = await iconDataUri(entry.file, entry.color);
    const img = await a.loadImageFromUrl(url);
    const layerId = target || a.addPhotoLayer?.();
    if (!layerId) return;
    a.applyLoadedImage?.(img, entry.name, { layerId, sessionSourceUrl: url });
    markSource(layerId, 'icons');
    // Remembered so the Adjust tab can recolor from the original markup rather
    // than trying to reverse a rasterised image. Both are plain fields, so they
    // ride the existing photoLayers persistence with nothing to add.
    const layer = a.photoLayers?.[layerId];
    if (layer) { layer.iconFile = entry.file; layer.iconColor = entry.color; }
    a.saveSettings?.();
    mountIconColorRow(document.querySelector(`.layer-card[data-layer="${layerId}"]`), layerId);
    // Select it on the canvas, not just in the nav. The overlay's own
    // pending-selection path usually gets there, but it is a race: any rebuild
    // landing in between with something already selected clears the intent.
    window.__fabricOverlaySelectProxy?.(layerId);
  } catch (err) {
    console.error('[icons] could not place icon', err);
  }
}

/** Open the picker. Pass a layer id to replace that layer's media instead of
 *  creating a new layer. */
export function openIconPicker(layerTarget = null) {
  window._iconLayerTarget = layerTarget;
  bootstrap.Modal.getOrCreateInstance(document.getElementById('iconPickerModal')).show();
}

// ── Color control, in the layer's Adjust tab ─────────────────────────────────

/** Repaint a placed mark in `color`, keeping its frame and everything else. */
async function recolorLayer(id, color) {
  const a = app();
  const layer = a?.photoLayers?.[id];
  if (!layer?.iconFile || !isValidCssColor(color)) return;
  try {
    const url = await iconDataUri(layer.iconFile, color);
    const img = await a.loadImageFromUrl(url);
    // resetFocus:false is what keeps the framing — without it the mark jumps
    // back to a fresh natural frame every time the color changes.
    a.applyLoadedImage?.(img, layer._imgName || 'Icon', { layerId: id, resetFocus: false, sessionSourceUrl: url });
    layer.iconColor = color;
    paintSwatch(id, color);
    a.saveSettings?.();
  } catch (err) {
    console.error('[icons] could not recolor', err);
  }
}

/** Show the layer's current color on its swatch button. */
function paintSwatch(id, color) {
  const btn = document.querySelector(`[data-open-color-picker="icon:${id}"]`);
  if (!btn) return;
  btn.style.background = color;
  btn.classList.add('active');
}

/**
 * Add the color control to a photo layer's Adjust tab, if it is an icon layer.
 *
 * The control is the same `color-picker-btn` a text layer uses, driving the
 * same shared `#globalColorPicker` — a mark's color is the same kind of
 * property as a text layer's color, so it should not look or behave like a
 * different one. main.js's target dispatch calls back into `recolorLayer` via
 * `window.__tvRecolorIcon`, because re-rendering the SVG belongs here.
 *
 * Built at mount rather than in the panel's HTML template because it applies to
 * icon layers only.
 */
export function mountIconColorRow(card, id) {
  if (!card) return;
  const pane = card.querySelector('[data-tab="adjust"]');
  const layer = app()?.photoLayers?.[id];
  const existing = card.querySelector(`[data-icon-colors="${id}"]`);
  if (!pane || !layer?.iconFile) { existing?.remove(); return; }

  const color = layer.iconColor || DEFAULT_ICON_COLOR;
  if (!existing) {
    const row = document.createElement('div');
    row.className = 'settings-group';
    row.dataset.iconColors = id;
    row.innerHTML = `
      <div class="settings-section-label">Color</div>
      <button type="button" class="color-picker-btn color-picker-btn--lg" data-open-color-picker="icon:${id}" title="Pick color"></button>`;
    pane.prepend(row);
  }
  paintSwatch(id, color);
}

// ── Wiring ───────────────────────────────────────────────────────────────────

/** Called from mountPhotoLayerPanel: the Icons button plus the color control. */
export function initIconLayerPanel(card, id) {
  card.querySelector(`#${id}IconsBtn`)?.addEventListener('click', () => openIconPicker(id));
  mountIconColorRow(card, id);
}

/** Render inside the Assets panel rather than the modal. Same load path the
 *  modal's shown handler uses, so the catalogue is still fetched once. */
export async function mountIconsInline(host) {
  const body = document.querySelector('#iconPickerModal .modal-body');
  if (!host || !body) return;
  if (body.parentElement !== host) host.appendChild(body);
  const status = document.getElementById('iconStatus');
  if (_catalog) { if (status) status.hidden = true; return; }
  try {
    await fetchCatalog();
    renderGrid();
    if (status) status.hidden = true;
  } catch (_) {
    if (status) { status.hidden = false; status.textContent = 'Could not load the icon library.'; }
  }
}

/** Where the next pick should land. null = create a layer for it. */
export function setIconTarget(layerTarget) {
  window._iconLayerTarget = layerTarget;
}

/**
 * Rebuild every icon/mark layer's image from its `iconFile` + `iconColor`.
 *
 * An icon layer is fully described by those two string fields — the SVG lives
 * in our own library at a stable path. The rasterised image was only ever kept
 * in the session-image cache (a data URI under `img-<layerId>`), which does
 * not survive a template save reliably or a load on another device, so icons
 * came back as broken "image failed to load" rows. Regenerating from the
 * source markup needs no storage and cannot rot.
 *
 * Called after applySettingsObject on every load path (template, restore,
 * cloud sync). Idempotent and best-effort per layer: one missing SVG must not
 * stop the rest.
 */
export async function rehydrateIconLayers() {
  const a = app();
  // Iterate the authoritative id list, NOT Object.keys(photoLayers): a layer
  // object left in the map by a previous template (they were not always
  // pruned) would otherwise get its icon redrawn into the current scene —
  // the template-bleed the Sabrina icons showed up as in a Taylor template.
  const ids = a?.photoLayerIds;
  if (!Array.isArray(ids)) return;
  await Promise.all(ids.map(async (id) => {
    const layer = a.photoLayers?.[id];
    if (!layer?.iconFile) return;
    try {
      const url = await iconDataUri(layer.iconFile, layer.iconColor || DEFAULT_ICON_COLOR);
      const img = await a.loadImageFromUrl(url);
      a.applyLoadedImage?.(img, layer._imgName || 'Icon', { layerId: id, resetFocus: false, sessionSourceUrl: url });
    } catch (err) {
      window.tvCaptureError?.(err, { where: 'rehydrateIconLayers', iconFile: layer.iconFile });
    }
  }));
}

export function initStreamingIcons() {
  const modal = document.getElementById('iconPickerModal');
  if (!modal) return;

  document.getElementById('iconTabIcon')?.addEventListener('click', () => setShape('icon'));
  document.getElementById('iconTabLogo')?.addEventListener('click', () => setShape('logo'));

  modal.addEventListener('shown.bs.modal', async () => {
    const status = document.getElementById('iconStatus');
    if (_catalog) { if (status) status.hidden = true; return; }
    try {
      await fetchCatalog();
      renderGrid();
      if (status) status.hidden = true;
    } catch (err) {
      if (status) {
        status.hidden = false;
        status.textContent = 'Could not load the icon library.';
      }
    }
  });

  modal.addEventListener('hidden.bs.modal', () => { window._iconLayerTarget = null; });

  window.__tvOpenIconPicker = openIconPicker;
  // main.js's color-picker dispatch hands icon targets back here.
  window.__tvRecolorIcon = (id, color) => { void recolorLayer(id, color); };
}
