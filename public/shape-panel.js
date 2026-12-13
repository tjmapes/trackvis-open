// Fill/Stroke/dash + one kind-specific control row for a shape layer's
// Adjust/Media tab — in place of the upload/Pexels/Sticker affordance, since
// a shape has nothing to upload. Extracted from main.js to stay under its
// line budget (tests/module-budget.test.js); reads/writes layer state
// through window.__tvApp, the same accessor every picker module already
// uses, rather than importing main.js internals (which main.js itself
// imports this module INTO, so a reverse import would be circular).

const app = () => window.__tvApp;

/** Black or white, whichever reads against `hex` — relative-luminance
 *  threshold, not a fixed choice. Every shape defaults to a black fill
 *  (shape-geometry.js's defaultShape), so turning Stroke width up from 0
 *  used to always auto-color the stroke black too: correct data, invisible
 *  result, reported as "stroke doesn't work until you change the color."
 *  Picking against the CURRENT fill fixes the common case without needing
 *  the user to already know to change something else first. */
function contrastColorFor(hex) {
  const h = (hex || '').replace('#', '');
  if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return '#ffffff';
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.5 ? '#000000' : '#ffffff';
}

function buildShapeKindRowHTML(id, shape) {
  if (shape.kind === 'rect') {
    return `<div class="slider-row mb-2"><span class="text-muted small">Corner radius</span><input type="range" class="form-range" id="${id}ShapeRadius" min="0" max="100" step="1" value="${shape.radius}"><span class="slider-value"></span></div>`;
  }
  if (shape.kind === 'polygon') {
    return `<div class="slider-row mb-2"><span class="text-muted small">Sides</span><input type="range" class="form-range" id="${id}ShapeSides" min="3" max="12" step="1" value="${shape.sides}"><span class="slider-value"></span></div>`;
  }
  if (shape.kind === 'star') {
    return `<div class="slider-row mb-2"><span class="text-muted small">Points</span><input type="range" class="form-range" id="${id}ShapePoints" min="3" max="12" step="1" value="${shape.points}"><span class="slider-value"></span></div>
    <div class="slider-row mb-2"><span class="text-muted small">Inner ratio</span><input type="range" class="form-range" id="${id}ShapeInnerRatio" min="0" max="1" step="0.05" value="${shape.innerRatio}"><span class="slider-value"></span></div>`;
  }
  if (shape.kind === 'line') {
    return `
    <div class="d-flex align-items-center justify-content-between mb-2">
      <span class="text-muted small">Arrow start</span>
      <div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" id="${id}ShapeArrowStart" ${shape.arrowStart ? 'checked' : ''}></div>
    </div>
    <div class="d-flex align-items-center justify-content-between mb-2">
      <span class="text-muted small">Arrow end</span>
      <div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" id="${id}ShapeArrowEnd" ${shape.arrowEnd ? 'checked' : ''}></div>
    </div>
    <div class="slider-row mb-2"><span class="text-muted small">Head size</span><input type="range" class="form-range" id="${id}ShapeHeadSize" min="4" max="60" step="1" value="${shape.headSize}"><span class="slider-value"></span></div>`;
  }
  return '';
}

function wireShapeKindRow(row, id) {
  const a = app();
  const shape = a?.imageLayers?.[id]?.shape;
  if (!shape) return;
  const bindSlider = (elId, key, fmt) => {
    const el = row.querySelector(`#${elId}`);
    if (!el) return;
    const badge = el.parentElement.querySelector('.slider-value');
    const update = () => { if (badge) badge.textContent = fmt ? fmt(el.value) : el.value; };
    update();
    el.addEventListener('input', () => {
      shape[key] = key === 'innerRatio' ? parseFloat(el.value) : parseInt(el.value, 10);
      update();
      a.saveSettings?.(); a.kickRender?.();
    });
  };
  bindSlider(`${id}ShapeRadius`, 'radius');
  bindSlider(`${id}ShapeSides`, 'sides');
  bindSlider(`${id}ShapePoints`, 'points');
  bindSlider(`${id}ShapeInnerRatio`, 'innerRatio', v => Math.round(v * 100) + '%');
  bindSlider(`${id}ShapeHeadSize`, 'headSize');
  const arrowStart = row.querySelector(`#${id}ShapeArrowStart`);
  if (arrowStart) arrowStart.addEventListener('change', () => { shape.arrowStart = arrowStart.checked; a.saveSettings?.(); a.kickRender?.(); });
  const arrowEnd = row.querySelector(`#${id}ShapeArrowEnd`);
  if (arrowEnd) arrowEnd.addEventListener('change', () => { shape.arrowEnd = arrowEnd.checked; a.saveSettings?.(); a.kickRender?.(); });
}

/**
 * Called twice per layer, same reason streaming-icons.js's
 * mountIconColorRow is: once from main.js's mountImageLayerPanel at normal
 * mount time (covers restoring a saved scene, where layer.shape is already
 * set), and once more from shapes-picker.js's place(), imported directly
 * there too, for a FRESH placement — mountImageLayerPanel runs (inside
 * addImageLayer) before place() has set layer.shape, so the first call is a
 * no-op then. Idempotent via the `existing` check either way.
 */
