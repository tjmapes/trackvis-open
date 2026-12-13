// Where the two floating toolbars sit for a given selection.
//
// Pure on purpose: numbers in, numbers out. No DOM, no Fabric, no globals —
// so the placement rules can be verified by `node --test` instead of by
// dragging a layer around a live scene and squinting. Every hard bug this
// area is likely to have (a bar escaping the stage, a pill landing under the
// artboard's edge, a wide bar hanging off the side) is an arithmetic bug,
// and arithmetic bugs should never need a browser to find.
//
// The two bars have DIFFERENT jobs, so they follow different rules:
//
//   PRIMARY (the verb bar — Replace/Mask/Adjust/Motion/FX/Fit/Fill/...) is
//   anchored in the reserved margin band ABOVE the artboard, never over it.
//   That is the whole reason .stage-wrap now carries a real margin: a 9:16
//   artboard is bound by height, and this codebase already rejected a
//   floating bar once precisely because it covered artboard content. It
//   tracks the selection horizontally so it still reads as "attached to this
//   object", but it does not ride up and down over the artwork.
//
//   SECONDARY (the small lock/duplicate/delete pill) DOES follow the object
//   vertically, sitting just below it, because it is small enough not to
//   obscure work and because being adjacent is the point. It is clamped into
//   the bottom margin band so a layer at the very bottom of the artboard
//   still gets a reachable pill instead of one off the end of the stage.
//
// Coordinates are ARTBOARD-RELATIVE screen pixels: (0, 0) is the artboard's
// top-left corner, matching what fabric-overlay's toScreen() produces and
// what the toolbars' CSS is anchored to. A negative `top` therefore means
// "above the artboard, in the reserved margin" — which is exactly where the
// primary bar is supposed to live, not an error.
//
// `left` is the toolbar's CENTRE, not its leading edge: both toolbars are
// positioned with transform: translateX(-50%) in CSS, so returning the centre
// is what the caller can assign directly.

/** Keeps a value inside [lo, hi], tolerating an inverted range (lo > hi). */
function clamp(v, lo, hi) {
  if (hi < lo) return lo;
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Horizontal centre for a bar of `width`, tracking `centre` but kept in
 * bounds. `lo`/`hi` are artboard-relative x, and are deliberately allowed to
 * sit OUTSIDE the artboard: a portrait artboard leaves hundreds of px of
 * unused stage either side, and the verb bar has to be able to use it. The
 * bar carries every verb by requirement, so confining it to the artboard's
 * width is what forces the overflow scroll that hides them.
 *
 * A bar too wide for the bounds cannot satisfy both edges, so it centres
 * within them instead of jamming against one side — the alternative reads
 * as broken.
 */
export function centreWithin(centre, width, lo, hi) {
  const half = width / 2;
  if (width >= hi - lo) return (lo + hi) / 2;
  return clamp(centre, lo + half, hi - half);
}

/**
 * @param {object}  o
 * @param {object}  o.rect       Selection bounds, artboard-relative screen px:
 *                               { left, top, width, height }.
 * @param {object}  o.artboard   { width, height } of the artboard, screen px.
 * @param {object}  o.margin     Reserved bands: { top, bottom }, screen px.
 *                               Read from .stage-wrap's real computed margin
 *                               by the caller so the two cannot drift.
 * @param {object} [o.bounds]    Horizontal room the bars may use, as
 *                               artboard-relative x: { left, right }. Defaults
 *                               to the artboard itself. Pass the STAGE's
 *                               bounds (normally negative left, right beyond
 *                               the artboard) to let a wide verb bar use the
 *                               empty space beside a portrait artboard.
 * @param {object}  o.primary    { width, height } of the verb bar.
 * @param {object}  o.secondary  { width, height } of the small action pill.
 * @param {number} [o.gap]       Breathing room between a bar and what it
 *                               attaches to.
 * @param {number} [o.edge]      Minimum gap kept between a bar and the far
 *                               edge of its margin band, so a bar never sits
 *                               flush against the stage boundary.
 * @param {number} [o.clearance] Vertical space to keep free immediately below
 *                               the selection before placing the pill — the
 *                               rotate handle's reach. 0 when the object has
 *                               no rotate handle.
 * @returns {{primary: {left:number, top:number},
 *            secondary: {left:number, top:number}}}
 */
export function placeFloatingToolbars({
  rect,
  artboard,
  margin,
  primary,
  secondary,
  bounds,
  gap = 12,
  edge = 4,
  clearance = 0,
}) {
  const centre = rect.left + rect.width / 2;
  const lo = bounds ? bounds.left : 0;
  const hi = bounds ? bounds.right : artboard.width;

  // Primary: pinned into the top band. Ideally it hovers just above the
  // artboard's top edge; if the band is too shallow to hold the whole bar,
  // it gives up height-above rather than escaping the stage, because a bar
  // scrolled out of view is worse than one sitting closer to the artboard.
  const primaryIdeal = -(primary.height + gap);
  const primaryTop = Math.max(primaryIdeal, -(margin.top - edge));

  // Secondary: rides with the object, below it, then clamped into the bottom
  // band. The lower bound matters as much as the upper one — an object that
  // hangs off the TOP of the artboard (negative rect.top, which layers can do
  // here since the overlay deliberately extends past the frame) would
  // otherwise put its pill above the artboard, colliding with the primary bar.
  // `clearance` is whatever the caller needs kept free directly under the
  // object — in practice the rotate handle, which hangs below the box on a
  // connecting stem. Without it the pill lands squarely on the handle and
  // you cannot grab the thing you can see.
  const secondaryIdeal = rect.top + rect.height + clearance + gap;
  const secondaryTop = clamp(
    secondaryIdeal,
    0,
    artboard.height + margin.bottom - secondary.height - edge,
  );

  return {
    primary: {
      // Centred on the ARTBOARD, not on the selection. Tracking the object
      // horizontally made the bar jump sideways every time you picked a
      // different layer, and a small layer near an edge dragged the whole bar
      // out to that edge with it — so the one piece of chrome that is always
      // in the same place stopped being. It is the artboard's toolbar, not the
      // object's; the small pill below is what stays attached to the object.
      left: centreWithin(artboard.width / 2, primary.width, lo, hi),
      top: primaryTop,
    },
    secondary: {
      left: centreWithin(centre, secondary.width, lo, hi),
      top: secondaryTop,
    },
  };
}
