export {};

import { initCtxToolbar, syncCtxToolbar, showDrawerPane, hostMediaCard } from './ctx-toolbar.js';
import { getMaskCatalog } from './mask-panel.js';
import { colorForLayer } from './automation-lane-math.js';

const app = document.querySelector('.app');

const isDesktop = () => window.innerWidth > 640;
const tv = () => window.__tvApp;

const getLayerIds = () => tv()?.layerIds || ['text1', 'text2', 'text3'];
const isKnownLayer = id => tv()?.isTextLayer?.(id) || tv()?.isImageLayer?.(id) || tv()?.isPhotoLayer?.(id) || id === 'wave';
const LAYER_FALLBACK = ['Line 1', 'Line 2', 'Line 3'];

const ALL_PANEL_IDS = ['songPanel', 'scenePanel', 'layoutSection', 'textSection', 'imageSection', 'photoSection', 'waveSection', 'exportPanel'];

const LAYER_PANEL_STATIC = { wave: 'waveSection' };
const getLayerPanel = id => {
  if (LAYER_PANEL_STATIC[id]) return LAYER_PANEL_STATIC[id];
  if (tv()?.isPhotoLayer?.(id)) return 'photoSection';
  if (tv()?.isTextLayer?.(id)) return 'textSection';
  if (tv()?.isImageLayer?.(id)) return 'imageSection';
  return null;
};

let activeTab = 'song';
let activeLayerTab = 'photo';

// Capture the previous session's nav at module load, BEFORE init's default
// selectTab('song') overwrites it via saveEditorNav(). restoreEditorNav() (run
// from revealStage once panels are built) restores from this snapshot.
const _savedNav = (() => {
  try { return JSON.parse(localStorage.getItem('tv-editor-nav') || 'null'); } catch (_) { return null; }
})();

const navEl = document.getElementById('editorNav');
const textSection = document.getElementById('textSection');
const formatControls = document.getElementById('formatControls');
const navFormatHost = document.getElementById('editorNavFormatHost');
const previewFormatHost = document.getElementById('previewFormatHost');
const navStatusHost = document.getElementById('editorNavStatus');
const quotaBadge = document.getElementById('quotaBadge');
// The docked toolbar row it used to point at is gone; this is the compat
// host that inherited its mobile-only job of parking the quota badge.
const previewToolbar = document.getElementById('previewCompatHost');

function placeFormatControls() {
  if (!formatControls) return;
  // Desktop: inside the Scene panel, so "Scene" is one destination rather than
  // a list you then have to pick Scene out of. That indirection is what made
  // reaching scene settings take three clicks.
  const host = isDesktop()
    ? (document.getElementById('scenePanelFormatHost') || navFormatHost)
    : previewFormatHost;
  if (!host) return;
  if (formatControls.parentElement !== host) host.appendChild(formatControls);
}

function placeStatusElements() {
  if (!navStatusHost) return;
  if (isDesktop()) {
    if (quotaBadge && quotaBadge.parentElement !== navStatusHost) navStatusHost.appendChild(quotaBadge);
  } else {
    if (quotaBadge && previewToolbar && quotaBadge.parentElement !== previewToolbar) {
      const actions = previewToolbar.querySelector('.toolbar-actions');
      if (actions) previewToolbar.insertBefore(quotaBadge, actions);
      else previewToolbar.appendChild(quotaBadge);
    }
  }
}

/** Layers a user can rename. Text layers show their own text already (not
 * confusing); Wave is a singleton (nothing to disambiguate). */
function isRenamableLayer(id) {
  return !!(tv()?.isPhotoLayer?.(id) || tv()?.isImageLayer?.(id));
}

function layerCustomLabel(id) {
  const pl = tv()?.photoLayers?.[id] || tv()?.imageLayers?.[id];
  return pl?.customLabel || '';
}

function setLayerCustomLabel(id, value) {
  const pl = tv()?.photoLayers?.[id] || tv()?.imageLayers?.[id];
  if (!pl) return;
  pl.customLabel = value ? value.trim().slice(0, 40) || null : null;
  tv()?.saveSettings?.();
  syncLayerLabels();
}

