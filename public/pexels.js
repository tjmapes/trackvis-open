// Pexels stock media picker.
const app = () => window.__tvApp;

/** Remember which library a layer's media came from, so Replace can reopen
 *  THAT library rather than making you find it again. */
export function markSource(layerId, source) {
  // photoLayers first (the common case), imageLayers as a fallback — Shapes
  // (and Elements/Icons, which also place into imageLayers in some paths)
  // live there instead, and previously landed no stamp at all, silently.
  const pl = app()?.photoLayers?.[layerId] || app()?.imageLayers?.[layerId];
  if (pl) pl._mediaSource = source;
}

/** Sentinel target meaning "create the photo layer once a pick happens". */
export const NEW_PHOTO_LAYER = '__new_photo_layer__';

let _pexelsPage = 1;
let _pexelsQuery = '';
let _pexelsMode = 'video'; // 'video' | 'photo'
const _cache = {};

async function pexelsSearch(query, page, mode) {
  const key = `${mode}__${query}__${page}`;
  if (_cache[key]) return _cache[key];
  const endpoint = mode === 'photo' ? `/pexels/photos?q=${encodeURIComponent(query)}&page=${page}` : `/pexels/search?q=${encodeURIComponent(query)}&page=${page}`;
  const token = await app().getAccessToken().catch(() => null);
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const resp = await fetch(endpoint, { headers });
  if (!resp.ok) throw new Error(`Pexels error ${resp.status}`);
  const data = await resp.json();
  _cache[key] = data;
  return data;
}

function renderPexelsGrid(items, mode, { append = false } = {}) {
  const grid = document.getElementById('pexelsGrid');
  if (!grid) return;
  if (!append) grid.innerHTML = '';
  if (!items || items.length === 0) {
    // Only a first page with nothing in it is "no results". An empty append
    // is just the end of the list, and must leave the grid alone.
    if (!append) grid.innerHTML = '<div class="text-muted small text-center py-4">No results found.</div>';
    return;
  }
  items.forEach(v => {
    const item = document.createElement('div');
    item.className = 'pexels-item';
    const label = mode === 'photo' ? v.photographer || '' : `${v.photographer || ''} · ${v.duration}s`;
    item.title = label;
    const thumb = document.createElement('img');
    thumb.src = v.thumbnail;
    thumb.alt = '';
    thumb.loading = 'lazy';
    item.appendChild(thumb);
    if (mode === 'video') {
      const dur = document.createElement('span');
      dur.className = 'pexels-duration';
      dur.textContent = `${v.duration}s`;
      item.appendChild(dur);
      let previewVid = null;
      item.addEventListener('mouseenter', () => {
        if (previewVid) return;
        previewVid = document.createElement('video');
        previewVid.src = v.sd_url;
        previewVid.muted = true;
        previewVid.loop = true;
        previewVid.playsInline = true;
        previewVid.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:inherit;';
        item.style.position = 'relative';
        item.appendChild(previewVid);
        previewVid.play().catch(() => {});
      });
      item.addEventListener('mouseleave', () => {
        if (previewVid) { previewVid.pause(); previewVid.remove(); previewVid = null; }
      });
    }
    item.addEventListener('click', () => {
      const modal = bootstrap.Modal.getInstance(document.getElementById('pexelsModal'));
      modal?.hide();
      const rawTarget = window._pexelsLayerTarget;
      // Cleared because the MODAL is one-shot: it closes after a pick, and a
      // stale target must not leak into the next open. The Assets panel stays
      // open, so it re-arms this before every pick (see assets-panel.js).
      window._pexelsLayerTarget = null;
      // Do NOT create the layer here. Creating it up front and then swallowing
      // a failed media load left an empty "Photo N" layer behind (reported).
      // The layer is made only once the media is actually in hand — same rule
      // elements-picker.js and streaming-icons.js already follow.
      const wantsNewLayer = rawTarget === NEW_PHOTO_LAYER;
      const existingTarget = wantsNewLayer ? null : rawTarget;
      const isPhotoLayer = !existingTarget || existingTarget === 'photo' || existingTarget.startsWith('photo_');
      const a = app();
      // NO `|| 'photo'` fallback. A null target used to silently retarget the
      // PRIMARY layer, so a second replace in the open panel left the layer you
      // were editing untouched and clobbered a different one. Doing nothing is
      // the correct failure when there is neither a target nor "make a layer".
      if (mode === 'video') {
        if (isPhotoLayer) {
          if (!existingTarget && !wantsNewLayer) return;
          const id = existingTarget || a?.addPhotoLayer?.();
          if (!id) return;
          a?.applyLoadedVideo?.(v.hd_url, `Pexels · ${v.id}`, { layerId: id, revoke: false });
          markSource(id, 'photos');
        } else {
          a?.applyVideoToImageLayer?.(existingTarget, v.hd_url, `Pexels · ${v.id}`);
        }
        return;
      }

      // Photo: load the image FIRST, create the layer only if it resolves.
      const displayName = `Pexels · ${v.id}`;
      const url = v.large_url;
      if (!a?.loadImageFromUrl) return;
      a.loadImageFromUrl(url).then(img => {
        if (isPhotoLayer) {
          if (!existingTarget && !wantsNewLayer) return;
          const id = existingTarget || a.addPhotoLayer?.();
          if (!id) return;
          a.applyLoadedImage?.(img, displayName, { layerId: id, sessionSourceUrl: url });
          markSource(id, 'photos');
          // Select on canvas too — see the same call in streaming-icons.js.
          window.__fabricOverlaySelectProxy?.(id);
        } else if (a.imageLayers && a.imageLayerIds?.includes(existingTarget)) {
          const il = a.imageLayers[existingTarget];
          if (il) { il.imgEl = img; il.imgUrl = url; il.imgDisplayName = displayName; il.isVideo = false; a.saveSettings?.(); a.kickRender?.(); }
        }
      }).catch(err => console.warn('[pexels] image load failed, no layer created:', err));
    });
    grid.appendChild(item);
  });
}

