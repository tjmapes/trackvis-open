// The contextual toolbar: what you can do to whatever is selected.
//
// It is a REMOTE CONTROL, not a second tab system. The panels already carry
// their own `.tab-btn[data-settings-tab]` buttons, and main.js already owns
// the click handler that switches panes and persists the choice per panel to
// localStorage. Rebuilding that here would mean two writers for
// `tv-settings-tabs` and two ideas of which tab is current — the exact drift
// this codebase has been bitten by before. So the toolbar finds the real
// button and clicks it.
//
// The consequence worth knowing: this reads the DOM of the active panel
// rather than the ACTIONS schema. The schema is the better source, but its
// ids (`frame`, `adjust`, `effects`) do not all match the panels' actual
// `data-settings-tab` values, and reconciling those is a data change that
// belongs with the mobile work, not with moving a column.

import {
  initContentPanels, refreshMedia, refreshElements, refreshIconsPane, refreshShapes,
  setContentTarget, contentTarget, contentMode, sourceTabFor,
} from './assets-panel.js';

/** Dispatch to whichever of the four content panes owns `pane`. */
function refreshPane(pane) {
  if (pane === 'shapes') return refreshShapes();
  if (pane === 'elements') return refreshElements();
  if (pane === 'icons') return refreshIconsPane();
  return refreshMedia();
}
// Lucide, not Bootstrap Icons. The panel's own duplicate/delete buttons are
// lucide (copy-plus / trash-2), so bi-copy / bi-trash here put two different
// icon sets side by side for the same action. Reported.
import { icon, refreshIcons } from './icons.js';
import { syncMaskGrid } from './mask-panel.js';
import { initTemplatesPanel, openTemplates, syncRestoreBar } from './templates-panel.js';
import { initTextLibrary, openTextLibrary } from './text-library-panel.js';
import { initWaveformLibrary, openWaveformLibrary } from './waveform-library-panel.js';
import { applyTemplate } from './template-apply.js';

const DRAWER_ID = 'editorDrawer';

const app = () => window.__tvApp;
const $ = id => document.getElementById(id);

/** Every top-level settings panel, mirroring desktop-editor's ALL_PANEL_IDS. */
const PANEL_IDS = ['songPanel', 'scenePanel', 'textSection', 'imageSection',
  'photoSection', 'waveSection', 'exportPanel'];

/**
 * The panel the nav says is active.
 *
 * Two passes, because `data-settings-panel` is not universal: layer cards
 * carry it, but waveSection, scenePanel and imageSection do not and have no
 * sub-tabs either. Relying on the attribute alone made the toolbar hide
 * itself for those layers — and since the toolbar is now the only way into
 * the drawer for a selection, that left the wave's settings unreachable.
 */
function targetPanel() {
  const tagged = [...document.querySelectorAll('[data-settings-panel]')].filter(p => {
    if (p.classList.contains('is-pane-hidden')) return false;
    const card = p.closest('.layer-card');
    if (card && card.classList.contains('is-layer-pane-hidden')) return false;
    return !p.closest('.is-pane-hidden');
  });
  if (tagged[0]) return tagged[0];
  return PANEL_IDS
    .map(id => $(id))
    .find(el => el && !el.classList.contains('is-pane-hidden')) || null;
}

/**
 * What to call the current selection.
 *
 * The nav row already holds the name the user gave the layer — including
 * renames — so it is read from there rather than from `data-settings-panel`,
 * which is an internal id and rendered as "PHOTO_1786215835909".
 */
function selectionLabel() {
  const row = document.querySelector('.editor-nav-layer.is-active');
  const name = row?.querySelector('.text-truncate')?.textContent?.trim();
  if (name) return name;
  const tab = document.querySelector('.editor-nav-pane [data-tab].is-active');
  return tab?.textContent?.trim() || '';
}

/**
 * Which layer a panel belongs to.
 *
 * The wave is special-cased because its panel carries neither
 * `data-layer` nor `data-settings-panel` — it is a single always-present
 * layer rather than one of a list, so nothing ever needed to tag it. Every
 * other panel answers through its card.
 */
function layerIdForPanel(panel) {
  if (!panel) return null;
  if (panel.id === 'waveSection') return 'wave';
  const card = panel.closest('.layer-card') || panel;
  return card?.dataset?.layer || card?.dataset?.settingsPanel || null;
}

/**
 * The one or two controls worth having ON the bar rather than one click
 * inside it.
 *
 * A bar whose only offer is "Edit" is a door, not a toolbar — it costs a
 * click to discover it opens the thing you already wanted. Colour is the
 * edit people reach for most on both a waveform and a text layer, and
 * bold/italic are the two that read as formatting rather than settings, so
 * those come out to the surface. Everything else stays behind the panel.
 *
 * Built the same way the rest of this file works: these do not own any
 * logic, they drive the real controls.
 *   - Colour carries `data-open-color-picker` itself rather than clicking
 *     the panel's swatch, because main.js's delegated handler anchors the
 *     picker popup to the element that was clicked — clicking the real
 *     swatch (hidden inside a closed drawer) would open the picker against
 *     an invisible anchor.
 *   - Bold/Italic DO click the real buttons, which self-toggle and commit;
 *     mirroring their aria-pressed keeps the two in step.
 */