function layerLabel(id) {
  const custom = isRenamableLayer(id) && layerCustomLabel(id);
  if (custom) return custom;
  if (tv()?.isPhotoLayer?.(id)) {
    const pl = tv()?.photoLayers?.[id];
    const name = pl?.bgVideoDisplayName || pl?._imgName;
    if (name) return name.length > 22 ? name.slice(0, 22) + '…' : name;
    if (id === 'photo') return 'Photo / Video';
    return 'Photo ' + (tv()?.photoLayerIds?.indexOf(id) + 1 || '');
  }
  if (id === 'wave') return 'Wave';
  if (tv()?.isImageLayer?.(id)) {
    const shape = tv()?.imageLayers?.[id]?.shape;
    if (shape?.kind) return shape.kind.charAt(0).toUpperCase() + shape.kind.slice(1);
    // Mask-library source (shape.path, kind left null — see shape-geometry.js's
    // defaultMaskShape): label with the mask's real name, same "read what's
    // actually selected" rule the kind branch above follows, not a generic
    // fallback. Catalog may not be loaded yet on a very first placement race;
    // 'Shape' is a legible placeholder for that one frame, not a dead end —
    // the next rebuildLayerNavItems (e.g. any other edit) picks up the name.
    if (shape?.path) {
      const name = getMaskCatalog().find(e => e.slug === shape.path)?.name;
      return name || 'Shape';
    }
    const lbl = document.getElementById(`${id}UploadLabel`);
    const text = lbl?.textContent?.trim();
    const isPlaceholder = !text || text === 'Upload image' || text === 'Upload image or video';
    return isPlaceholder ? 'Image' : (text.length > 22 ? text.slice(0, 22) + '…' : text);
  }
  const input = document.getElementById(`${id}Input`);
  const text = input?.value?.trim();
  const line = text ? text.split('\n')[0].trim() : '';
  if (line) return line.length > 22 ? `${line.slice(0, 22)}…` : line;
  const idx = getLayerIds().indexOf(id);
  return LAYER_FALLBACK[idx] || 'Text';
}

// Mirrors the rail's own icon for each kind, not a generic stand-in — same
// reasoning shapes-picker.js gives for drawing real geometry instead of a
// fixed lookup icon: a nav row that shows the wrong silhouette for what you
// placed is exactly the "why does everything look like a hexagon" report.
const SHAPE_KIND_ICON = { rect: 'bi-square', ellipse: 'bi-circle', polygon: 'bi-pentagon', star: 'bi-star', line: 'bi-dash-lg' };

function layerIcon(id) {
  if (tv()?.isPhotoLayer?.(id)) {
    const isVideo = !!tv()?.photoLayers?.[id]?._videoEl;
    return `<i class="bi ${isVideo ? 'bi-camera-video' : 'bi-camera'}" aria-hidden="true"></i>`;
  }
  if (id === 'wave') return '<i class="bi bi-soundwave" aria-hidden="true"></i>';
  const shape = tv()?.imageLayers?.[id]?.shape;
  if (shape) return `<i class="bi ${SHAPE_KIND_ICON[shape.kind] || 'bi-hexagon'}" aria-hidden="true"></i>`;
  if (tv()?.isImageLayer?.(id)) {
    const isVideo = tv()?.imageLayers?.[id]?.imgEl instanceof HTMLVideoElement;
    return `<i class="bi ${isVideo ? 'bi-camera-video' : 'bi-image'}" aria-hidden="true"></i>`;
  }
  return '<span style="font-size:.7rem;font-weight:700;letter-spacing:-.02em" aria-hidden="true">Aa</span>';
}

function isLayerEmpty(id) {
  const app = tv();
  if (app?.isPhotoLayer?.(id)) {
    const pl = app?.photoLayers?.[id];
    return !(app?.bgImage || pl?._imgEl || pl?._videoEl);
  }
  if (app?.isImageLayer?.(id)) {
    if (app?.imageLayers?.[id]?.shape) return false; // a shape always has content
    const lbl = document.getElementById(`${id}UploadLabel`);
    const text = lbl?.textContent?.trim();
    return !text || text === 'Upload image' || text === 'Upload image or video';
  }
  if (app?.isTextLayer?.(id)) {
    const input = document.getElementById(`${id}Input`);
    return !input?.value?.trim();
  }
  return false;
}

function layerVisibilityOptions(id) {
  if (tv()?.isTextLayer?.(id) || tv()?.isImageLayer?.(id)) return { layerId: id };
  if (tv()?.isPhotoLayer?.(id)) return { layerId: id };
  if (id === 'wave') return { checkId: 'waveVisibleCheck' };
  return null;
}

function expandStackedPanels() {
  document.querySelectorAll('[data-editor-panel].is-editor-group-hidden').forEach(el => {
    el.classList.remove('is-editor-group-hidden');
  });
}

