// Geometry for the animation-timing lane: converting between a layer's timing
// (when it starts, how long it takes) and pixels on the lane, and back.
//
// Pure on purpose, same reasoning as alignment-math.js and snap-math.js — every
// question this module answers ("does dragging a node right actually make it
// start later", "does the tail stop at the clip end") is arithmetic, and
// arithmetic should never need a browser to check.
//
// THE AXES, and why they're the way they are:
//
//   X = start time, 0..clipDuration seconds.
//   Y = DURATION, inverted — top of the lane is short/fast, bottom is
//       long/slow.
//
// Y maps to duration in milliseconds rather than to an abstract "speed"
// multiplier, and that choice is load-bearing rather than cosmetic: it makes
// both axes measure the same physical thing (time), so a node's duration can
// be drawn as a horizontal tail spanning start -> start+duration against the
// SAME scale as X. A speed multiplier would have no length on the lane and the
// tail would be decoration.

/** Keeps a value inside [lo, hi], tolerating an inverted range (lo > hi). */
function clamp(v, lo, hi) {
  if (hi < lo) return lo;
  return Math.min(hi, Math.max(lo, v));
}

/** Default duration range (ms) the Y axis maps across. */
export const DURATION_RANGE = { min: 150, max: 3000 };

// Same seven hues as the prototype's own palette (test-automation-lane.html)
// — distinguishable at 14px against both a light lane and a dark stage, and
// chosen to stay separable for the common colour-vision deficiencies (no
// red/green-only pairing carries meaning on its own).
export const LANE_COLORS = ['#0091ff', '#f76b15', '#30a46c', '#8e4ec6', '#e93d82', '#00a2c7', '#ffb224'];

/**
 * A colour for a layer id. When `order` (the same list every caller derives
 * the same way — see main.js's animatableTextOrder) is given and contains the
 * id, colour is assigned by POSITION in that list: index 0 always gets
 * LANE_COLORS[0], etc. That guarantees every layer gets a DISTINCT colour as
 * long as there are <= 7 of them, which a per-id hash cannot: two ids can hash
 * to the same bucket regardless of how many total colours exist, and with
 * only 3-5 real layers that collision is common, not rare — reported live as
 * two layers "not having a color" when they actually just had the SAME one.
 *
 * Falls back to a stable per-id hash only when no order is given (or the id
 * isn't in it), so a caller that genuinely cannot supply the list still gets
 * a deterministic answer rather than an error.
 * @param {string} id
 * @param {string[]} [order]
 * @returns {string} hex colour
 */
export function colorForLayer(id, order) {
  if (Array.isArray(order)) {
    const idx = order.indexOf(id);
    if (idx !== -1) return LANE_COLORS[idx % LANE_COLORS.length];
  }
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return LANE_COLORS[Math.abs(hash) % LANE_COLORS.length];
}

/**
 * Start time (seconds) -> pixel x on a lane `width` px wide.
 * @param {number} t seconds
 * @param {number} clipDur seconds the lane spans
 * @param {number} width lane width in px
 */
export function timeToX(t, clipDur, width) {
  if (clipDur <= 0) return 0;
  return (t / clipDur) * width;
}

/** Inverse of timeToX. Not clamped — callers clamp via clampNode. */
export function xToTime(x, clipDur, width) {
  if (width <= 0) return 0;
  return (x / width) * clipDur;
}

/**
 * Duration (ms) -> pixel y, INVERTED: the shortest duration in range sits at
 * y=0 (top of the lane, "fast") and the longest at y=height ("slow").
 *
 * @param {number} ms
 * @param {number} height lane height in px
 * @param {{min:number, max:number}} range duration bounds in ms
 */
export function durationToY(ms, height, range) {
  const span = range.max - range.min;
  if (span <= 0) return 0;
  const frac = (ms - range.min) / span;
  return frac * height;
}

/** Inverse of durationToY. Not clamped — callers clamp via clampNode. */
export function yToDuration(y, height, range) {
  if (height <= 0) return range.min;
  const frac = y / height;
  return range.min + frac * (range.max - range.min);
}

/**
 * Keeps a node's timing legal: start on the lane, duration in range, and the
 * node's TAIL (start -> start+duration) not running off the end of the clip.
 *
 * The tail rule is what stops a node dragged to the far right from claiming an
 * animation that finishes after the scene does. Duration wins over start when
 * they conflict — shortening a drag's duration silently is more surprising than
 * stopping its rightward travel, since the duration is the thing the user is
 * NOT dragging on an x-drag.
 *
 * @param {{startSec:number, durationMs:number}} node
 * @param {{clipDur:number, range:{min:number,max:number}}} bounds
 * @returns {{startSec:number, durationMs:number}}
 */