function addQuickControls(bar, layerId) {
  const a = app();
  const isWave = layerId === 'wave';
  const textLayer = layerId ? a?.textLayers?.[layerId] : null;
  const shape = layerId ? a?.imageLayers?.[layerId]?.shape : null;
  if (!isWave && !textLayer && !shape) return;

  const g = document.createElement('div');
  g.className = 'btn-group ctx-quick';
  g.setAttribute('role', 'group');

  // Shape colour used to live in the floating pill (fabric-overlay.js), a
  // second swatch pattern next to this one for a control that means the same
  // thing text and wave already give it here — reported as a design-system
  // mismatch. Same button, same dataset shape, same shared #globalColorPicker
  // as the other two; only the target and the fallback source color differ.
  const sw = document.createElement('button');
  sw.type = 'button';
  sw.className = 'btn ctx-btn ctx-swatch';
  sw.dataset.openColorPicker = isWave ? 'wave' : shape ? `shapeFill:${layerId}` : `layer:${layerId}`;
  sw.title = 'Color';
  sw.setAttribute('aria-label', 'Color');
  const dot = document.createElement('span');
  dot.className = 'ctx-swatch-dot';
  dot.style.background = (isWave ? a?.waveColor : shape ? shape.fill : textLayer?.color) || '#000';
  sw.appendChild(dot);
  g.appendChild(sw);

  if (textLayer) {
    [['Bold', 'B'], ['Italic', 'I']].forEach(([suffix, label]) => {
      const real = document.getElementById(`${layerId}${suffix}`);
      if (!real) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `btn ctx-btn ctx-style ctx-style--${suffix.toLowerCase()}`;
      b.textContent = label;
      b.title = suffix;
      b.setAttribute('aria-label', suffix);
      b.setAttribute('aria-pressed', real.getAttribute('aria-pressed') || 'false');
      // Re-sync rather than toggling our own copy: the real button owns the
      // state, and reading it back is what stops the two from drifting.
      b.addEventListener('click', () => { real.click(); syncCtxToolbar(); });
      g.appendChild(b);
    });
  }

  bar.appendChild(g);
}

/** Locked, read the same way desktop-editor's isLayerLocked does. */
function layerLocked(id) {
  if (!id) return false;
  const a = app();
  if (id === 'wave') return !!a?.waveLocked;
  const layer = a?.textLayers?.[id] || a?.photoLayers?.[id] || a?.imageLayers?.[id];
  return !!layer?.locked;
}

/** Is the scene (rather than a layer) what the nav currently has selected? */
function isSceneActive() {
  const p = $('scenePanel');
  return !!p && !p.classList.contains('is-pane-hidden');
}

let _drawer = null;
function drawer() {
  if (!_drawer) {
    const el = $(DRAWER_ID);
    if (!el || !window.bootstrap) return null;
    _drawer = window.bootstrap.Collapse.getOrCreateInstance(el, { toggle: false });
  }
  return _drawer;
}

/** Rail buttons light for the pane that is actually showing, and only while
 *  the drawer is open — a lit button over a closed drawer is a lie. */
/**
 * There is deliberately NO back arrow.
 *
 * A back button implies a stack, and this panel has none: every view is
 * reachable directly, from the rail (find and add) or the toolbar (edit the
 * selection). The arrow used to return to "whatever settings tab was last
 * active", so leaving Replace could land you on FX for no reason — reported.
 *
 * Canva's `<-` is honest because Elements -> Photos is a real drill-down with
 * no other way in. Nothing here is. The toolbar and rail ARE the navigation;
 * x and Esc dismiss.
 */

/**
 * Move the selected layer's shape grid into the mask view.
 *
 * MOVED, not rebuilt: mask-panel.js binds its tiles at mount, so re-rendering
 * here would need those bindings duplicated. The same DOM-relocation trick
 * placeFormatControls already uses, and the grid keeps working because it is
 * literally the same element.
 */
function maskGridFor(layerId) {
  if (!layerId) return null;
  // Either still in its card, or already hosted here for this same layer.
  // Checking only the card meant the Shape button vanished the moment it was
  // used, because using it is what moves the grid out of the card.
  const host = $('drawerMaskHost');
  const hosted = host?.firstElementChild;
  if (hosted && host.dataset.layer === layerId) return hosted;
  return document.querySelector(`.layer-card[data-layer="${layerId}"] .mask-collapse`);
}

/**
 * Move a node into a host, remembering exactly where it came from.
 *
 * The panel borrows live DOM (the mask grid, the media card) rather than
 * rebuilding it, because these nodes bind their handlers at mount. That only
 * works if giving them back is exact. Reconstructing the destination by
 * selector does not survive contact: returnMaskGrid appended to the LAYER CARD
 * rather than to the pane the grid came from, which put the shape grid outside
 * every tab pane — so it rendered under Motion, FX and Adjust alike.
 *
 * So record the real parent and the real next sibling, and put it back between
 * them. No selector, no guessing which tab owns it.
 */