const EYE_OPEN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_CLOSED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-.722-3.25"/><path d="M2 8a10.645 10.645 0 0 0 20 0"/><path d="m20 15-1.726-2.05"/><path d="m4 15 1.726-2.05"/><path d="m9 18 .722-3.25"/></svg>`;

function renderEyeBtn(btn, visible) {
  btn.innerHTML = visible ? EYE_OPEN_SVG : EYE_CLOSED_SVG;
  btn.classList.toggle('off', !visible);
}

function makeEyeBtn(opts) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tv-eye';
  btn.title = 'Toggle visibility';
  btn.setAttribute('aria-label', 'Toggle visibility');
  if (opts.checkId) btn.dataset.visibilityCheck = opts.checkId;
  if (opts.layerId) btn.dataset.layerVisibleCheck = opts.layerId;
  const visible = opts.checkId
    ? (document.getElementById(opts.checkId)?.checked ?? true)
    : isLayerVisible(opts.layerId);
  renderEyeBtn(btn, visible);
  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (opts.layerId) {
      // Toggle from the stored state, not from the checkbox — the checkbox
      // could be out of step with the data, and toggling a stale value sends
      // the layer the wrong way.
      window.__tvApp?.setLayerVisible?.(opts.layerId, !isLayerVisible(opts.layerId));
    } else {
      const cb = document.getElementById(opts.checkId);
      if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    syncNavEyeStates();
  });
  return btn;
}

// A layer's visibility lives in its layer object. The hidden `#${id}Visible`
// checkbox is a legacy intermediary that the panel markup hardcodes as
// `checked`, so reading the eye state from it meant every layer showed as
// visible after a page load no matter what was stored. Reported as "both pexels
// layers are ON when loading, when I hide the top one, none show" — the canvas
// was right and the icons were lying: one layer was already hidden in the data,
// so hiding the other left genuinely nothing to draw.
//
// The checkbox is still WRITTEN (setLayerVisible keeps it in step) because
// other code reads it, but it is no longer the source of truth for the icon.
function isLayerVisible(id) {
  const app = tv();
  if (!app) return true;
  const layer = app.textLayers?.[id] || app.photoLayers?.[id] || app.imageLayers?.[id];
  if (layer) return layer.visible !== false;
  // Non-layer toggles (wave, and anything else driven by a plain checkbox)
  // genuinely have no layer object — those keep the checkbox path.
  return document.getElementById(`${id}Visible`)?.checked ?? true;
}

function syncNavEyeStates() {
  document.querySelectorAll('.tv-eye[data-visibility-check], .tv-eye[data-layer-visible-check]').forEach(btn => {
    const checkId = btn.dataset.visibilityCheck;
    const layerId = btn.dataset.layerVisibleCheck;
    const visible = checkId
      ? (document.getElementById(checkId)?.checked ?? true)
      : isLayerVisible(layerId);
    // Keep the legacy checkbox in step with the data it shadows. It is no
    // longer the source of truth for anything here, but only text layers ever
    // had it synced on load, so a photo layer's box sat permanently at its
    // hardcoded `checked` — a trap for the next thing that reads it.
    if (layerId) {
      const cb = document.getElementById(`${layerId}Visible`);
      if (cb && cb.checked !== visible) cb.checked = visible;
    }
    renderEyeBtn(btn, visible);
  });
}

// lucide `lock-keyhole` — the keyhole reads as "locked" at 15px far faster
// than a plain padlock body, which is nearly indistinguishable from the
// open state at this size.
const LOCK_CLOSED_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="16" r="1"/><rect width="18" height="12" x="3" y="10" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/></svg>`;
const LOCK_OPEN_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>`;

function renderLockBtn(btn, locked) {
  btn.innerHTML = locked ? LOCK_CLOSED_SVG : LOCK_OPEN_SVG;
  btn.classList.toggle('on', locked);
}

function isLayerLocked(id) {
  if (id === 'wave') return !!tv()?.waveLocked;
  const app = tv();
  const layer = app?.textLayers?.[id] || app?.photoLayers?.[id] || app?.imageLayers?.[id];
  return !!layer?.locked;
}

