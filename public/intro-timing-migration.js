// Gives every text layer its own startSec/durationMs, replacing the single
// global introDurationMs + introOrder-position scheme every existing scene
// and template was saved under.
//
// Pure so the conversion can be proven against real saved values without a
// browser — the one property that actually matters here is that a freshly
// migrated layer animates at EXACTLY the time it already did, because this
// runs silently on every old save and template the moment it next loads.
// Nobody should see their scene shift on open.
//
// The formula mirrors the runtime's own today (main.js:3534-3536,
// :3933-3944): a layer's start offset from the shared intro epoch is
// `index * introDurationMs * 0.2`, where `index` is its position in
// introOrder. That product, converted to seconds, becomes startSec; the
// (until now global) introDurationMs becomes that one layer's own
// durationMs. Layers not present in introOrder (never staggered) default to
// index 0 — the first slot, matching how getIntroStaggerIndex already
// treats an unlisted id via Math.max(0, ...) at every call site.

/**
 * Migrates one text layer in place-shape (returns a new object; never
 * mutates `layer`). Idempotent: a layer that already has `startSec` is
 * returned unchanged, so running this again on an already-migrated save (a
 * template re-saved after this shipped) is a no-op rather than a second
 * shift.
 *
 * @param {object} layer the layer as restored so far
 * @param {string} id its layer id, e.g. 'text1'
 * @param {{introOrder: string[], introDurationMs: number}} globals the
 *   scene-level fields this used to read before per-layer timing existed
 * @returns {object}
 */
export function migrateIntroTiming(layer, id, globals) {
  if (!layer || layer.startSec != null) return layer;
  const introOrder = Array.isArray(globals?.introOrder) ? globals.introOrder : [];
  // An empty introOrder during an otherwise-real restore is a sign the
  // caller's context isn't fully formed yet (main.js:settings-snapshot.js
  // populates it from layerOrder in the SAME pass this runs in, but a scene
  // freshly constructed from nothing can call this before that population
  // finishes) — NOT a sign the layer genuinely has no stagger position.
  // Returning the layer untouched, rather than stamping a fallback index-0
  // startSec, matters because the result is idempotent: a wrong value
  // written here would never self-correct on a later, better-informed call
  // — every layer would permanently read "starts at 0," discovered live via
  // localStorage carrying startSec:0 on every layer after a boot race.
  if (introOrder.length === 0) return layer;
  const introDurationMs = globals?.introDurationMs ?? 2500;
  const index = Math.max(0, introOrder.indexOf(id));
  const startSec = (index * introDurationMs * 0.2) / 1000;
  return { ...layer, startSec, durationMs: introDurationMs };
}