function borrowInto(node, host) {
  if (!node || !host || node.parentElement === host) return false;
  if (!node._tvHome) {
    node._tvHome = { parent: node.parentElement, next: node.nextSibling, open: node.open };
  }
  host.appendChild(node);
  return true;
}

function restoreBorrowed(node) {
  const home = node?._tvHome;
  delete node?._tvHome;
  // A layer card rebuilt while the node was on loan leaves a detached parent.
  // Dropping the node is correct there: main.js has already made a fresh one.
  if (!home?.parent?.isConnected) { node?.remove(); return; }
  const next = home.next && home.next.parentElement === home.parent ? home.next : null;
  home.parent.insertBefore(node, next);
  if (home.open !== undefined) node.open = home.open;
}

function hostMaskGrid(layerId) {
  const host = $('drawerMaskHost');
  const grid = maskGridFor(layerId);
  if (!host || !grid) return false;
  // Put any previously hosted grid back before borrowing another, or the
  // last layer's shape row is quietly destroyed by the next one.
  if (grid.parentElement !== host) { returnMaskGrid(); borrowInto(grid, host); }
  host.dataset.layer = layerId;
  grid.open = true;   // the <details> summary is hidden in this view
  // Moving DOM does not re-run mask-panel's render, so the active tile can be
  // whatever it was for the previous layer. Re-sync against THIS layer.
  syncMaskGrid(layerId);
  return true;
}

/**
 * Show the layer's own media card at the top of the Replace panel.
 *
 * Borrowed the same way as the mask grid — the card carries the thumbnail,
 * name, size, clear button and the Trim / Use-audio actions, all bound by id
 * at mount. Rebuilding it here would mean duplicating every one of those.
 */
export function hostMediaCard(layerId) {
  const host = $('assetsCurrentHost');
  if (!host) return;

  // Look in the layer card FIRST, then at what is already hosted.
  //
  // Looking only in the layer card made this non-idempotent: borrowing the
  // card moves it OUT of that card, so the second call found null, took the
  // "no media" branch and hid the card that was sitting right there. Calling
  // it twice for one layer therefore made the thumbnail disappear. maskGridFor
  // has this same fallback; the media card never got one.
  //
  // Order matters: if main.js has rebuilt the layer card (which it does when
  // media is replaced), a fresh card exists in the card and the hosted one is
  // stale, so the fresh one has to win.
  const fresh = document.querySelector(`.layer-card[data-layer="${layerId}"] .header-upload`);
  const hosted = host.dataset.layer === layerId ? host.firstElementChild : null;
  const card = fresh || hosted;

  // Only when there IS current media. The card's empty state is its own
  // "Upload image or video" prompt, which is the Upload tab a few pixels
  // lower — two upload affordances stacked. Reported. With media it shows the
  // thumbnail, name and size, which is the whole reason it is here.
  //
  // Checked photoLayers only — an image-overlay layer's own media (imgEl,
  // no underscore, different field name than photoLayers' _imgEl/_videoEl)
  // was never recognised here, so this branch always took the "no media"
  // path for every overlay layer regardless of whether it had one.
  const pl = app()?.photoLayers?.[layerId];
  const il = app()?.imageLayers?.[layerId];
  const hasMedia = !!(pl?._imgEl || pl?._videoEl || il?.imgEl);
  if (!card || !hasMedia) { returnMediaCard(); host.hidden = true; return; }
  if (card.parentElement !== host) {
    returnMediaCard();
    host.replaceChildren();       // never leave a stale card behind the fresh one
    borrowInto(card, host);
  }
  host.dataset.layer = layerId;
  host.hidden = false;
}

function returnMediaCard() {
  const host = $('assetsCurrentHost');
  const card = host?.firstElementChild;
  if (!host) return;
  // Was `pane.prepend(card)` into a hardcoded [data-tab="bg"] — right for the
  // media card by luck, and the same mistake that put the mask grid outside
  // every pane. The recorded home is not a guess.
  if (card) restoreBorrowed(card);
  delete host.dataset.layer;
  host.hidden = true;
}

/**
 * Leaving the Replace panel by any route hands the borrowed card back and
 * clears the target.
 *
 * There is no back button (see the note above PARENT_VIEW's replacement), so
 * something has to do this — otherwise the next pick would silently replace a
 * layer you thought you had finished with.
 */
function exitReplaceMode() {
  if (contentMode() !== 'replace') return;
  setContentTarget(null);
  returnMediaCard();
}

/** Give the borrowed grid back to its own layer card. */
function returnMaskGrid() {
  const host = $('drawerMaskHost');
  const grid = host?.firstElementChild;
  if (!grid) { if (host) delete host.dataset.layer; return; }
  restoreBorrowed(grid);
  delete host.dataset.layer;
}