function makeLockBtn(id) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tv-lock';
  btn.title = 'Lock layer';
  btn.setAttribute('aria-label', 'Lock layer');
  btn.dataset.lockLayer = id;
  renderLockBtn(btn, isLayerLocked(id));
  btn.addEventListener('click', e => {
    e.stopPropagation();
    // Repaint is not done here: setLayerLocked refreshes every lock UI (this
    // icon, the on-canvas toolbar, the panel controls) from the stored state.
    // Painting locally as well meant this button showed the new state even if
    // setLayerLocked had rejected the change — an unknown id, say — and left
    // the icon lying about the data.
    window.__tvApp?.setLayerLocked?.(id, !isLayerLocked(id));
  });
  return btn;
}

// The per-row "⋯" overflow menu. A Bootstrap dropdown (same component the
// audio-source and account menus use) rather than a third always-visible icon
// next to eye+lock — that would crowd the row and force the panel wider, and a
// hover-reveal would fight the eye/lock it sits beside. For now the menu holds
// only Delete; it's the natural home for Duplicate / Rename / Lock-toggle
// later. Delete goes through the SAME confirm modal every other delete path
// uses (showDeleteLayerModal → the deleteLayerConfirmBtn dispatch), so it works
// for every layer type — and crucially for a layer with NO canvas media (an
// empty photo layer), which had no delete path at all before because
// delete required selecting a proxy on the artboard.
function makeKebabMenu(id) {
  const wrap = document.createElement('div');
  wrap.className = 'dropdown editor-nav-kebab';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tv-kebab';
  btn.title = 'More actions';
  btn.setAttribute('aria-label', 'More actions');
  btn.setAttribute('data-bs-toggle', 'dropdown');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<i class="bi bi-three-dots-vertical" aria-hidden="true"></i>';
  // Row click selects the layer; the kebab must not also do that.
  btn.addEventListener('click', e => e.stopPropagation());
  const menu = document.createElement('ul');
  menu.className = 'dropdown-menu dropdown-menu-end editor-nav-kebab-menu';
  const del = document.createElement('li');
  del.innerHTML = '<button type="button" class="dropdown-item text-danger"><i class="bi bi-trash3" aria-hidden="true"></i>Delete</button>';
  del.querySelector('button').addEventListener('click', e => {
    e.stopPropagation();
    window.__tvApp?.showDeleteLayerModal?.(id);
  });
  menu.appendChild(del);
  wrap.appendChild(btn);
  wrap.appendChild(menu);
  return wrap;
}

function syncNavLockStates() {
  document.querySelectorAll('.tv-lock[data-lock-layer]').forEach(btn => {
    renderLockBtn(btn, isLayerLocked(btn.dataset.lockLayer));
  });
}

function buildNav() {
  if (!navEl) return;
  // Wire Song/Scene/Export buttons (anything with data-tab in the nav)
  navEl.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => selectTab(btn.dataset.tab));
  });
  rebuildLayerNavItems();
  syncNavEyeStates();
  syncNavLockStates();
  tv()?.refreshLayerDragDrop?.();
}

// Never rebuild the list out from under a drag.
//
// Dropping a row fires Sortable's onEnd, which calls setLayerOrder, which lands
// back here — and this function starts with `innerHTML = ''`. That destroys the
// element the browser is still dragging, so the native `dragend` that arrives
// moments later reaches SortableJS with a detached node and it throws
// "Cannot read properties of null (reading 'removeEventListener')" from its own
// _onDrop (reported live, Chrome 152, on a .sortable-chosen.sortable-ghost row
// whose classes Sortable never got to clean up — the tell that we pulled the
// DOM out mid-gesture).
//
// So: queue the rebuild and run it once the gesture is completely over.
// Sortable has already moved the row itself by then, so the list looks right in
// the meantime.
let _navDragging = false;
let _navRebuildQueued = false;

document.addEventListener('dragstart', (e) => {
  if (e.target?.closest?.('#editorNavLayers')) _navDragging = true;
}, true);

const _endNavDrag = () => {
  if (!_navDragging) return;
  // After the current task, so Sortable's own dragend/drop handlers finish
  // first — rebuilding inside them would recreate the exact race this fixes.
  setTimeout(() => {
    _navDragging = false;
    if (_navRebuildQueued) { _navRebuildQueued = false; rebuildLayerNavItems(); }
  }, 0);
};
document.addEventListener('dragend', _endNavDrag, true);
document.addEventListener('drop', _endNavDrag, true);

