// A linear undo/redo stack. Pure: no DOM, no timers, no knowledge of what a
// "snapshot" actually contains — the caller decides that and this module just
// manages the two arrays.
//
// `commit(previousSnapshot)` records the state to go BACK to, not the state
// just entered — the caller always knows the new state already (it just built
// it), what it needs recorded is what undo should restore. Any commit after
// an undo clears the redo stack, same as every editor with this feature.

export const UNDO_MAX_STEPS = 50;

export function createUndoStack(maxSteps = UNDO_MAX_STEPS) {
  let past = [];
  let future = [];
  return {
    commit(previousSnapshot) {
      past.push(previousSnapshot);
      if (past.length > maxSteps) past.shift();
      future = [];
    },
    /** @returns the snapshot to restore, or null if there is nothing to undo. */
    undo(currentSnapshot) {
      if (past.length === 0) return null;
      const target = past.pop();
      future.push(currentSnapshot);
      return target;
    },
    /** @returns the snapshot to restore, or null if there is nothing to redo. */
    redo(currentSnapshot) {
      if (future.length === 0) return null;
      const target = future.pop();
      past.push(currentSnapshot);
      return target;
    },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    clear() { past = []; future = []; },
  };
}