/** The drawer says what it is showing, so closing is never a guess. */
function syncDrawerTitle() {
  const t = $('drawerTitle');
  if (!t) return;
  const pane = drawerPane();
  const CONTENT_PANE_LABEL = { media: 'Media', shapes: 'Shapes', elements: 'Elements', icons: 'Icons' };
  if (CONTENT_PANE_LABEL[pane]) {
    // The mode is stated, not implied — see assets-panel.js.
    t.textContent = contentMode() === 'replace' ? 'Replace media' : CONTENT_PANE_LABEL[pane];
    return;
  }
  if (pane === 'templates') { t.textContent = 'Templates'; return; }
  if (pane === 'text') { t.textContent = 'Text'; return; }
  if (pane === 'waveform') { t.textContent = 'Waveform'; return; }
  if (pane === 'mask') { t.textContent = 'Mask'; return; }
  if (pane === 'layers') { t.textContent = 'Layers'; return; }
  if (isSceneActive()) { t.textContent = 'Scene'; return; }
  t.textContent = selectionLabel() || 'Settings';
}

function syncRail() {
  const open = isDrawerOpen();
  const pane = drawerPane();
  $('railLayers')?.setAttribute('aria-expanded', String(open && pane === 'layers'));
  $('railMedia')?.setAttribute('aria-expanded',
    String(open && pane === 'media' && contentMode() === 'add'));
  $('railShapes')?.setAttribute('aria-expanded',
    String(open && pane === 'shapes' && contentMode() === 'add'));
  $('railElements')?.setAttribute('aria-expanded',
    String(open && pane === 'elements' && contentMode() === 'add'));
  $('railIcons')?.setAttribute('aria-expanded',
    String(open && pane === 'icons' && contentMode() === 'add'));
  $('railTemplates')?.setAttribute('aria-expanded',
    String(open && pane === 'templates'));
  $('railText')?.setAttribute('aria-expanded', String(open && pane === 'text'));
  $('railWaveform')?.setAttribute('aria-expanded', String(open && pane === 'waveform'));
  // Scene is lit by what the drawer is SHOWING, not by a pane of its own —
  // it shares the settings pane with every layer.
  $('railScene')?.setAttribute('aria-expanded',
    String(open && pane === 'settings' && isSceneActive()));
}

/**
 * Show a pane in the drawer, opening it if needed.
 *
 * syncRail() is called here rather than relying on `shown.bs.collapse`: that
 * event does not fire when the drawer is ALREADY open, so switching panes
 * left the previous rail button lit over a panel it no longer showed.
 */
export function showDrawerPane(which) {
  const el = $(DRAWER_ID);
  if (!el) return;
  el.dataset.pane = which;
  drawer()?.show();
  syncRail();
  syncDrawerTitle();
}

export function drawerPane() {
  return $(DRAWER_ID)?.dataset.pane || null;
}

export function isDrawerOpen() {
  return !!$(DRAWER_ID)?.classList.contains('show');
}

/** Reclaims the drawer's width for the canvas column. Used by the animation
 *  timing lane toggle: the lane and the drawer both want horizontal room,
 *  and a scene never needs both open in the same glance the way the drawer
 *  and canvas normally do — so opening the lane closes whichever drawer pane
 *  was open instead of squeezing all three into the same row. */
export function closeDrawer() {
  drawer()?.hide();
  syncRail();
}

// Reported gaps, deduped by reason for the life of the page.
//
// syncCtxToolbar runs on every selection change and can run many times for
// one stuck state, so an un-deduped capture would bury the signal it exists
// to raise. One event per distinct reason is enough to tell us the state is
// reachable; the count of users hitting it is what matters, not the count of
// syncs while they sat there.
const _reportedGaps = new Set();

/**
 * Say so when the canvas has a selection but the toolbar has nothing to show.
 *
 * This whole class of bug is silent — nothing throws, so Sentry never hears
 * about it, and the user simply sees a selection box and no controls. The
 * only way it becomes visible to us is if the code that notices reports it.
 */
function reportToolbarGap(reason) {
  if (!window.__fabricOverlayHasSelection?.()) return;
  if (_reportedGaps.has(reason)) return;
  _reportedGaps.add(reason);
  // Layer TYPE, never the layer's name — a name here is the user's unreleased
  // song title, and analytics is not where that belongs.
  const a = app();
  const id = layerIdForPanel(targetPanel());
  const layerType = !id ? 'unknown'
    : id === 'wave' ? 'wave'
    : a?.textLayers?.[id] ? 'text'
    : a?.isPhotoLayer?.(id) ? 'photo'
    : 'other';
  window.tvCapture?.('toolbar_gap', { reason, layerType });
}

/**
 * Rebuild the toolbar for whatever the nav currently has selected.
 *
 * Called on every selection change. Cheap: it reads a handful of buttons out
 * of one panel and writes the same number back.
 */
/**
 * Multi-select's own bar: align/distribute, nothing else. Selection state
 * lives in Fabric, not in a panel — none of the per-layer verbs below apply
 * to a group of mixed layer types, so this bypasses the panel-lookup path
 * entirely rather than trying to make targetPanel() mean something for 2+
 * layers at once.
 */