function rebuildLayerNavItems(container) {
  if (_navDragging) { _navRebuildQueued = true; return; }
  const host = container || document.getElementById('editorNavLayers');
  if (!host) return;
  host.innerHTML = '';
  const order = tv()?.layerOrder || tv()?.getVisualLayerIds?.() || ['photo','text1','text2','text3','wave'];
  order.forEach(id => {
    if (!isKnownLayer(id)) return;
    // The primary photo layer always exists (it can be reset, not deleted —
    // see removePhotoLayer), so an untouched or reset scene carried a row for
    // it forever with nothing to show and nothing to click "Edit" on. Content
    // always arrives through the Assets panel into a fresh layer, never by
    // finding this one, so hiding it while empty loses no functionality.
    if (id === 'photo' && isLayerEmpty(id)) return;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'tv-row editor-nav-layer' + (isLayerEmpty(id) ? ' is-layer-empty' : '');
    row.dataset.layer = id;
    row.innerHTML = `
      <i class="bi bi-grip-vertical tv-grip layer-drag-handle" draggable="true" data-layer-id="${id}" title="Drag to reorder" aria-label="Drag to reorder"></i>
      <span class="tv-row-ic">${layerIcon(id)}</span>
      <span class="flex-grow-1 text-truncate">${layerLabel(id)}</span>
    `;
    // Colour-matches this row to its node in the animation timing lane (same
    // colorForLayer hash both places read), so the two can be visually paired
    // at a glance — a 4px border rather than a bigger dot/badge because it
    // needs to sit alongside the existing icon/label without crowding them.
    if (tv()?.isTextLayer?.(id)) {
      const color = colorForLayer(id, tv()?.animatableTextOrder);
      row.style.borderRight = `4px solid ${color}`;
    }
    row.addEventListener('click', e => {
      if (e.target.closest('.layer-drag-handle')) return;
      if (e.target.closest('.editor-nav-rename-input')) return;
      selectLayerTab(id);
      // Selecting a TEXT layer (or the wave, which has exactly one settings
      // panel and nothing else to "find") goes straight to its edit settings.
      // The rail-finds/utility-nav-edits split is right for layer types with
      // several tabs (Frame/Adjust/Motion/Effects), but these are selected
      // almost every time specifically TO edit them, and making that a second
      // click on "Edit" was reported as unintuitive.
      if (tv()?.isTextLayer?.(id) || id === 'wave') showDrawerPane('settings');
    });
    if (isRenamableLayer(id)) {
      const label = row.querySelector('.flex-grow-1');
      label.title = 'Double-click to rename';
      label.addEventListener('dblclick', e => {
        e.stopPropagation();
        startRenameLayer(id, label);
      });
    }

    const wrap = document.createElement('div');
    wrap.className = 'editor-nav-item-wrap';
    wrap.appendChild(row);
    const visibility = layerVisibilityOptions(id);
    if (visibility) wrap.appendChild(makeEyeBtn(visibility));
    wrap.appendChild(makeLockBtn(id));
    wrap.appendChild(makeKebabMenu(id));
    host.appendChild(wrap);
  });
  tv()?.refreshLayerDragDrop?.();
  // Layer add/remove/rename/reorder all funnel through here already — same
  // choke point the timing lane needs to know about, rather than a second
  // call sprinkled into every one of those call sites.
  window.__tvAutomationLane?.refresh?.();
}

function reorderLayers() {
  rebuildLayerNavItems();
  syncTabActiveState();
}

function startRenameLayer(id, labelEl) {
  const current = layerCustomLabel(id) || layerLabel(id);
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'editor-nav-rename-input form-control form-control-sm';
  input.value = current;
  input.maxLength = 40;
  const commit = () => {
    setLayerCustomLabel(id, input.value);
    input.removeEventListener('blur', commit);
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { input.removeEventListener('blur', commit); syncLayerLabels(); }
  });
  input.addEventListener('click', e => e.stopPropagation());
  labelEl.replaceChildren(input);
  input.focus();
  input.select();
}

function syncLayerLabels() {
  document.querySelectorAll('.editor-nav-layer').forEach(row => {
    const id = row.dataset.layer;
    if (!id) return;
    const label = row.querySelector('.flex-grow-1');
    if (label) label.textContent = layerLabel(id);
    row.classList.toggle('is-layer-empty', isLayerEmpty(id));
  });
}

function clearDesktopEditorNav() {
  ALL_PANEL_IDS.forEach(id => {
    document.getElementById(id)?.classList.remove('is-pane-hidden');
  });
  document.querySelectorAll('.layer-card').forEach(card => {
    card.classList.remove('is-layer-pane-hidden');
  });
  app?.removeAttribute('data-editor-target');
}

