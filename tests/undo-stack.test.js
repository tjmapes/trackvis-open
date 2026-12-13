import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createUndoStack, UNDO_MAX_STEPS } from '../public/undo-stack.js';

test('undo with nothing committed returns null and changes nothing', () => {
  const s = createUndoStack();
  assert.equal(s.undo('current'), null);
  assert.equal(s.canUndo(), false);
});

test('commit then undo returns the committed (previous) snapshot', () => {
  const s = createUndoStack();
  s.commit('A');
  assert.equal(s.undo('B'), 'A');
});

test('undo then redo returns to the state undo was called from', () => {
  const s = createUndoStack();
  s.commit('A');
  s.undo('B'); // now at A, B pushed to future
  assert.equal(s.redo('A'), 'B');
});

test('a new commit after an undo clears redo', () => {
  const s = createUndoStack();
  s.commit('A');
  s.undo('B');
  assert.equal(s.canRedo(), true);
  s.commit('A'); // user made a fresh change from A
  assert.equal(s.canRedo(), false);
  assert.equal(s.redo('C'), null);
});

test('multiple undo/redo steps round-trip in order', () => {
  const s = createUndoStack();
  s.commit('A'); // committed from state A -> B
  s.commit('B'); // committed from state B -> C
  s.commit('C'); // committed from state C -> D
  assert.equal(s.undo('D'), 'C');
  assert.equal(s.undo('C'), 'B');
  assert.equal(s.undo('B'), 'A');
  assert.equal(s.undo('A'), null);
  assert.equal(s.redo('A'), 'B');
  assert.equal(s.redo('B'), 'C');
  assert.equal(s.redo('C'), 'D');
  assert.equal(s.redo('D'), null);
});

test('stack is capped at maxSteps, oldest dropped first', () => {
  const s = createUndoStack(3);
  s.commit('1'); s.commit('2'); s.commit('3'); s.commit('4'); s.commit('5');
  // Only the 3 most recent commits survive: '3', '4', '5'
  assert.equal(s.undo('current'), '5');
  assert.equal(s.undo('x'), '4');
  assert.equal(s.undo('x'), '3');
  assert.equal(s.undo('x'), null);
});

test('default cap matches UNDO_MAX_STEPS', () => {
  const s = createUndoStack();
  for (let i = 0; i < UNDO_MAX_STEPS + 10; i++) s.commit(String(i));
  let count = 0;
  let cur = 'end';
  while (true) {
    const prev = s.undo(cur);
    if (prev === null) break;
    cur = prev;
    count++;
  }
  assert.equal(count, UNDO_MAX_STEPS);
});

test('canUndo/canRedo reflect stack state accurately', () => {
  const s = createUndoStack();
  assert.equal(s.canUndo(), false);
  assert.equal(s.canRedo(), false);
  s.commit('A');
  assert.equal(s.canUndo(), true);
  assert.equal(s.canRedo(), false);
  s.undo('B');
  assert.equal(s.canUndo(), false);
  assert.equal(s.canRedo(), true);
});

test('clear() empties both stacks', () => {
  const s = createUndoStack();
  s.commit('A');
  s.undo('B');
  s.clear();
  assert.equal(s.canUndo(), false);
  assert.equal(s.canRedo(), false);
});
