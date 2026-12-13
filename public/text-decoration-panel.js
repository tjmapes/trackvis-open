// Stroke and Background controls for a text layer's Style tab.
//
// Built here rather than in main.js's panel template for the same reason the
// icon color control is: it is a self-contained block of controls with its own
// wiring, and main.js is under a line budget that only goes down.
//
// The colors reuse the shared `color-picker-btn` component and the one
// `#globalColorPicker` every other color in the app goes through, so they
// inherit its behaviour including the last-color memory. main.js's target
// dispatch routes `textStroke:<id>` and `textBg:<id>` back to setDecoration
// below via `window.__tvSetTextDecoration`.
//
// All the arithmetic lives in text-decoration-math.js, which is pure and
// unit-tested. This file is DOM and event wiring.

import { STROKE_DEFAULTS, TEXT_BG_DEFAULTS } from './text-decoration-math.js';

const app = () => window.__tvApp;

/** Field defaults, flat on the layer — see the note in visual-effects.js. */
export const TEXT_DECORATION_DEFAULTS = Object.freeze({
  strokeWidth: STROKE_DEFAULTS.width,
  strokeColor: STROKE_DEFAULTS.color,
  bgEnabled: TEXT_BG_DEFAULTS.enabled,
  bgColor: TEXT_BG_DEFAULTS.color,
  bgRoundness: TEXT_BG_DEFAULTS.roundness,
  bgSpread: TEXT_BG_DEFAULTS.spread,
  bgOpacity: TEXT_BG_DEFAULTS.opacity,
});

const valueOf = (id, field) => app()?.textLayers?.[id]?.[field] ?? TEXT_DECORATION_DEFAULTS[field];

/** Write one field and repaint. Exported for main.js's color-picker dispatch. */
export function setDecoration(id, field, value) {
  const layer = app()?.textLayers?.[id];
  if (!layer) return;
  layer[field] = value;
  paintSwatches(id);
  syncRowVisibility(id);
  app()?.saveSettings?.();
  app()?.kickRender?.();
}

function paintSwatches(id) {
  for (const [sel, field] of [[`textStroke:${id}`, 'strokeColor'], [`textBg:${id}`, 'bgColor']]) {
    const btn = document.querySelector(`[data-open-color-picker="${sel}"]`);
    if (!btn) continue;
    btn.style.background = valueOf(id, field);
    btn.classList.add('active');
  }
}

/** The background's own controls are meaningless while it is off. */
function syncRowVisibility(id) {
  const on = !!valueOf(id, 'bgEnabled');
  document.querySelectorAll(`[data-text-bg-row="${id}"]`).forEach(el => { el.hidden = !on; });
}

/**
 * Background only reads correctly against a whole-block entrance (Fade,
 * Slide, Zoom) — a per-character style (Rise, Typewriter, Split, ...) draws
 * the box once at final resting geometry while individual characters keep
 * arriving on their own staggered schedule, which never fully agrees no
 * matter how the fade timing is tuned. Rather than ship a control that
 * quietly does something worse than nothing for 8 of the 11 intro styles —
 * and leave someone wondering why their layer "looks weird" with no clue
 * it's the animation choice — disable the whole section for those styles
 * and say so, instead of leaving a toggle that does nothing obvious.
 */
export function setBackgroundAvailable(id, available) {
  const block = document.querySelector(`[data-text-bg-block="${id}"]`);
  if (!block) return;
  const toggle = block.querySelector(`#${id}BgEnabled`);
  const note = block.querySelector(`[data-text-bg-unavailable-note="${id}"]`);
  if (toggle) toggle.disabled = !available;
  if (note) note.hidden = available;
  block.querySelectorAll(`[data-text-bg-row="${id}"]`).forEach(el => { el.hidden = !available; });
  // Re-apply the ordinary "hidden while off" rule on top — available doesn't
  // mean shown, it means shown IF the toggle is also on.
  if (available) syncRowVisibility(id);
}

function slider(id, field, label, { min = 0, max = 100, step = 1, suffix = '' } = {}) {
  const row = document.createElement('div');
  row.className = 'slider-row';
  row.innerHTML = `
    <span class="text-muted small">${label}</span>
    <input type="range" class="form-range" id="${id}${field}" min="${min}" max="${max}" step="${step}">
    <span class="slider-value"></span>`;
  const input = row.querySelector('input');
  const out = row.querySelector('.slider-value');
  const render = v => { out.textContent = `${Math.round(v)}${suffix}`; };
  input.value = valueOf(id, field);
  render(input.value);
  input.addEventListener('input', e => {
    render(e.target.value);
    setDecoration(id, field, parseFloat(e.target.value));
  });
  return row;
}

/**
 * Append the Stroke and Background blocks to a text layer's Style pane.
 *
 * @param {HTMLElement} card  the layer card
 * @param {string} id         the text layer id
 */
export function mountTextDecorationControls(card, id) {
  const host = card?.querySelector('[data-tab="style"]') || card;
  if (!host || card.querySelector(`[data-text-decoration="${id}"]`)) return;

  const wrap = document.createElement('div');
  wrap.dataset.textDecoration = id;

  const stroke = document.createElement('div');
  stroke.className = 'settings-group';
  stroke.innerHTML = `
    <div class="settings-section-label">Stroke</div>
    <button type="button" class="color-picker-btn color-picker-btn--lg mb-2" data-open-color-picker="textStroke:${id}" title="Stroke color"></button>`;
  stroke.appendChild(slider(id, 'strokeWidth', 'Width'));
  wrap.appendChild(stroke);

  const bg = document.createElement('div');
  bg.className = 'settings-group';
  bg.dataset.textBgBlock = id;
  bg.innerHTML = `
    <div class="d-flex align-items-center justify-content-between mb-2">
      <span class="settings-section-label mb-0">Background</span>
      <div class="form-check form-switch m-0">
        <input class="form-check-input" type="checkbox" role="switch" id="${id}BgEnabled" aria-label="Background on">
      </div>
    </div>
    <div class="text-muted small mb-2" data-text-bg-unavailable-note="${id}" hidden>Not available for this intro animation — try Fade, Slide or Zoom instead.</div>
    <button type="button" class="color-picker-btn color-picker-btn--lg mb-2" data-text-bg-row="${id}" data-open-color-picker="textBg:${id}" title="Background color"></button>`;
  for (const [field, label] of [['bgRoundness', 'Roundness'], ['bgSpread', 'Spread'], ['bgOpacity', 'Opacity']]) {
    const row = slider(id, field, label);
    row.dataset.textBgRow = id;
    bg.appendChild(row);
  }
  wrap.appendChild(bg);
  host.appendChild(wrap);

  const toggle = wrap.querySelector(`#${id}BgEnabled`);
  toggle.checked = !!valueOf(id, 'bgEnabled');
  toggle.addEventListener('change', e => setDecoration(id, 'bgEnabled', e.target.checked));

  paintSwatches(id);
  syncRowVisibility(id);
  window.__tvSetTextDecoration = setDecoration;
}