function applyPaneVisibility() {
  placeFormatControls();
  placeStatusElements();
  if (!isDesktop()) {
    clearDesktopEditorNav();
    return;
  }

  expandStackedPanels();

  // layoutSection is desktop-hidden (mobile sheet only)
  ALL_PANEL_IDS.forEach(id => {
    document.getElementById(id)?.classList.add('is-pane-hidden');
  });

  if (activeTab === 'song') {
    document.getElementById('songPanel')?.classList.remove('is-pane-hidden');
  } else if (activeTab === 'scene') {
    document.getElementById('scenePanel')?.classList.remove('is-pane-hidden');
  } else if (activeTab === 'elements') {
    const panelId = getLayerPanel(activeLayerTab);
    document.getElementById(panelId)?.classList.remove('is-pane-hidden');
    // Self-heal: a photo layer's settings card is supposed to be built once
    // at boot (or when the layer is added), but if that mount was ever
    // missed for this id — a real reported bug, root cause not fully
    // pinned down — this panel would otherwise render permanently blank
    // with no way to recover short of a full reload. mountPhotoLayerPanel
    // is idempotent (early-returns if the card already exists), so calling
    // it here is a no-op in the normal case.
    if (panelId === 'photoSection' && tv()?.isPhotoLayer?.(activeLayerTab)
        && !document.querySelector(`.layer-card[data-layer="${activeLayerTab}"]`)) {
      tv()?.mountPhotoLayerPanel?.(activeLayerTab);
    }
    if (panelId === 'imageSection') {
      // #imageSection's title is one static label shared by every image-
      // overlay layer (image, sticker, shape...) — it never had to change
      // per-selection before Shapes, since nothing else selectable landed
      // there. Swap it to the shape's kind, same as the nav row's own label.
      const titleEl = document.querySelector('#imageSection .settings-section-label');
      if (titleEl) {
        const shape = tv()?.imageLayers?.[activeLayerTab]?.shape;
        // Mask-library source (shape.path) leaves kind null — same split as
        // layerLabel() above, kept in sync rather than shared because this
        // reads DOM state (titleEl) layerLabel has no reason to touch.
        titleEl.textContent = shape?.kind
          ? shape.kind.charAt(0).toUpperCase() + shape.kind.slice(1)
          : shape?.path
            ? (getMaskCatalog().find(e => e.slug === shape.path)?.name || 'Shape')
            : 'Image';
      }
    }
    if (panelId === 'textSection' || panelId === 'imageSection' || panelId === 'photoSection') {
      // Grids inside hidden panes are built on idle (see card-grid-dom.js). A
      // pane about to be shown cannot wait for that, so finish the queue first.
      tv()?.flushGridBuilds?.();
      document.querySelectorAll('.layer-card').forEach(card => {
        card.classList.toggle('is-layer-pane-hidden', card.dataset.layer !== activeLayerTab);
      });
      // Show Remove button for any photo layer (including primary)
      const photoRemoveBtn = document.getElementById('photoLayerRemoveBtn');
      if (photoRemoveBtn) {
        const isPhoto = panelId === 'photoSection';
        photoRemoveBtn.hidden = !isPhoto;
        photoRemoveBtn.dataset.targetLayer = isPhoto ? activeLayerTab : '';
      }
    } else {
      document.querySelectorAll('.layer-card').forEach(card => {
        card.classList.add('is-layer-pane-hidden');
      });
      const photoRemoveBtn = document.getElementById('photoLayerRemoveBtn');
      if (photoRemoveBtn) photoRemoveBtn.hidden = true;
    }
  } else if (activeTab === 'export') {
    document.getElementById('exportPanel')?.classList.remove('is-pane-hidden');
  }

  app.dataset.editorTarget = activeLayerTab || activeTab;
  syncTabActiveState();
  // Restore the remembered sub-tab (BG/Adjust/Motion/FX) for whichever panel is now shown.
  window.__tvApplySettingsTabs?.();
  // The toolbar mirrors whatever panel just became visible. This is the one
  // place that knows, so it is the only place that has to tell it.
  syncCtxToolbar();
}

function syncTabActiveState() {
  if (!navEl) return;
  // Song/Scene nav rows — use is-active (v0 class)
  navEl.querySelectorAll('[data-tab]').forEach(btn => {
    const on = btn.dataset.tab === activeTab;
    btn.classList.toggle('is-active', on);
    btn.toggleAttribute('aria-current', on);
  });
  // Layer rows — use is-active. Document-scoped, NOT navEl-scoped: the layer
  // list is a pinned panel of its own now and no longer lives inside
  // #editorNav, so scoping here silently stopped highlighting the selection
  // (and stopped the toolbar finding the layer's name to label itself with).
  document.querySelectorAll('.editor-nav-layer').forEach(btn => {
    const on = activeTab === 'elements' && btn.dataset.layer === activeLayerTab;
    btn.classList.toggle('is-active', on);
  });
}

