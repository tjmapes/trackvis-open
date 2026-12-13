// Templates panel — the rail's fourth verb.
//
// Modelled on assets-panel.js, which is the closest precedent: a drawer pane
// with tabs that loads its content on open.
//
// This module BROWSES. It does not apply. Choosing a template calls the
// `onApply` callback handed to init(), because applying is the part that can
// destroy a scene and it belongs with the snapshot/undo code, not with a grid
// of posters. Keeping that boundary means this file can change freely without
// anyone re-reasoning about scene safety.

import { icon, refreshIcons } from './icons.js';
import { withDeadline } from './with-deadline.js';
import { filterTemplates, hiddenByRatioCount, ratioLabel, ratioFilterBypassed } from './template-filter.js';
import { restorePointLabel, restorePreviousScene } from './template-apply.js';
import { shouldPrefetch, createPrefetchQueue } from './prefetch-policy.js';
import { templatePhotoLayerIds, templateAssetUrl } from './template-layers.js';
import { warmTemplate, clearWarmedTemplates } from './template-loader.js';
import { myTplGetAll, myTplDelete } from './storage-db.js';

// Two at a time: dragging the pointer across the grid fires mouseover on every
// tile it crosses, and the one the user lands on must not queue behind them.
const prefetchQueue = createPrefetchQueue({ limit: 2 });

// How long the pointer must rest on a tile before it counts as intent.
const HOVER_DWELL_MS = 140;
let dwellTimer = 0;

const $ = (id) => document.getElementById(id);
const app = () => window.__tvApp;

let onApply = null;
let onSave = null;
let library = [];      // public catalog
let mine = [];         // personal templates
let loadedLibrary = false;
let loadedMine = false;
let mineError = false;   // a failed fetch must not read as an empty library
let libraryError = false;
let activeTab = 'library';
let applying = false;
// Ceiling on a single apply. Only exists to stop `applying` latching forever —
// see the comment in runApply. Well above any real apply, so it converts an
// unbounded hang into an ordinary failure rather than cutting anything short.
const APPLY_DEADLINE_MS = 30_000;

function currentRatio() {
  return app()?.currentRatio ?? null;
}

function sameSizeOnly() {
  return !!$('templatesSameSize')?.checked;
}

function query() {
  return $('templatesSearch')?.value ?? '';
}

/** One poster tile. Kept as a string builder so the grid is one innerHTML
 *  write rather than a node per template. */
function tileHTML(tpl) {
  const name = String(tpl.name ?? tpl.id ?? 'Untitled');
  const poster = tpl.poster || tpl.poster_url || '';
  // Ratio is shown only when it differs from the scene's, so the badge means
  // "this will change your size" rather than being decoration on every tile.
  const r = tpl.ratio ?? null;
  // The SHAPE, not the internal key: "9:16" says what will happen to the
  // canvas, "story" is a word from the codebase.
  const badge = r && currentRatio() && r !== currentRatio()
    ? `<span class="template-tile-ratio">${escapeHTML(ratioLabel(r))}</span>` : '';
  // Personal templates only — the library isn't the user's to delete. A
  // sibling button, not nested inside the tile <button>: buttons can't
  // legally nest, and a browser handed one silently unwraps it, moving the
  // delete control out of the tile and breaking the click delegation below.
  const del = tpl.source === 'mine'
    ? `<button type="button" class="template-tile-delete" data-template-delete="${escapeHTML(tpl.id)}"
               title="Delete template" aria-label="Delete ${escapeHTML(name)}">${icon('trash-2', 13)}</button>`
    : '';
  return `
    <div class="template-tile-wrap">
      <button type="button" class="template-tile" data-template-id="${escapeHTML(tpl.id)}"
              data-template-source="${escapeHTML(tpl.source || 'disk')}" title="${escapeHTML(name)}" aria-label="${escapeHTML(name)}">
        ${poster
          ? `<img class="template-tile-img" src="${escapeHTML(poster)}" alt="" loading="lazy">`
          : `<span class="template-tile-img template-tile-img--empty">${icon('image', 20)}</span>`}
        ${badge}
      </button>
      ${del}
    </div>`;
}

