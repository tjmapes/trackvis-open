// Does an option-card grid need rebuilding, or just a new highlight?
//
// The FX/motion pickers are built per layer by buildMotionCardGrid, which wiped
// innerHTML, recreated every card and inlined a Lucide SVG into each. Their
// option lists are CONSTANTS — PHOTO_FX_OPTIONS, GL_FX_OPTIONS, the motion set
// — so the cards were almost always identical to the ones already on screen.
//
// Measured on a 6-layer template: one apply added 27,425 nodes and removed
// 27,425, about 650ms of synchronous work, while the Layers panel was not even
// visible. That was the bulk of why applying a template felt slow — nothing to
// do with the network, the images or the canvas. Canva feels instant because it
// swaps data and reconciles its inspector; this rebuilt it from scratch.
//
// Pure: strings and numbers in, boolean out. No DOM.

/**
 * Stable identity for a set of options.
 *
 * Values only. Labels are display text and a copy tweak should not force a
 * rebuild; `isNew` badges ride along with the value that introduced them.
 *
 * @param {{value: string}[]} options
 * @returns {string}
 */
export function optionsSignature(options) {
  if (!Array.isArray(options)) return '';
  return options.map((o) => (o && typeof o.value === 'string' ? o.value : '')).join('|');
}

/**
 * Whether the rendered grid already matches these options.
 *
 * The child count is checked as well as the signature because the signature
 * lives in a data attribute on the container: something that empties the grid
 * without clearing the attribute (a panel teardown, a stale card) would
 * otherwise be reported as current and left blank forever. Cheap insurance
 * against a grid that silently renders nothing.
 *
 * @param {string|undefined} renderedSig - Signature stored at last render.
 * @param {number} childCount - Cards currently in the grid.
 * @param {{value: string}[]} options - Options to display now.
 * @returns {boolean} True when only the active highlight needs updating.
 */
export function gridIsCurrent(renderedSig, childCount, options) {
  if (!renderedSig || !Array.isArray(options) || !options.length) return false;
  return renderedSig === optionsSignature(options) && childCount === options.length;
}
