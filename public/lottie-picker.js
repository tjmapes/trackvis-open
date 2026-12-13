// LottieFiles sticker picker.
const app = () => window.__tvApp;

let _searchTimer = null;
let _currentQuery = '';
let _currentPage = 1;

function setStatus(text, hidden = false) {
  const el = document.getElementById('stickerStatus');
  if (!el) return;
  el.textContent = text;
  el.hidden = hidden;
}

function setPagination(page, hasMore) {
  const paginEl = document.getElementById('stickerPagination');
  const prevBtn = document.getElementById('stickerPrevBtn');
  const nextBtn = document.getElementById('stickerNextBtn');
  const label  = document.getElementById('stickerPageLabel');
  if (!paginEl) return;
  paginEl.hidden = false;
  if (prevBtn) prevBtn.disabled = page <= 1;
  if (nextBtn) nextBtn.disabled = !hasMore;
  if (label) label.textContent = `Page ${page}`;
}

function renderGrid(items) {
  const grid = document.getElementById('stickerGrid');
  if (!grid) return;
  grid.innerHTML = '';
  if (!items.length) { setStatus('No animations found.'); return; }
  setStatus('', true);

  items.forEach(item => {
    const btn = document.createElement('button');
    btn.className = 'sticker-item';
    btn.title = item.name;
    btn.type = 'button';

    if (item.gifUrl) {
      const img = document.createElement('img');
      img.alt = item.name;
      img.src = item.gifUrl;
      img.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;pointer-events:none;';
      btn.appendChild(img);
    } else {
      const lbl = document.createElement('span');
      lbl.className = 'sticker-item-label';
      lbl.textContent = item.name;
      btn.appendChild(lbl);
    }

    btn.addEventListener('click', () => pickSticker(item));
    grid.appendChild(btn);
  });
}

async function search(q, page = 1) {
  _currentQuery = q;
  _currentPage = page;
  setStatus('Searching…');
  document.getElementById('stickerGrid').innerHTML = '';
  document.getElementById('stickerPagination').hidden = true;
  try {
    const r = await fetch(`/lottie/search?q=${encodeURIComponent(q)}&page=${page}`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const items = await r.json();
    if (items.error) { setStatus(items.error); return; }
    renderGrid(items);
    if (items.length > 0) setPagination(page, items.length === 12);
  } catch (err) {
    setStatus('Search failed — check your connection.');
    console.warn('[stickers]', err);
  }
}

async function pickSticker(item) {
  const layerId = window._stickerLayerTarget;
  const layerType = window._stickerLayerType || 'image';
  if (!layerId) return;
  bootstrap.Modal.getInstance(document.getElementById('stickerModal'))?.hide();
  window._stickerLayerTarget = null;
  window._stickerLayerType = null;

  if (layerType === 'image') {
    await app().applyLottieToImageLayer?.(layerId, item.lottieUrl, item.name);
  } else {
    // Photo-layer sticker path: add a new image overlay layer for the Lottie animation
    const newId = app()?.addImageLayer?.();
    if (newId) await app().applyLottieToImageLayer?.(newId, item.lottieUrl, item.name);
  }
}

export function initLottiePicker() {
  document.getElementById('stickerModal')?.addEventListener('shown.bs.modal', () => {
    const searchEl = document.getElementById('stickerSearch');
    if (searchEl) { searchEl.focus(); if (searchEl.value) search(searchEl.value); }
    else setStatus('Search for animations above');
  });

  document.getElementById('stickerSearch')?.addEventListener('input', e => {
    clearTimeout(_searchTimer);
    const q = e.target.value.trim();
    if (!q) {
      setStatus('Search for animations above');
      document.getElementById('stickerGrid').innerHTML = '';
      document.getElementById('stickerPagination').hidden = true;
      return;
    }
    _searchTimer = setTimeout(() => search(q, 1), 400);
  });

  document.getElementById('stickerPrevBtn')?.addEventListener('click', () => {
    if (_currentPage > 1) search(_currentQuery, _currentPage - 1);
  });

  document.getElementById('stickerNextBtn')?.addEventListener('click', () => {
    search(_currentQuery, _currentPage + 1);
  });
}