function renderAlignmentBar(bar, count) {
  bar.innerHTML = '';
  const group = (icons) => {
    const g = document.createElement('div');
    g.className = 'btn-group';
    g.setAttribute('role', 'group');
    for (const [op, iconName, title] of icons) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn ctx-btn';
      b.innerHTML = icon(iconName);
      b.title = title;
      b.addEventListener('click', () => {
        window.__fabricOverlayAlign?.(op);
        syncCtxToolbar();
      });
      g.appendChild(b);
    }
    return g;
  };
  bar.appendChild(group([
    ['align-left', 'align-horizontal-justify-start', 'Align left'],
    ['align-h-center', 'align-horizontal-justify-center', 'Align centre'],
    ['align-right', 'align-horizontal-justify-end', 'Align right'],
  ]));
  bar.appendChild(group([
    ['align-top', 'align-vertical-justify-start', 'Align top'],
    ['align-v-center', 'align-vertical-justify-center', 'Align middle'],
    ['align-bottom', 'align-vertical-justify-end', 'Align bottom'],
  ]));
  if (count >= 3) {
    bar.appendChild(group([
      ['distribute-h', 'align-horizontal-distribute-center', 'Distribute horizontally'],
      ['distribute-v', 'align-vertical-distribute-center', 'Distribute vertically'],
    ]));
  }
  bar.hidden = false;
  refreshIcons(bar);
  window.__fabricOverlayPositionToolbars?.();
}