export function clampNode(node, bounds) {
  const { clipDur, range } = bounds;
  const durationMs = clamp(node.durationMs, range.min, range.max);
  const latestStart = Math.max(0, clipDur - durationMs / 1000);
  const startSec = clamp(node.startSec, 0, latestStart);
  return { startSec, durationMs };
}

/**
 * Topmost node under a point, or null. Later entries in `nodes` win, matching
 * paint order (drawn last = on top = grabbed first).
 *
 * @param {number} px
 * @param {number} py
 * @param {Array<{x:number, y:number}>} nodes pixel positions
 * @param {number} radiusPx grab radius
 */
export function hitTestNode(px, py, nodes, radiusPx) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const dx = nodes[i].x - px;
    const dy = nodes[i].y - py;
    if (dx * dx + dy * dy <= radiusPx * radiusPx) return i;
  }
  return null;
}

/**
 * Time-axis snap for a dragged node against the other nodes' start AND end
 * times, so layers can be lined up to begin together or to begin exactly as
 * another finishes (the two arrangements that actually mean something musically).
 *
 * Same shape as snap-math.js's findSnapTargets — nearest match within
 * threshold, or null — but one-dimensional: the lane's Y is a value, not a
 * position, so snapping it would fight the user rather than help.
 *
 * @param {{startSec:number}} dragged
 * @param {Array<{startSec:number, durationMs:number}>} others
 * @param {number} thresholdSec
 * @returns {{atSec:number, delta:number}|null}
 */
export function findNodeSnaps(dragged, others, thresholdSec) {
  let best = null;
  for (const other of others) {
    const candidates = [other.startSec, other.startSec + other.durationMs / 1000];
    for (const c of candidates) {
      const dist = Math.abs(c - dragged.startSec);
      if (dist <= thresholdSec && (!best || dist < best.dist)) {
        best = { dist, atSec: c, delta: c - dragged.startSec };
      }
    }
  }
  return best ? { atSec: best.atSec, delta: best.delta } : null;
}

/**
 * Entrance progress 0..1 for a layer at a given lane time, using the same
 * easing the real renderer uses (easeOutCubic over elapsed/duration, see
 * getLayerIntroProgress in main.js) so the prototype's feel matches what
 * shipping this would actually look like.
 */
export function introProgressAt(nowSec, startSec, durationMs) {
  if (durationMs <= 0) return nowSec >= startSec ? 1 : 0;
  const elapsedMs = (nowSec - startSec) * 1000;
  const t = clamp(elapsedMs / durationMs, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}

/**
 * A layer's on-screen opacity at `nowSec`, entrance and optional exit combined.
 *
 * Exit is modelled as a SECOND timing event rather than as a property of the
 * entrance, which is what lets it be optional: `exitSec == null` means the
 * layer never leaves, which is the common case and the reason the lane stays
 * uncluttered by default.
 *
 * The exit ramp mirrors the entrance easing rather than reusing it directly —
 * an exit wants to start gently and accelerate away (easeInCubic), which is
 * the reverse of an entrance's arrive-fast-settle-slow. Using easeOutCubic for
 * both would make things leave in a way that reads as a glitch rather than a
 * decision.
 *
 * @param {number} nowSec
 * @param {{startSec:number, durationMs:number, exitSec?:number|null, exitDurationMs?:number}} layer
 * @returns {number} 0..1
 */
export function layerAlphaAt(nowSec, layer) {
  const inAlpha = introProgressAt(nowSec, layer.startSec, layer.durationMs);
  if (layer.exitSec == null) return inAlpha;

  const exitMs = layer.exitDurationMs ?? 0;
  if (nowSec <= layer.exitSec) return inAlpha;
  if (exitMs <= 0) return 0;
  const t = clamp(((nowSec - layer.exitSec) * 1000) / exitMs, 0, 1);
  const outAlpha = 1 - Math.pow(t, 3);   // easeInCubic, falling
  return Math.min(inAlpha, outAlpha);
}

/**
 * Keeps an exit from being scheduled before its own entrance has finished —
 * a layer that starts leaving before it has arrived just flickers, and there
 * is no arrangement where that is what someone meant.
 *
 * Returns the clamped exit start, or null if the layer has no exit.
 */
export function clampExit(layer, clipDur) {
  if (layer.exitSec == null) return null;
  const entranceEnds = layer.startSec + layer.durationMs / 1000;
  const exitMs = layer.exitDurationMs ?? 0;
  const latest = Math.max(entranceEnds, clipDur - exitMs / 1000);
  return clamp(layer.exitSec, entranceEnds, latest);
}