function saveEditorNav() {
  try { localStorage.setItem('tv-editor-nav', JSON.stringify({ tab: activeTab, layer: activeLayerTab })); } catch (_) {}
}

function selectTab(tabId) {
  const prevTab = activeTab;
  activeTab = tabId;
  if (tabId === 'elements' && !activeLayerTab) activeLayerTab = 'photo';
  applyPaneVisibility();
  saveEditorNav();
  const panel = document.querySelector('.editor-settings-pane');
  if (panel && prevTab !== tabId) panel.scrollTop = 0;
  // One nav is the only place a panel switch can happen from, so it's the one
  // place that can answer "which panels do people actually open before they
  // stop" — there is no separate "closed" event because only one panel is
  // ever showing; switching away from one is switching into the next.
  if (prevTab !== tabId) window.tvCapture?.('panel_opened', { panel: tabId });
}

function selectLayerTab(layerTabId, { syncFabric = true } = {}) {
  const prevLayer = activeLayerTab;
  activeTab = 'elements';
  activeLayerTab = layerTabId;
  applyPaneVisibility();
  saveEditorNav();
  const panel = document.querySelector('.editor-settings-pane');
  if (panel && prevLayer !== layerTabId) panel.scrollTop = 0;
  if (prevLayer !== layerTabId) window.tvCapture?.('panel_opened', { panel: 'elements', layerType: tv()?.isPhotoLayer?.(layerTabId) ? 'photo' : layerTabId });
  // Layer nav -> automation lane bridge: a layer clicked in the nav highlights
  // its node in the timing lane too, per the "panel and lane visually match"
  // requirement. One-way notify only; the lane's own onSelect calls back into
  // this same function, so this must not re-trigger it (no loop, just a paint).
  if (prevLayer !== layerTabId) window.__tvAutomationLane?.onLayerSelected?.(layerTabId);
  if (!syncFabric) return;
  // Nav → Fabric bridge: keep the Fabric overlay's active object in sync with
  // the nav selection (e.g. clicking a layer's nav row). No-ops if the Fabric
  // overlay isn't active or the proxy is already selected.
  window.__fabricOverlaySelectProxy?.(layerTabId);
}

function selectNav(next) {
  // Legacy compat shim — translate old section names to new tab/layer
  const sectionToLayer = {
    photoSection: 'photo',
    textSection: getLayerIds()[0] || null,
    waveSection: 'wave',
    songPanel: null,
    exportPanel: null,
  };
  if (next.layer && (tv()?.isTextLayer?.(next.layer) || tv()?.isPhotoLayer?.(next.layer) || tv()?.isImageLayer?.(next.layer))) {
    selectLayerTab(next.layer);
  } else if (next.section === 'songPanel') {
    selectTab('song');
  } else if (next.section === 'scenePanel') {
    selectTab('scene');
  } else if (next.section === 'exportPanel') {
    selectTab('export');
  } else {
    const layerTab = sectionToLayer[next.section] || 'photo';
    selectLayerTab(layerTab);
  }
}

// syncNavLockStates is exported so setLayerLocked can drive it from ANY entry
// point. The nav's own lock button used to repaint only itself, so locking from
// the on-canvas toolbar left this icon stale and vice versa.
/** Highlights a layer's nav row without selecting it — no drawer pane opens,
 *  no Fabric selection changes. Clicking a node in the animation timing lane
 *  uses this instead of selectLayerTab: the lane already shows the layer's
 *  name and colour on click, and reported behaviour was that clicking a node
 *  should never also open an editing panel the way clicking the row itself
 *  does. */
function highlightLayerRow(id) {
  document.querySelectorAll('.editor-nav-layer.is-lane-active').forEach((el) => el.classList.remove('is-lane-active'));
  if (id) document.querySelector(`.editor-nav-layer[data-layer="${id}"]`)?.classList.add('is-lane-active');
}

window.__tvDesktopEditor = {
  syncNavEyeStates, syncNavLockStates, rebuildLayerNavItems, selectLayerTab, restoreEditorNav,
  highlightLayerRow, layerLabel,
  get activeLayerTab() { return activeLayerTab; },
};