// ── Endless scroll ──────────────────────────────────────────────────────
//
// Pagination made sense in a wide modal showing 12 results in 3 rows. In a
// 340px panel, two columns means 12 results is six rows and a "Next →" you
// have to hunt for — so the panel now just keeps loading as you reach the
// bottom, which is what every asset library people already use does.
//
// One observer on a sentinel after the grid, rather than a scroll listener:
// it fires only when the sentinel is actually visible, so there is nothing to
// throttle and nothing running while you are not near the end.
let _loading = false;
let _hasMore = false;
let _observer = null;

function sentinel() {
  let el = document.getElementById('pexelsSentinel');
  if (!el) {
    el = document.createElement('div');
    el.id = 'pexelsSentinel';
    el.style.height = '1px';
    document.getElementById('pexelsGrid')?.after(el);
  }
  return el;
}

function watchSentinel() {
  const el = sentinel();
  if (!el) return;
  _observer?.disconnect();
  // rootMargin: start fetching a screen early so the next rows are usually
  // there before the scroll reaches them.
  _observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) void loadMore();
  }, { root: el.closest('.assets-body') || null, rootMargin: '400px' });
  _observer.observe(el);
}

async function loadMore() {
  if (_loading || !_hasMore || !_pexelsQuery) return;
  await runSearch(_pexelsQuery, _pexelsPage + 1, { append: true });
}

async function runSearch(query, page, { append = false } = {}) {
  if (_loading) return;
  _loading = true;
  const statusEl = document.getElementById('pexelsStatus');
  const paginEl = document.getElementById('pexelsPagination');
  const grid = document.getElementById('pexelsGrid');
  if (paginEl) paginEl.hidden = true;   // retired; kept in the DOM for compat
  if (statusEl) {
    statusEl.hidden = false;
    statusEl.textContent = append ? 'Loading more…' : 'Searching…';
  }
  // Only a NEW search clears the grid. Appending must not throw away what the
  // user is already looking at.
  if (grid && !append) grid.innerHTML = '';
  try {
    const data = await pexelsSearch(query, page, _pexelsMode);
    const items = _pexelsMode === 'photo' ? (data.photos || []) : (data.videos || []);
    renderPexelsGrid(items, _pexelsMode, { append });
    _pexelsPage = page;
    _hasMore = items.length > 0 && (data.total_results || 0) > page * 12;
    if (statusEl) statusEl.hidden = true;
    watchSentinel();
  } catch (err) {
    if (statusEl) statusEl.hidden = true;
    // An append failure must not wipe the results already on screen.
    if (grid && !append) {
      grid.innerHTML = `<div class="text-danger small text-center py-3">Search unavailable — check your connection and try again.</div>`;
    }
    _hasMore = false;
  } finally {
    _loading = false;
  }
}

function setMode(mode) {
  _pexelsMode = mode;
  _hasMore = false;
  _pexelsPage = 1;
  _observer?.disconnect();
  document.getElementById('pexelsTabVideo')?.classList.toggle('active', mode === 'video');
  document.getElementById('pexelsTabPhoto')?.classList.toggle('active', mode === 'photo');
  document.getElementById('pexelsGrid').innerHTML = '';
  document.getElementById('pexelsPagination').hidden = true;
}

