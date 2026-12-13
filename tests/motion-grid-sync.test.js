import { test } from 'node:test';
import assert from 'node:assert/strict';
import { optionsSignature, gridIsCurrent } from '../public/motion-grid-sync.js';

const OPTS = [{ value: 'off', label: 'Off' }, { value: 'pulse', label: 'Pulse' }];

test('signature is stable across calls with equal options', () => {
  assert.equal(optionsSignature(OPTS), optionsSignature([...OPTS]));
});

// Labels are display copy. Rewording one must not throw away every card and
// re-inline every icon.
test('a label change does not change the signature', () => {
  const reworded = [{ value: 'off', label: 'None' }, { value: 'pulse', label: 'Pulsing' }];
  assert.equal(optionsSignature(reworded), optionsSignature(OPTS));
});

test('different values, order, or count change the signature', () => {
  assert.notEqual(optionsSignature([{ value: 'off' }, { value: 'drift' }]), optionsSignature(OPTS));
  assert.notEqual(optionsSignature([...OPTS].reverse()), optionsSignature(OPTS));
  assert.notEqual(optionsSignature([{ value: 'off' }]), optionsSignature(OPTS));
});

test('a matching grid is current — highlight only', () => {
  assert.equal(gridIsCurrent(optionsSignature(OPTS), 2, OPTS), true);
});

test('a changed option set forces a rebuild', () => {
  assert.equal(gridIsCurrent(optionsSignature(OPTS), 2, [{ value: 'off' }, { value: 'drift' }]), false);
});

// The signature lives on the container. If something empties the grid without
// clearing it, trusting the signature alone would leave the grid blank forever.
test('a grid emptied behind our back rebuilds despite a matching signature', () => {
  assert.equal(gridIsCurrent(optionsSignature(OPTS), 0, OPTS), false);
  assert.equal(gridIsCurrent(optionsSignature(OPTS), 1, OPTS), false);
});

test('a never-rendered grid always rebuilds', () => {
  assert.equal(gridIsCurrent(undefined, 0, OPTS), false);
  assert.equal(gridIsCurrent('', 2, OPTS), false);
});

test('empty or malformed options never report current', () => {
  assert.equal(gridIsCurrent('x', 0, []), false);
  assert.equal(gridIsCurrent('x', 0, null), false);
  assert.equal(optionsSignature(null), '');
  assert.equal(optionsSignature([{ nope: 1 }]), '');
});