export function syncCtxToolbar() {
  syncDrawerTitle();
  const bar = $('ctxToolbar');
  if (!bar) return;
  const selectionCount = window.__fabricOverlayGetSelectionCount?.() || 0;
  if (selectionCount > 1) { renderAlignmentBar(bar, selectionCount); return; }
  const panel = targetPanel();
  // :not([hidden]) — a hidden tab button (Lottie hides Adjust/Motion,
  // Shapes hides Adjust) still has a real hidden pane behind it; mirroring
  // it into the floating toolbar let you click into a pane the layer card
  // itself had deliberately hidden. Confirmed live for Shapes' Adjust tab.
  const tabs = panel ? [...panel.querySelectorAll('.tab-btn[data-settings-tab]:not([hidden]), .settings-tab[data-settings-tab]:not([hidden])')] : [];

  if (!panel) {
    // Nothing selected. Hiding the row is deliberate: an empty toolbar reads
    // as broken, and a stale one is worse — it offers actions for a layer you
    // are not on.
    bar.hidden = true;
    bar.innerHTML = '';
    // ...unless something IS selected on canvas, in which case this is the
    // bug, not the resting state: a selection box with no toolbar, which is
    // precisely the "I clicked it and got nothing" report that started this
    // work. It fails silently — no throw for Sentry to catch — so it has to
    // say so itself.
    reportToolbarGap('panel-missing');
    return;
  }

  const current = tabs.find(t => t.classList.contains('active'));

  // A photo layer with no media has nothing to adjust, mask or apply an effect
  // to — those panels render controls that move nothing. Deleting the PRIMARY
  // layer RESETS it rather than removing it (see removePhotoLayer), so this
  // state is reachable and reads as "the panel went blank". Reported.
  // Replace is the only verb that means anything here.
  const selCard = panel.closest('.layer-card') || panel;
  const selId = selCard?.dataset?.layer || selCard?.dataset?.settingsPanel;
  const selPl = selId ? app()?.photoLayers?.[selId] : null;
  const isEmptyPhoto = !!selPl && !selPl._imgEl && !selPl._videoEl;

  // LOCKED: unlock and reorder, nothing else — Canva's rule. applyLayerLockUI
  // already disables every control inside the layer's card, but these verbs
  // are not card controls: Replace, Duplicate and Remove would all still have
  // fired on a locked layer. Reordering stays in the Layers list, whose drag
  // handle is deliberately not gated.
  if (layerLocked(selId)) {
    bar.innerHTML = '';
    const g = document.createElement('div');
    g.className = 'btn-group';
    g.setAttribute('role', 'group');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ctx-btn';
    b.innerHTML = icon('lock-keyhole') + '<span>Unlock</span>';
    b.title = 'Unlock this layer to edit it';
    b.addEventListener('click', () => {
      app()?.setLayerLocked?.(selId, false);
      syncCtxToolbar();
    });
    g.appendChild(b);
    bar.appendChild(g);
    bar.hidden = false;
    refreshIcons(bar);
    // Contents just changed, so the width — and the centre — did too.
    window.__fabricOverlayPositionToolbars?.();
    return;
  }

  // No layer-name label. It was added when the toolbar was the only thing
  // saying what was selected; the Layers panel and the drawer header both do
  // that now, so it was a third copy taking the width the verbs need.
  bar.innerHTML = '';

  // Before the verbs, and before the flat-panel early return below, so the
  // wave and text get their colour/style controls on BOTH paths — the flat
  // path is exactly the one that used to offer nothing but "Edit".
  if (!isEmptyPhoto) addQuickControls(bar, layerIdForPanel(panel));

  const group = document.createElement('div');
  group.className = 'btn-group';
  group.setAttribute('role', 'group');

  // Wave and Image panels are flat — no sub-tabs to mirror. Without a
  // button of their own the toolbar hid itself and their settings became
  // unreachable, since the toolbar is now the only way into the drawer for a
  // selected layer. One button, same job.
  if (!tabs.length) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ctx-btn';
    b.textContent = 'Edit';
    const on = isDrawerOpen() && drawerPane() === 'settings';
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', () => {
      if (on) { drawer()?.hide(); syncCtxToolbar(); return; }
      exitReplaceMode();
      showDrawerPane('settings');
      syncCtxToolbar();
    });
    group.appendChild(b);
    bar.appendChild(group);
    bar.hidden = false;
    refreshIcons(bar);
    // Same reposition the main path ends with. This early return skipped it,
    // and adding the quick controls above is exactly what makes that matter:
    // the bar is wider than it was, so its centre moved.
    window.__fabricOverlayPositionToolbars?.();
    return;
  }

  // Direct ACTIONS, not panels. Fit and Fill are one click each and were
  // buried inside the Media tab; a mask is a panel and gets one. This is the
  // Polotno/Canva split: verbs in the toolbar, galleries in the panel.
  const card = panel.closest('.layer-card') || panel;
  const layerId = card?.dataset?.layer || card?.dataset?.settingsPanel;
  // Selection changed while the mask view is open: re-host so the panel shows
  // THIS layer's shapes rather than the previous one's.
  if (layerId && drawerPane() === 'mask' && $('drawerMaskHost')?.dataset.layer !== layerId) {
    hostMaskGrid(layerId);
  }
  // The same follow, for Replace. Mask had it and Replace did not, so selecting
  // another layer left the panel aimed at the previous one: it showed that
  // layer's media card (or none, if it had no media) and the next pick would
  // have replaced a layer you were no longer looking at.
  //
  // Keyed off the target rather than the host's data-layer, because a layer
  // with no media never sets that attribute — the condition would then be true
  // on every sync and refetch the library each time.
  if (layerId && ['media', 'shapes', 'elements', 'icons'].includes(drawerPane()) && contentMode() === 'replace' && contentTarget() !== layerId) {
    setContentTarget(layerId);
    hostMediaCard(layerId);
    // Follow to the layer's OWN origin pane, not just re-host into whichever
    // was already open — a layer placed via Elements needs Replace to land
    // back on Elements, not stay on whatever pane the previous selection had
    // open.
    const pane = sourceTabFor(layerId);
    if (drawerPane() !== pane) showDrawerPane(pane);
    refreshPane(pane);
  } else if (contentMode() === 'replace' && contentTarget() !== layerId && !['media', 'shapes', 'elements', 'icons'].includes(drawerPane())) {
    // contentMode()/_target is a module-level singleton, cleared only by
    // exitReplaceMode() — which fires from toolbar actions (closing the
    // drawer, clicking a tab) but NOT when the user picks a different layer
    // straight from the Layers list or canvas. That path can leave the
    // drawer already showing plain settings for the new layer while _target
    // still points at whichever layer was mid-Replace before — so this
    // button's `on` (Part below, contentMode()==='replace') stays true and
    // the Replace verb reads as active over content that isn't its own.
    // Reported: Replace highlighted while Adjust content was visible.
    exitReplaceMode();
  }
  // Photo layers always had Replace; image-overlay layers (uploads, Pexels
  // stills placed as overlays, shapes) never did — the routing this needs
  // (setContentTarget -> setShapeTarget/setElementTarget/etc.,
  // sourceTabFor picking the layer's own origin pane) already covers them,
  // this button was just never widened past isPhotoLayer. Reported live:
  // "for images the first option is replace, but not shapes."
  if (layerId && (app()?.isPhotoLayer?.(layerId) || app()?.isImageLayer?.(layerId))) {
    const rp = document.createElement('button');
    rp.type = 'button';
    rp.className = 'btn ctx-btn';
    rp.textContent = 'Replace';
    const on = isDrawerOpen() && ['media', 'shapes', 'elements', 'icons'].includes(drawerPane()) && contentMode() === 'replace';
    rp.classList.toggle('active', on);
    rp.setAttribute('aria-pressed', String(on));
    rp.addEventListener('click', () => {
      if (on) { drawer()?.hide(); syncCtxToolbar(); return; }
      setContentTarget(layerId);
      hostMediaCard(layerId);
      // Open on the pane this layer's media came from.
      const pane = sourceTabFor(layerId);
      showDrawerPane(pane);
      refreshPane(pane);
      syncCtxToolbar();
    });
    group.appendChild(rp);
  }

  if (!isEmptyPhoto && layerId && maskGridFor(layerId)) {
    const m = document.createElement('button');
    m.type = 'button';
    m.className = 'btn ctx-btn';
    m.textContent = 'Mask';
    const on = isDrawerOpen() && drawerPane() === 'mask';
    m.classList.toggle('active', on);
    m.setAttribute('aria-pressed', String(on));
    m.addEventListener('click', () => {
      if (on) { drawer()?.hide(); syncCtxToolbar(); return; }
      exitReplaceMode();
      if (hostMaskGrid(layerId)) showDrawerPane('mask');
      syncCtxToolbar();
    });
    group.appendChild(m);
  }

  (isEmptyPhoto ? [] : tabs).forEach(tab => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ctx-btn';
    b.dataset.ctxTab = tab.dataset.settingsTab;
    b.textContent = tab.textContent.trim();
    const on = tab === current && isDrawerOpen() && drawerPane() === 'settings';
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', () => {
      // Clicking the open tab again closes the drawer — the fastest way back
      // to a full-width canvas, and the reason the toolbar is worth having.
      if (on) { drawer()?.hide(); syncCtxToolbar(); return; }
      exitReplaceMode();
      tab.click();              // main.js owns the switch and its persistence
      showDrawerPane('settings');
      syncCtxToolbar();
    });
    group.appendChild(b);
  });
  bar.appendChild(group);

  // Duplicate and Delete deliberately do NOT appear here.
  //
  // They used to, because they were otherwise only reachable through the
  // settings pane's header — which meant an empty layer, whose only verb is
  // Replace, could not be deleted at all. That gap is closed differently now:
  // the floating pill carries them, it is attached to the object, and it is
  // present for any selection regardless of which panel is open.
  //
  // Keeping both meant the same two icons twice, a foot apart, on a bar that
  // is now centred on the artboard rather than sitting next to the object.
  // The split that survives is Canva's: this bar holds PROPERTIES of the
  // layer, the pill holds ACTIONS on the object.

  // Fit and Fill are ACTIONS, not panels — one click each, like Polotno's FIT
  // TO PAGE. Their own group to the right of the verbs, because they do not
  // open anything and grouping them with the panel-openers implied they did.
  // They click the layer's real buttons rather than duplicating handlers.
  const frame = document.createElement('div');
  frame.className = 'btn-group ctx-frame-group';
  frame.setAttribute('role', 'group');
  (isEmptyPhoto ? [] : [['Fit', 'FitFrameBtn', 'minimize'],
   ['Fill', 'FillFrameBtn', 'expand']]).forEach(([label, suffix, ico]) => {
    const real = $(`${layerId}${suffix}`);
    if (!real) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn ctx-btn';
    b.innerHTML = icon(ico, 14) + `<span>${label}</span>`;
    b.title = real.title || `${label} the frame`;
    b.addEventListener('click', () => real.click());
    frame.appendChild(b);
  });
  if (frame.children.length) bar.appendChild(frame);

  bar.hidden = false;
  // A panel was found but it yielded no verbs at all — the bar would render
  // as an empty pill, which reads as a rendering glitch rather than as "there
  // is nothing to do here". Silent like the case above, so likewise reported.
  if (!bar.childElementCount) reportToolbarGap('no-verbs');
  // lucide swaps <i data-lucide> for <svg> — the bar is rebuilt on every sync,
  // so the fresh nodes have to be converted each time or the icons never
  // appear. This is the cost of the icon library needing a JS pass.
  refreshIcons(bar);
  // The bar floats against the selection now, and it was just rebuilt with a
  // different set of verbs — so its width, and therefore its centre, is
  // stale. fabric-overlay owns the geometry; this only asks. It also owns
  // the final say on visibility: `hidden = false` above is nav state, and if
  // nothing is actually selected on canvas this call puts it back.
  window.__fabricOverlayPositionToolbars?.();
}

