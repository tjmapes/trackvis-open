// The DOM half of the option-card reconcile. The decision itself is pure and
// tested in motion-grid-sync.js; this only touches the element.
//
// Three builders in main.js (buildMotionCardGrid, buildTextFxCardGrid,
// buildIntroAnimCardGrid) each wiped innerHTML, recreated every option card and
// inlined a Lucide SVG into each — for every grid, on every layer, on every
// template apply, against option lists that are compile-time constants. One
// apply moved ~20,000 nodes and cost ~600ms with the Layers panel off screen.
//
// Kept separate from motion-grid-sync.js so that module stays DOM-free and
// unit-testable, and separate from main.js so the three call sites are one line
// each rather than five.

import { gridIsCurrent, optionsSignature } from './motion-grid-sync.js';
import { createDeferredQueue } from './deferred-mount.js';

// Grids inside a hidden layer pane are built later. Exactly one pane is visible
// at a time and during a template apply usually none is, so this is the bulk of
// the ~25,000 nodes an apply moved.
//
// Deferred, never skipped: the queue drains on idle regardless, so the worst
// case is a grid built a few milliseconds late rather than a pane that renders
// blank. flushGridBuilds() exists for the one caller that needs it sooner —
// revealing a pane, where "a few milliseconds late" would be visible.
const gridQueue = createDeferredQueue({ batchSize: 4 });
let draining = false;

/**
 * Queue a grid build if its pane is not on screen.
 *
 * Renderedness is read via offsetParent rather than the `is-layer-pane-hidden`
 * class. The class is only applied once a pane has been selected, so freshly
 * mounted cards do not carry it — during a template apply every card is
 * unrendered and none of them was marked, which made a class check report
 * "visible" for all of them and defer nothing.
 *
 * offsetParent forces layout, so it is read once per grid and only here. That
 * is a real cost, and it buys skipping ~25,000 node creations per apply.
 *
 * @param {HTMLElement} gridEl
 * @param {() => void} build - Re-runs the caller once the pane matters.
 * @returns {boolean} True when deferred and the caller should stop.
 */
export function deferIfHidden(gridEl, build) {
  // A queued build re-enters the same builder, which would find the pane still
  // hidden and queue itself again — an unbounded loop that froze the renderer
  // the first time this shipped. While draining, always build.
  if (draining) return false;
  const card = gridEl.closest?.('.layer-card');
  if (!card) return false;
  if (card.offsetParent !== null && !card.classList.contains('is-layer-pane-hidden')) return false;
  gridQueue.add(() => {
    draining = true;
    try { build(); } finally { draining = false; }
  });
  return true;
}

/** Build every queued grid now — call before revealing a pane. */
export function flushGridBuilds() {
  gridQueue.flush();
}

/**
 * Reuse an option-card grid when it already shows these options.
 *
 * @param {HTMLElement|null} gridEl - The grid container.
 * @param {{value: string, label?: string}[]} options - Options to display.
 * @param {string} currentValue - Value that should read as active.
 * @returns {boolean} True when the grid was reused and the caller should stop.
 *   False when a rebuild is needed — the signature is stamped first, so the
 *   caller only has to render.
 */
export function reconcileGrid(gridEl, options, currentValue) {
  if (!gridEl) return false;
  if (gridIsCurrent(gridEl.dataset.tvGridSig, gridEl.childElementCount, options)) {
    gridEl.querySelectorAll('.motion-card').forEach((c) => {
      c.classList.toggle('active', c.dataset.value === currentValue);
    });
    return true;
  }
  gridEl.dataset.tvGridSig = optionsSignature(options);
  return false;
}
