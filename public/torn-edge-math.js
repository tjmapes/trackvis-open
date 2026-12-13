// Pure geometry + seeded RNG for the "torn edges" photo effect — the jittered
// clip path that makes a photo layer read as torn paper. No DOM, no canvas:
// buildTornEdgePoints returns a flat list of [x, y] points; clipTornPath /
// strokeTornEdge in main.js feed them to a 2D context.
//
// Pure on purpose, same reasoning as snap-math.js: "is the torn shape stable
// for a given size + frame seed, and does every point stay inside its jitter
// bound" is an arithmetic question, not a browser one. A brand-new random
// shape every frame reads as flat noise rather than fluttering paper, so the
// seed determinism here is load-bearing.

// Default flutter rate (reseeds per second) while the clip animates, and the
// ceiling the per-layer `tornEdgeSpeed` slider allows. 6 stays the default for
// anyone who already applied the effect; the max caps it well short of "every
// frame is new noise".
export const TORN_EDGE_FLUTTER_FPS_DEFAULT = 6;
export const TORN_EDGE_SPEED_MAX = 20;

// Linear congruential generator (Numerical Recipes constants). Returns a
// zero-arg function producing floats in [0, 1), deterministic for a given seed.
export function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// The torn outline for a w×h box at (x, y): four edges, 29 points each, every
// point pushed off the true edge by up to ~2.8% of the shorter side. frameSeed
// advances while the clip plays to make the paper flutter; 0 is the static
// shape. Points run clockwise from the top-left and are not closed (the caller
// closes the path).
export function buildTornEdgePoints(x, y, w, h, frameSeed = 0) {
  const rand = seededRand((w * 73856093) ^ (h * 19349663) ^ (frameSeed * 2654435761) ^ 0x9e3779b9);
  const jitter = Math.min(w, h) * 0.028;
  const n = 28;
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push([x + w * (i / n), y + (rand() - 0.5) * jitter]);
  for (let i = 0; i <= n; i++) pts.push([x + w + (rand() - 0.5) * jitter, y + h * (i / n)]);
  for (let i = 0; i <= n; i++) pts.push([x + w * (1 - i / n), y + h + (rand() - 0.5) * jitter]);
  for (let i = 0; i <= n; i++) pts.push([x + (rand() - 0.5) * jitter, y + h * (1 - i / n)]);
  return pts;
}
