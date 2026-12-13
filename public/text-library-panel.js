// The Text pane in the rail.
//
// The rail is where you FIND and ADD things, and text was the one thing you
// could not find there: adding it meant knowing to open Layers and hit an Add
// dropdown. Canva and Polotno both put a panel of styled blocks in the rail and
// add one on click, so this does the same.
//
// Each card previews the preset in its own typeface at panel scale — the point
// of the library is choosing a look, and a list of font names is not that. The
// preview text is the placeholder the layer will be created with, so what you
// click is what lands.
//
// Presets carry no colour (see text-presets.js), so cards render in the panel's
// own foreground colour rather than pretending to show a final result.

import { FONT_FAMILIES } from './fonts.js';
import {
  PRESET_BANDS, presetsInBand, presetById, presetStyle, presetText,
} from './text-presets.js';

const tv = () => window.__tvApp;

// Preview sizes are per BAND, not scaled from the preset's real size. Scaling
// 311px and 37px by one factor makes the small ones illegible and the large
// ones overflow the card; the band already encodes the hierarchy, so the
// preview just needs to show that hierarchy legibly.
const PREVIEW_PX = { display: 30, title: 23, body: 17 };

// Built as DOM rather than an HTML string on purpose. Font stacks contain
// double quotes ('"Instrument Sans", sans-serif'), so interpolating one into
// style="..." closes the attribute at the first inner quote and the browser
// drops the whole declaration — every card silently rendered in the default
// face, which is the one bug this panel cannot afford. Assigning style
// properties sidesteps quoting entirely, and keeps preset text out of innerHTML.
function cardElement(preset) {
  const s = preset.style;
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'text-preset-card';
  card.dataset.preset = preset.id;
  card.title = `Add ${preset.label}`;

  const line = document.createElement('span');
  line.textContent = presetText(preset);
  line.style.fontFamily = FONT_FAMILIES[s.family]?.stack || 'inherit';
  line.style.fontSize = `${PREVIEW_PX[preset.band] || 18}px`;
  line.style.fontWeight = s.bold ? '700' : '400';
  if (s.italic) line.style.fontStyle = 'italic';
  if (s.textTransform === 'upper') line.style.textTransform = 'uppercase';
  if (s.textTransform === 'lower') line.style.textTransform = 'lowercase';
  // Rotation is part of several presets' character (Wet Paint, Glitch), but at
  // full strength it clips its neighbours in a tight grid, so the preview
  // halves it.
  if (s.rotation) line.style.transform = `rotate(${s.rotation / 2}deg)`;

  card.appendChild(line);
  return card;
}

function render(host) {
  const frag = document.createDocumentFragment();
  for (const band of PRESET_BANDS) {
    const wrap = document.createElement('div');
    wrap.className = 'text-preset-band';
    const label = document.createElement('div');
    label.className = 'text-preset-band-label';
    label.textContent = band.label;
    const grid = document.createElement('div');
    grid.className = 'text-preset-grid';
    for (const preset of presetsInBand(band.id)) grid.appendChild(cardElement(preset));
    wrap.append(label, grid);
    frag.appendChild(wrap);
  }
  host.replaceChildren(frag);
}

/** Build once, on first open. The markup is static, so rebuilding is waste. */
export function openTextLibrary() {
  const host = document.getElementById('textLibraryBody');
  if (!host || host.dataset.built === '1') return;
  render(host);
  host.dataset.built = '1';
}

export function initTextLibrary() {
  const host = document.getElementById('textLibraryBody');
  if (!host) return;
  // Idempotent, same reason and same pattern as templates-panel.js:
  // afterDrawerMove() re-runs every panel's init on EVERY drawer open and
  // close (shown.bs.collapse AND hidden.bs.collapse both call it), and this
  // host element is never recreated — render() replaces its children, not
  // itself. Unguarded, each drawer move stacked one more click listener on
  // it, so after three opens a single click added three layers, all named
  // "Your title", exactly as reported.
  if (host.dataset.tvBound === '1') return;
  host.dataset.tvBound = '1';
  // Delegated: cards are built lazily, so binding per-card would have to run
  // after the build and again on any rebuild.
  host.addEventListener('click', (e) => {
    const card = e.target.closest('[data-preset]');
    if (!card) return;
    const preset = presetById(card.dataset.preset);
    if (!preset) return;
    // addTextLayer selects the new layer and focuses its text field, so the
    // drawer switches to settings on its own — the library does not close
    // itself, matching how Assets behaves after an add.
    tv()?.addTextLayer?.({ text: presetText(preset), style: presetStyle(preset) });
    // The library exists because nobody found Layers > Add. Whether it gets
    // found is the only thing worth measuring about it.
    window.tvCapture?.('text_preset_added', { presetId: preset.id, band: preset.band });
  });
}