function escapeHTML(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function renderGrid(hostId, list, emptyCopy) {
  const host = $(hostId);
  if (!host) return;
  if (!list.length) {
    host.innerHTML = `<p class="templates-empty">${escapeHTML(emptyCopy)}</p>`;
    return;
  }
  host.innerHTML = list.map(tileHTML).join('');
  refreshIcons(host);
}

/**
 * Run an apply with the tile showing what is happening.
 *
 * Applies measured at 4-5 seconds, during which the artboard is visibly
 * half-built — assets load one at a time, so the scene passes through a state
 * with pieces missing. That reads as "the template is broken" rather than
 * "the template is loading", which is the whole reason this exists.
 *
 * The bar is REAL progress where the apply can report it (public templates
 * count their assets), and a sweep where it cannot (personal templates fetch
 * theirs in parallel). It never invents a percentage.
 */
async function runApply(tile, id, tpl) {
  applying = true;
  const grid = tile.closest('.templates-grid');
  grid?.classList.add('is-applying');
  tile.classList.add('is-applying');
  const bar = document.createElement('span');
  bar.className = 'template-tile-bar is-indeterminate';
  const fill = document.createElement('span');
  bar.appendChild(fill);
  tile.appendChild(bar);

  const onProgress = (done, total) => {
    if (!total) return;
    bar.classList.remove('is-indeterminate');
    fill.style.width = `${Math.round((done / total) * 100)}%`;
  };

  try {
    // Deadlined, because `applying` latching is unrecoverable. A rejected apply
    // is harmless — the finally below still runs. A HUNG one is not: the finally
    // never runs, `applying` stays true, and every later template click returns
    // early at the guard in the click handler. No event, no error, no feedback;
    // the panel looks alive and is permanently dead until a reload.
    //
    // 30s is far beyond a real apply (measured 59-204ms after the 2026-08-12
    // work, plus asset fetches), so this cannot fire on a merely slow network —
    // it only converts "never" into "failed", which the UI can recover from.
    await withDeadline(onApply?.(id, tpl, onProgress), APPLY_DEADLINE_MS);
  } catch (err) {
    // Rethrown after cleanup so it still reaches Sentry via the global handler
    // in error-reporting.js. Swallowing here would recreate the silent failure
    // this whole change exists to remove.
    console.error('[templates] apply failed', err);
    throw err;
  } finally {
    applying = false;
    grid?.classList.remove('is-applying');
    tile.classList.remove('is-applying');
    bar.remove();
  }
}

/**
 * Show or hide the restore bar.
 *
 * Reads storage each time rather than caching: the restore point is written by
 * the apply path and consumed by the restore, and a stale cache here would
 * offer to restore a scene the user is already looking at.
 */
export function syncRestoreBar() {
  const host = $('templatesRestore');
  const label = $('templatesRestoreLabel');
  if (!host || !label) return;
  const text = restorePointLabel();
  label.textContent = text || '';
  host.hidden = !text;
}

/** Re-filter and repaint whichever tab is showing. Cheap: no refetch. */
export function refreshTemplates() {
  const opts = { query: query(), currentRatio: currentRatio(), sameSizeOnly: sameSizeOnly() };
  const src = activeTab === 'mine' ? mine : library;
  const shown = filterTemplates(src, opts);

  renderGrid(
    activeTab === 'mine' ? 'templatesMineGrid' : 'templatesLibraryGrid',
    shown,
    // "Could not load" vs "none yet" are different problems with different
    // fixes, and collapsing them tells a signed-in user with saved templates
    // that they have none.
    activeTab === 'mine'
      ? (mineError ? 'Could not load your templates.'
        : mine.length ? 'No templates match.' : 'No templates yet.')
      : (libraryError ? 'Could not load templates.'
        : library.length ? 'No templates match.' : 'No templates found.'),
  );

  // Say what the filter is doing, in both directions.
  //
  // Two different states, and conflating them is what made this confusing:
  // some templates hidden ("3 in other sizes"), versus the filter standing
  // down entirely because nothing matched the scene's ratio. The second used
  // to render as an empty panel, and now renders as all sizes — either way the
  // user is owed an explanation, because the checkbox still reads as ticked.
  const badge = $('templatesHiddenCount');
  if (badge) {
    const opts = { query: query(), currentRatio: currentRatio(), sameSizeOnly: sameSizeOnly() };
    if (ratioFilterBypassed(src, opts)) {
      const label = ratioLabel(currentRatio());
      badge.textContent = label ? `none in ${label} — showing all sizes` : 'showing all sizes';
      badge.hidden = false;
    } else {
      const hidden = sameSizeOnly()
        ? hiddenByRatioCount(src, { query: query(), currentRatio: currentRatio() })
        : 0;
      badge.textContent = hidden ? `${hidden} in other sizes` : '';
      badge.hidden = !hidden;
    }
  }
}

async function loadLibrary() {
  if (loadedLibrary) return;
  libraryError = false;
  try {
    const res = await fetch('/templates/index.json', { credentials: 'include' });
    const data = await res.json();
    library = Array.isArray(data) ? data : (data.templates ?? []);
    loadedLibrary = true;
  } catch {
    libraryError = true;
    library = [];
  }
}

async function loadMine() {
  if (loadedMine) return;
  mineError = false;
  try {
    // Personal templates live in this browser's IndexedDB (see my-templates.js).
    const data = (await myTplGetAll()).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
    mine = (Array.isArray(data) ? data : data?.templates ?? []).map((t) => ({
      ...t,
      source: 'mine',
      poster: t.poster || t.poster_url || t.thumbnail || '',
      ratio: t.ratio ?? t.settings?.currentRatio ?? null,
    }));
    loadedMine = true;
  } catch {
    mineError = true;
    mine = [];
  }
}

/** Called by the rail when the pane opens. */
export async function openTemplates() {
  await (activeTab === 'mine' ? loadMine() : loadLibrary());
  refreshTemplates();
  syncRestoreBar();
}

function setTab(tab) {
  activeTab = tab;
  for (const b of document.querySelectorAll('[data-templates-tab]')) {
    b.classList.toggle('active', b.dataset.templatesTab === tab);
  }
  for (const h of document.querySelectorAll('[data-templates-host]')) {
    h.hidden = h.dataset.templatesHost !== tab;
  }
  void openTemplates();
}

/**
 * Ask before something irreversible, in the app's own modal.
 *
 * Not window.confirm(): unstyled, unskippable, and — the reason this had to
 * change rather than just look nicer — it blocks the renderer at the browser
 * level while open, which froze the tab solid under browser-automation
 * testing. A real visitor could click through it fine; it was still the
 * wrong control for the app's one destructive template action.
 */
function confirmAction({ title, body, confirmLabel = 'Delete' }) {
  return new Promise((resolve) => {
    const modalEl = document.getElementById('tvConfirmModal');
    if (!modalEl || !window.bootstrap) { resolve(window.confirm(body)); return; }
    document.getElementById('tvConfirmModalTitle').textContent = title;
    document.getElementById('tvConfirmModalBody').textContent = body;
    const btn = document.getElementById('tvConfirmModalConfirm');
    btn.textContent = confirmLabel;
    const modal = window.bootstrap.Modal.getOrCreateInstance(modalEl);
    const onOk = () => { cleanup(); modal.hide(); resolve(true); };
    const onHide = () => { cleanup(); resolve(false); };
    function cleanup() {
      btn.removeEventListener('click', onOk);
      modalEl.removeEventListener('hidden.bs.modal', onHide);
    }
    btn.addEventListener('click', onOk);
    modalEl.addEventListener('hidden.bs.modal', onHide);
    modal.show();
  });
}

/** Toast instead of alert() — same surface template-apply.js reports on. */
function toast(message, danger = false) {
  const host = document.getElementById('tvToast');
  const body = document.getElementById('tvToastBody');
  if (!host || !body || !window.bootstrap) return void console.error(message);
  body.textContent = message;
  host.classList.toggle('text-bg-danger', danger);
  host.classList.toggle('text-bg-dark', !danger);
  window.bootstrap.Toast.getOrCreateInstance(host, { delay: danger ? 6000 : 2500 }).show();
}

/** Delete a personal template from this browser's IndexedDB. */
async function handleDelete(btn) {
  const id = btn.dataset.templateDelete;
  const tpl = mine.find((t) => String(t.id) === id);
  const name = tpl?.name || id;
  const ok = await confirmAction({
    title: 'Delete template',
    body: `Delete "${name}"? This can't be undone.`,
  });
  if (!ok) return;
  btn.disabled = true;
  try {
    await myTplDelete(id);
    mine = mine.filter((t) => String(t.id) !== id);
    refreshTemplates();
    toast(`"${name}" deleted`);
  } catch (err) {
    console.error('[templates] delete failed', err);
    toast(`Could not delete "${name}": ${err.message || err}`, true);
  } finally {
    btn.disabled = false;
  }
}

/**
 * @param {object} deps
 * @param {(id: string, meta: object) => void} deps.onApply - owns the scene
 *   snapshot, the apply, and the undo. Deliberately not implemented here.
 * @param {() => void} [deps.onSave] - opens the existing save-template modal.
 */
export function initTemplatesPanel(deps = {}) {
  onApply = deps.onApply ?? onApply;
  onSave = deps.onSave ?? onSave;

  // Idempotent: afterDrawerMove() re-runs the panel inits on every drawer
  // relocation, so binding unguarded would stack a listener per move and fire
  // one apply per past layout switch. Flagged on the element rather than in a
  // module variable, so a genuinely rebuilt panel re-binds.
  const root = document.querySelector('[data-section="templates"]');
  if (!root || root.dataset.tvBound === '1') return;
  root.dataset.tvBound = '1';

  for (const b of document.querySelectorAll('[data-templates-tab]')) {
    b.addEventListener('click', () => setTab(b.dataset.templatesTab));
  }

  $('templatesSearch')?.addEventListener('input', refreshTemplates);
  $('templatesSameSize')?.addEventListener('change', refreshTemplates);
  $('templatesSaveBtn')?.addEventListener('click', () => onSave?.());
  $('templatesRestoreBtn')?.addEventListener('click', async (e) => {
    // Restoring reloads the scene's images, so it is no longer instant. Disable
    // the button while it runs: a second click mid-restore finds the slot
    // already consumed and silently does nothing, which reads as a dead button.
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await restorePreviousScene();
    } finally {
      btn.disabled = false;
      syncRestoreBar();
    }
  });
  syncRestoreBar();

  // Hovering a tile is a good predictor of clicking it, so warm that template
  // ahead of the click: its JSON (a serial dependency — no asset URL is even
  // known until it lands) and then its images.
  //
  // Hover-scoped rather than eager on open. The twelve tiles visible when the
  // panel opens carry 2.7MB between them; spending that to save one click, on a
  // connection already decoding audio and rendering a canvas, is a bad trade.
  // A hover costs ~234KB and only for templates the user reached for.
  //
  // `mouseover` rather than `mouseenter`: the grid is re-rendered on every
  // filter change and mouseenter does not delegate.
  for (const hostId of ['templatesLibraryGrid', 'templatesMineGrid']) {
    $(hostId)?.addEventListener('mouseout', () => clearTimeout(dwellTimer));
    $(hostId)?.addEventListener('mouseover', (e) => {
      const tile = e.target.closest('[data-template-id]');
      // Library only: "my templates" carry local blobs, not fetchable assets.
      if (!tile || applying || tile.dataset.templateSource === 'mine') return;
      if (!shouldPrefetch(navigator.connection)) return;
      const id = tile.dataset.templateId;
      // Wait for the pointer to SETTLE. The concurrency cap bounds how many
      // requests run at once but not how many are queued, so dragging across
      // the grid still enqueued all 27 templates — 2.7MB to serve a pointer
      // that was only passing through. A short dwell separates "interested"
      // from "crossed over", and costs nothing on a real hover.
      clearTimeout(dwellTimer);
      dwellTimer = setTimeout(() => prefetchQueue.prefetch(id, async () => {
        const tpl = await warmTemplate(id);
        for (const layerId of templatePhotoLayerIds(tpl.settings)) {
          const asset = tpl.settings?.photoLayersData?.[layerId]?._templateAsset;
          if (!asset) continue;
          // crossOrigin must match loadImageFromUrl's, or the real load treats
          // the cached response as unusable and fetches it again.
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = templateAssetUrl(asset);
        }
      }), HOVER_DWELL_MS);
    });
  }

  // Delegated: the grid is rewritten on every filter change, so per-tile
  // listeners would be re-bound constantly and leak the old ones.
  for (const hostId of ['templatesLibraryGrid', 'templatesMineGrid']) {
    $(hostId)?.addEventListener('click', async (e) => {
      const delBtn = e.target.closest('[data-template-delete]');
      if (delBtn) {
        await handleDelete(delBtn);
        return;
      }
      const tile = e.target.closest('[data-template-id]');
      if (!tile || applying) return;          // one apply at a time
      const id = tile.dataset.templateId;
      const src = tile.dataset.templateSource;
      const tpl = (src === 'mine' ? mine : library).find((t) => String(t.id) === id) ?? { id };
      await runApply(tile, id, tpl);
    });
  }
}

/** Drop cached lists so the next open refetches — after a save or a publish. */
export function invalidateTemplates() {
  loadedLibrary = false;
  loadedMine = false;
  clearWarmedTemplates();   // a warmed copy of a just-republished template is stale
}