/** Open the picker, focused and searched. Pass a layer id to replace that
 *  layer's media instead of creating a new one. Both the "+ Photo/Video" add
 *  flow and a layer's own swap button go through this — previously only the
 *  add flow triggered a search, so opening from a layer's swap button (the
 *  common "I already have a Pexels pick, want a different one" case) landed
 *  on a blank grid with nothing loaded. */
export function openPexelsPicker(layerTarget = null) {
  window._pexelsLayerTarget = layerTarget;
  bootstrap.Modal.getOrCreateInstance(document.getElementById('pexelsModal')).show();
  const inp = document.getElementById('pexelsSearchInput');
  if (!inp) return;
  inp.focus();
  if (!_pexelsQuery) {
    const trackName = app()?.trackName;
    if (trackName) { inp.value = trackName; _pexelsQuery = trackName; }
  }
  if (_pexelsQuery) { _pexelsPage = 1; runSearch(_pexelsQuery, _pexelsPage); }
}

/**
 * Render this picker inside the Assets panel instead of its modal.
 *
 * The body is MOVED, not copied: every control in it is already bound by
 * initPexelsPicker, and a second copy would mean two grids answering to the
 * same ids. Lives here rather than in the panel because this module owns this
 * DOM and knows what "load" means for it.
 */
export function mountPexelsInline(host) {
  const body = document.querySelector('#pexelsModal .modal-body');
  if (!host || !body) return;
  if (body.parentElement !== host) host.appendChild(body);
  const inp = document.getElementById('pexelsSearchInput');
  if (!_pexelsQuery) {
    const trackName = app()?.trackName;
    if (trackName && inp) { inp.value = trackName; _pexelsQuery = trackName; }
  }
  if (_pexelsQuery) { _pexelsPage = 1; runSearch(_pexelsQuery, _pexelsPage); }
}

/** Where the next pick should land. null = create a layer for it. */
export function setPexelsTarget(layerTarget) {
  window._pexelsLayerTarget = layerTarget;
}

export function initPexelsPicker() {
  document.getElementById('pexelsTabVideo')?.addEventListener('click', () => {
    if (_pexelsMode === 'video') return;
    setMode('video');
    if (_pexelsQuery) { _pexelsPage = 1; runSearch(_pexelsQuery, 1); }
  });

  document.getElementById('pexelsTabPhoto')?.addEventListener('click', () => {
    if (_pexelsMode === 'photo') return;
    setMode('photo');
    if (_pexelsQuery) { _pexelsPage = 1; runSearch(_pexelsQuery, 1); }
  });

  document.getElementById('pexelsModal')?.addEventListener('hidden.bs.modal', () => {
    window._pexelsLayerTarget = null;
  });

  document.getElementById('pexelsOpenBtn')?.addEventListener('click', () => openPexelsPicker());

  document.getElementById('pexelsSearchBtn')?.addEventListener('click', () => {
    const q = document.getElementById('pexelsSearchInput')?.value?.trim();
    if (!q) return;
    _pexelsQuery = q;
    _pexelsPage = 1;
    runSearch(q, 1);
  });

  document.getElementById('pexelsSearchInput')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('pexelsSearchBtn')?.click();
  });

  // Search as you type. The button stays for Enter and for the modal, but in
  // the Assets panel it is hidden — a narrow field next to a heavy button was
  // most of what made that row feel cramped, and every library people compare
  // this to searches on input.
  let searchTimer = null;
  document.getElementById('pexelsSearchInput')?.addEventListener('input', e => {
    const q = e.target.value.trim();
    clearTimeout(searchTimer);
    if (!q) return;
    // 450ms: long enough that typing "sunset" is one request, not six.
    searchTimer = setTimeout(() => {
      if (q === _pexelsQuery) return;   // Enter already ran it
      _pexelsQuery = q;
      _pexelsPage = 1;
      runSearch(q, 1);
    }, 450);
  });

  document.getElementById('pexelsPrevBtn')?.addEventListener('click', () => {
    if (_pexelsPage <= 1) return;
    _pexelsPage--;
    runSearch(_pexelsQuery, _pexelsPage);
  });

  document.getElementById('pexelsNextBtn')?.addEventListener('click', () => {
    _pexelsPage++;
    runSearch(_pexelsQuery, _pexelsPage);
  });
}