/**
 * The canvas column just changed width, so a stage sized to "Fit" is stale.
 * main.js recomputes zoom on window resize and exposes no other hook, so that
 * is what gets poked — cheaper than a second entry point for one computation.
 */
function afterDrawerMove() {
  initContentPanels();
  // Apply goes through template-apply.js, which snapshots the scene first and
  // offers a visible undo. The panel itself still knows nothing about scenes.
  initTemplatesPanel({
    // Refresh the restore bar here rather than through a callback the module
    // registers on itself: the apply is the moment the restore point appears,
    // and this is the call site that knows the apply finished.
    onApply: async (id, meta, onProgress) => { await applyTemplate(id, meta, onProgress); syncRestoreBar(); },
    onSave: () => document.getElementById('saveMyTemplateBtn')?.click(),
  });
  initTextLibrary();
  initWaveformLibrary();
  syncRail();
  syncDrawerTitle();
  syncCtxToolbar();
  window.dispatchEvent(new Event('resize'));
}

/**
 * Open the Templates panel from a URL, e.g. /?panel=templates&tab=mine.
 *
 * This is what templates.html's links became. Those were page navigations to a
 * separate page; the panel replaced the page, so the links needed somewhere to
 * land — and a deep link is also how the account menu and the empty state
 * reach a panel they cannot click.
 *
 * The parameter is consumed, so a reload does not reopen it and a shared URL
 * does not carry someone else's panel state.
 */
function openPanelFromUrl() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('panel') !== 'templates') return;
  const tab = params.get('tab') === 'mine' ? 'mine' : 'library';
  params.delete('panel');
  params.delete('tab');
  const qs = params.toString();
  history.replaceState(null, '', window.location.pathname + (qs ? `?${qs}` : ''));
  showDrawerPane('templates');
  document.querySelector(`[data-templates-tab="${tab}"]`)?.click();
  void openTemplates();
  syncCtxToolbar();
}