export function mountShapeControls(card, id) {
  if (!card) return;
  const a = app();
  const layer = a?.imageLayers?.[id];
  const uploadBtn = card.querySelector(`#${id}UploadBtn`);
  const pexelsBtn = card.querySelector(`#${id}PexelsBtn`);
  const stickerBtnRow = pexelsBtn?.closest('.d-flex.gap-2');
  const adjustTabBtn = card.querySelector('[data-settings-tab="adjust"]');
  const mediaTabBtn = card.querySelector('[data-settings-tab="media"]');
  const mediaPane = card.querySelector('[data-tab="media"]');
  // A shape's own Fill already does this job — a separate Background swatch
  // sitting a few controls below it reads as a confusing duplicate. Reported.
  const bgColorRow = card.querySelector(`#${id}BgColorRow`);
  const existing = card.querySelector(`[data-shape-controls="${id}"]`);

  if (!layer?.shape) {
    if (uploadBtn) uploadBtn.hidden = false;
    if (stickerBtnRow) stickerBtnRow.hidden = false;
    if (adjustTabBtn) adjustTabBtn.hidden = false;
    if (bgColorRow) bgColorRow.hidden = false;
    if (mediaTabBtn) { mediaTabBtn.textContent = 'Replace'; mediaTabBtn.hidden = true; }
    existing?.remove();
    return;
  }

  if (uploadBtn) uploadBtn.hidden = true;
  if (stickerBtnRow) stickerBtnRow.hidden = true;
  if (adjustTabBtn) adjustTabBtn.hidden = true;
  if (bgColorRow) bgColorRow.hidden = true;
  // "Replace" implied reopening a picker to swap the shape — it doesn't;
  // this tab is fill/stroke/params. Reported as confusing, live-tested.
  // "Adjust" matches the label every other layer type uses for its primary
  // edit tab (text's Edit tab included) — one name for "the tab that opens
  // when you click the thing," not a per-type vocabulary.
  // Unhidden here (see the markup comment in layer-panel-html.js): a shape
  // has no toolbar Replace of its own, so this repurposed tab is its only
  // way into fill/stroke/scale/opacity/blend — unlike a plain image layer,
  // which reaches the same job through ctx-toolbar's dedicated button.
  if (mediaTabBtn) { mediaTabBtn.textContent = 'Adjust'; mediaTabBtn.hidden = false; }
  if (existing) return; // already built for this layer

  const shape = layer.shape;
  const row = document.createElement('div');
  row.className = 'settings-group';
  row.dataset.shapeControls = id;
  // Dashed/dotted stroke removed — the dash pattern doesn't turn a corner
  // cleanly (bunches up into a hazard-tape look on sharp vertices), reported
  // live against a heptagon and star, "just doesn't do a good job." Solid is
  // the only option now, so there's nothing left to pick between; the render
  // side (shape-render.js's DASH_PATTERNS) still holds a shape saved with the
  // old value to a real solid line rather than leaving it dashed forever.
  row.innerHTML = `
    ${shape.kind !== 'line' ? `
    <div class="settings-section-label">Fill</div>
    <button type="button" class="color-picker-btn color-picker-btn--lg" data-open-color-picker="shapeFill:${id}" style="background:${shape.fill}" title="Fill color"></button>
    ` : ''}
    <div class="settings-section-label mt-3">Stroke</div>
    <div class="d-flex align-items-center gap-2 mb-2">
      <button type="button" class="color-picker-btn" data-open-color-picker="shapeStroke:${id}" style="background:${shape.stroke === 'none' ? 'transparent' : shape.stroke}" title="Stroke color"></button>
    </div>
    <div class="slider-row mb-2">
      <span class="text-muted small">Stroke width</span>
      <input type="range" class="form-range" id="${id}ShapeStrokeWidth" min="0" max="100" step="1" value="${shape.strokeWidth}">
      <span class="slider-value"></span>
    </div>
    ${buildShapeKindRowHTML(id, shape)}
  `;
  mediaPane?.prepend(row);

  const swInput = row.querySelector(`#${id}ShapeStrokeWidth`);
  if (swInput) {
    const badge = swInput.parentElement.querySelector('.slider-value');
    const update = () => { if (badge) badge.textContent = swInput.value; };
    update();
    swInput.addEventListener('input', () => {
      shape.strokeWidth = parseInt(swInput.value, 10);
      // A width slider that visibly does nothing until you separately find
      // and click the stroke swatch reads as broken — turning the width up
      // from 0 is "turn stroke on", so it needs a real color right away.
      if (shape.strokeWidth > 0 && shape.stroke === 'none') {
        shape.stroke = contrastColorFor(shape.fill);
        const swatch = row.querySelector(`[data-open-color-picker="shapeStroke:${id}"]`);
        if (swatch) swatch.style.background = shape.stroke;
      }
      update();
      a.saveSettings?.(); a.kickRender?.();
    });
  }
  wireShapeKindRow(row, id);
  window.TVIcons?.refresh(row);
}
