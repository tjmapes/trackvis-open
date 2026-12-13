// The scene you had before you applied a template.
//
// The in-memory undo stack already covers applying a template WITHIN a
// session, and covers it well — layers, media and ratio all come back. What it
// cannot do is survive a reload: the stack lives in memory, while the apply
// calls saveSettings immediately, so a refresh leaves the new scene persisted
// and the old one gone with no copy anywhere.
//
// That is the gap this closes, and it is deliberately NOT a second undo stack.
// One slot, overwritten by the next apply, offered explicitly in the panel.
// A user who reloads and wants their scene back needs one obvious way to ask
// for it, not a history to navigate.
//
// Storage is injected rather than reached for, so every rule here is testable
// without a browser — which matters, because the failure mode is silent: a
// restore point that fails to write is indistinguishable from one that was
// never needed until the day someone needs it.

export const RESTORE_KEY = 'tv_scene_before_template';
export const RESTORE_VERSION = 1;

/**
 * Cap on a stored restore point.
 *
 * localStorage is typically ~5MB for the WHOLE origin, and this app already
 * keeps the live scene there. Taking half the budget for a backup would risk
 * the thing being backed up, so a scene above this is skipped rather than
 * saved — with the caller told, so it can decline to promise a restore it
 * cannot honour.
 */
export const MAX_BYTES = 1_500_000;

/** UTF-16-ish byte estimate. localStorage quota is counted in characters in
 *  every engine that matters, so length is the honest measure here. */
export function byteSize(json) {
  return typeof json === 'string' ? json.length : 0;
}

export function makeRestorePoint(settings, { label = null, now = Date.now() } = {}) {
  return { v: RESTORE_VERSION, savedAt: now, label, settings };
}

/**
 * A record is only usable if it is this version AND actually carries settings.
 * A truncated or half-written entry must read as "no restore point" rather
 * than being handed to applySettings, which would apply a partial scene over
 * a working one — worse than not restoring at all.
 */
export function isValidRestorePoint(rec) {
  return !!rec
    && rec.v === RESTORE_VERSION
    && !!rec.settings
    && typeof rec.settings === 'object'
    && Array.isArray(rec.settings.layerIds);
}

/**
 * Write a restore point.
 * @returns {{ok: boolean, reason?: string}} — never throws; a failed backup
 *   must not take down the apply it was protecting.
 */
export function saveRestorePoint(storage, rec) {
  if (!storage) return { ok: false, reason: 'no-storage' };
  let json;
  try {
    json = JSON.stringify(rec);
  } catch {
    return { ok: false, reason: 'unserialisable' };
  }
  if (byteSize(json) > MAX_BYTES) return { ok: false, reason: 'too-large' };
  try {
    storage.setItem(RESTORE_KEY, json);
    return { ok: true };
  } catch {
    // Quota, private mode, disabled storage. All mean the same thing to the
    // caller: do not promise a restore.
    return { ok: false, reason: 'write-failed' };
  }
}

/** @returns {object|null} the record, or null if absent/corrupt/stale-version. */
export function loadRestorePoint(storage) {
  if (!storage) return null;
  let raw;
  try {
    raw = storage.getItem(RESTORE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const rec = JSON.parse(raw);
    return isValidRestorePoint(rec) ? rec : null;
  } catch {
    return null;
  }
}

export function clearRestorePoint(storage) {
  try {
    storage?.removeItem(RESTORE_KEY);
  } catch { /* nothing to do, and nothing worth failing over */ }
}

/**
 * Label for the restore control.
 *
 * Names the template that REPLACED the scene, not the scene itself — a scene
 * has no name, but "before Fire" is something the user watched happen.
 */
export function describeRestorePoint(rec, now = Date.now()) {
  if (!isValidRestorePoint(rec)) return null;
  // Deliberately not "Restore scene from before 'Fire' · 4 min ago". There is
  // one slot, so naming the template it precedes and timestamping it implied a
  // history to pick from. The offer is binary: put the previous scene back.
  return 'Restore last scene';
}