export function initCtxToolbar() {
  const el = $(DRAWER_ID);
  if (!el) return;
  if (!el.dataset.pane) el.dataset.pane = 'layers';
  // Bootstrap owns the open/closed state; the toolbar only reflects it, so
  // the active pill can never disagree with what is on screen.
  el.addEventListener('shown.bs.collapse', afterDrawerMove);
  el.addEventListener('hidden.bs.collapse', () => {
    // Closing the drawer IS leaving Replace, and it was the one route that
    // did not hand the borrowed media card back — so the card stayed in the
    // hidden panel and that layer's settings lost its thumbnail, name, size,
    // Trim and Use-audio controls until a reload. Bootstrap's own event
    // catches every close at once: the x, Esc, and the rail toggle.
    exitReplaceMode();
    // The mask grid is borrowed the same way and leaked the same way, so it
    // goes home here too. Anything this panel BORROWS has to be returned when
    // the panel closes — that is the rule, not a list of two special cases.
    returnMaskGrid();
    afterDrawerMove();
  });

  // Three outcomes per button, not two: open, close, or switch the pane that
  // is already open. Bootstrap's data-api only knows toggle, so these drive
  // the Collapse instance directly rather than carrying data-bs-toggle.
  const railButton = (id, pane) => $(id)?.addEventListener('click', () => {
    if (isDrawerOpen() && drawerPane() !== pane) {
      el.dataset.pane = pane;    // switch, stay open
      syncRail();
      syncCtxToolbar();
      return;
    }
    el.dataset.pane = pane;
    isDrawerOpen() ? drawer()?.hide() : drawer()?.show();
  });
  // Assets always opens in ADD mode: reached from the rail, not from a layer.
  // Media/Elements/Icons always open in ADD mode: reached from the rail,
  // not from a layer. Three bespoke handlers rather than railButton(), same
  // reason the single "Assets" handler was bespoke before the split: each
  // needs the reset-to-add-mode side effects (clear target, return the
  // borrowed media card) that railButton() doesn't do.
  [['railMedia', 'media', refreshMedia], ['railShapes', 'shapes', refreshShapes], ['railElements', 'elements', refreshElements], ['railIcons', 'icons', refreshIconsPane]]
    .forEach(([id, pane, refresh]) => {
      $(id)?.addEventListener('click', () => {
        if (isDrawerOpen() && drawerPane() === pane && contentMode() === 'add') {
          drawer()?.hide();
          return;
        }
        setContentTarget(null);
        returnMediaCard();
        showDrawerPane(pane);
        refresh();
        syncCtxToolbar();
      });
    });

  // Bespoke rather than railButton(), like Media/Elements/Icons: the pane
  // loads content when it opens, and a second click on a lit rail button
  // closes the drawer.
  $('railTemplates')?.addEventListener('click', () => {
    if (isDrawerOpen() && drawerPane() === 'templates') {
      drawer()?.hide();
      return;
    }
    showDrawerPane('templates');
    void openTemplates();
    syncCtxToolbar();
  });

  // Same shape as Templates: the pane builds its content on first open, and a
  // second click on the lit button closes the drawer.
  $('railText')?.addEventListener('click', () => {
    if (isDrawerOpen() && drawerPane() === 'text') {
      drawer()?.hide();
      return;
    }
    showDrawerPane('text');
    openTextLibrary();
    syncCtxToolbar();
  });

  // Same shape as Text: a library that builds on first open.
  $('railWaveform')?.addEventListener('click', () => {
    if (isDrawerOpen() && drawerPane() === 'waveform') {
      drawer()?.hide();
      return;
    }
    showDrawerPane('waveform');
    openWaveformLibrary();
    syncCtxToolbar();
  });

  railButton('railLayers', 'layers');

  // Scene goes STRAIGHT to scene settings. It used to open a list containing
  // a "Scene" row, which you then clicked, which then needed a third click on
  // the toolbar — three steps to reach one panel. Polotno's Background rail
  // item shows its content on the first click; so does this now.
  $('railScene')?.addEventListener('click', () => {
    if (isDrawerOpen() && drawerPane() === 'settings' && isSceneActive()) {
      drawer()?.hide();
      return;
    }
    window.__tvDesktopNav?.selectTab?.('scene');
    showDrawerPane('settings');
    syncCtxToolbar();
  });

  $('drawerClose')?.addEventListener('click', () => drawer()?.hide());
  // Esc backs all the way out: deselects whatever is active on the canvas AND
  // closes the drawer, same as every other dismissable surface in the app.
  //
  // Deselecting used to be missing entirely — non-text layers (photo, wave)
  // select on canvas WITHOUT opening the drawer, so the old
  // `!isDrawerOpen()` early return meant Escape did nothing at all for them,
  // and even for text (which does open the drawer) it closed the panel while
  // leaving the selection box and floating toolbar on the canvas. Reported.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    window.__fabricOverlayDeselect?.();
    if (isDrawerOpen()) drawer()?.hide();
  });

  syncRail();
  syncDrawerTitle();
  syncCtxToolbar();
  // The shell's columns changed after main.js measured the stage, so the
  // first "Fit" was computed against a canvas width that no longer exists.
  requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));

  // Last: the panel it opens must already be wired.
  openPanelFromUrl();
}