function initDesktopEditorNav() {
  if (!navEl) return;
  placeFormatControls();
  placeStatusElements();
  buildNav();
  getLayerIds().forEach(id => {
    const input = document.getElementById(`${id}Input`);
    input?.addEventListener('input', syncLayerLabels);
  });
  // 'song' was the landing tab, but that panel is retired — the transport
  // owns audio now. Scene is the only remaining section, and starting there
  // keeps the same "no layer selected on load" behaviour.
  selectTab('scene');
}

// Restore the last-active nav (layer or section). Called from revealStage() once
// the boot has built every layer panel, so applyPaneVisibility hides all cards
// correctly (calling it mid-boot left later-built panels visible → stacked UI).
//
// `skipLayer` is true only when THIS boot just applied a template (picked from
// the gallery, or an embed) — pass it from main.js, which is the one place
// that knows whether pendingTemplate/pendingMyTpl/EMBED_TEMPLATE_ID fired.
// A template always starts fresh with the wave selected unless this is
// skipped, which is what the original bug report was about — a plain reload
// of an ongoing session is a different case and should still pick up where
// you left off.
function restoreEditorNav({ skipLayer = false } = {}) {
  const s = _savedNav;
  if (!s) return;
  // 'song' is deliberately absent: a saved nav pointing at the retired Audio
  // panel would restore a hidden panel and show nothing.
  if (['scene', 'export'].includes(s.tab)) {
    selectTab(s.tab);
  } else if (s.tab === 'song') {
    selectTab('scene');
  } else if (s.tab === 'elements' && s.layer && !skipLayer) {
    // syncFabric: false — restore the panel, not the on-canvas selection box.
    // A border appearing on load with nothing clicked reads as broken
    // regardless of which boot path got here.
    selectLayerTab(s.layer, { syncFabric: false });
  }
}

function snapRangeValue(range) {
  const min = parseFloat(range.min);
  const max = parseFloat(range.max);
  const step = parseFloat(range.step) || 1;
  const snapped = Math.round((parseFloat(range.value) - min) / step) * step + min;
  const clamped = Math.max(min, Math.min(max, snapped));
  const decimals = (String(step).split('.')[1] || '').length;
  range.value = decimals ? clamped.toFixed(decimals) : String(Math.round(clamped));
  return clamped;
}

function snapRangeInput(range) {
  if (!isDesktop() || !range || range.type !== 'range') return;
  const before = range.value;
  snapRangeValue(range);
  if (range.value !== before) {
    range.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

let draggingRange = null;

function initDesktopSliderSnap() {
  document.addEventListener('pointerdown', e => {
    if (e.target.matches('input[type=range]')) draggingRange = e.target;
  }, true);

  document.addEventListener('pointerup', () => {
    if (draggingRange) {
      snapRangeInput(draggingRange);
      draggingRange = null;
    }
  }, true);

  document.addEventListener('pointercancel', () => { draggingRange = null; }, true);

  document.addEventListener('input', e => {
    if (e.target.matches('input[type=range]')) snapRangeInput(e.target);
  }, true);

  document.addEventListener('change', e => {
    if (e.target.matches('input[type=range]')) snapRangeInput(e.target);
  }, true);

  document.addEventListener('pointermove', e => {
    if (draggingRange) snapRangeInput(draggingRange);
  }, true);

  document.addEventListener('wheel', e => {
    if (!isDesktop()) return;
    const range = e.target.closest('input[type=range]');
    if (!range) return;
    e.preventDefault();
    const step = parseFloat(range.step) || 1;
    const min = parseFloat(range.min);
    const max = parseFloat(range.max);
    let val = parseFloat(range.value) + (e.deltaY < 0 ? step : -step);
    val = Math.max(min, Math.min(max, val));
    range.value = String(val);
    snapRangeInput(range);
  }, { passive: false, capture: true });
}

initDesktopEditorNav();
initDesktopSliderSnap();
initCtxToolbar();

window.addEventListener('resize', () => {
  placeFormatControls();
  placeStatusElements();
  if (!isDesktop()) clearDesktopEditorNav();
  else {
    expandStackedPanels();
    applyPaneVisibility();
  }
});

window.__tvDesktopNav = {
  syncCtxToolbar,
  showDrawerPane,
  hostMediaCard,
  reorderLayers,
  selectNav,
  selectTab,
  selectLayerTab,
  syncLayerLabels,
  clearDesktopEditorNav,
  expandStackedPanels,
};
