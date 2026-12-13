import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeFloatingToolbars, centreWithin } from '../public/floating-toolbar-math.js';

// A 9:16-ish artboard with the bands .stage-wrap actually reserves, so the
// numbers here mean something rather than being round test fictions.
const ARTBOARD = { width: 360, height: 640 };
const MARGIN = { top: 72, bottom: 56 };
const PRIMARY = { width: 300, height: 44 };
const SECONDARY = { width: 140, height: 30 };

const place = (rect, over = {}) => placeFloatingToolbars({
  rect, artboard: ARTBOARD, margin: MARGIN,
  primary: PRIMARY, secondary: SECONDARY, ...over,
});

test('centreWithin keeps a bar on stage at both edges', () => {
  // Hugging the left edge: pushed right until its leading edge is on stage.
  assert.equal(centreWithin(0, 300, 0, 360), 150);
  // Hugging the right edge: pushed left by the same rule.
  assert.equal(centreWithin(360, 300, 0, 360), 210);
  // Comfortably inside: left exactly where it was asked to go.
  assert.equal(centreWithin(180, 100, 0, 360), 180);
});

test('centreWithin centres a bar too wide to fit rather than jamming an edge', () => {
  assert.equal(centreWithin(20, 500, 0, 360), 180);
  assert.equal(centreWithin(340, 500, 0, 360), 180);
});

test('centreWithin can use room outside the artboard when given wider bounds', () => {
  // The regression this exists to stop: a verb bar carrying every verb is
  // wider than a portrait artboard, so clamping it to the artboard forced an
  // overflow scroll that hid Fit/Fill entirely. A portrait artboard has
  // hundreds of px of unused stage either side; the bar is allowed to use it.
  const wide = centreWithin(180, 520, -300, 660);
  assert.equal(wide, 180, 'a bar wider than the artboard still centres on it');
  // And it is genuinely allowed past the artboard edges.
  assert.ok(wide - 520 / 2 < 0, 'bar may extend left of the artboard');
  assert.ok(wide + 520 / 2 > 360, 'bar may extend right of the artboard');
});

test('primary bar sits in the top margin band, never over the artboard', () => {
  // Object dead centre — the case where a naive "float above the object"
  // would put the bar squarely over the artwork.
  const { primary } = place({ left: 130, top: 300, width: 100, height: 40 });
  assert.ok(primary.top < 0, 'primary must be above the artboard top edge');
  assert.ok(primary.top + PRIMARY.height <= 0, 'primary must not overlap the artboard');
});

test('primary bar stays inside the reserved band even when the band is shallow', () => {
  // Band shallower than the bar: it gives up height rather than escaping the
  // stage, so it can still be seen and clicked.
  const { primary } = place({ left: 130, top: 300, width: 100, height: 40 }, {
    margin: { top: 20, bottom: 56 },
  });
  assert.ok(primary.top >= -20, 'primary must not escape above the stage');
});

test('primary bar stays centred on the artboard whatever is selected', () => {
  // The regression this pins: it used to centre on the SELECTION, so picking
  // a small layer near an edge dragged the whole bar out there with it and
  // the bar jumped sideways on every selection change.
  const left = place({ left: 0, top: 300, width: 80, height: 40 }).primary.left;
  const right = place({ left: 280, top: 300, width: 80, height: 40 }).primary.left;
  assert.equal(left, right, 'primary must not move with the selection');
  assert.equal(left, ARTBOARD.width / 2, 'primary sits on the artboard centre');
});

test('secondary pill still tracks the selection horizontally', () => {
  // Only the primary bar is pinned; the pill is the part that stays attached
  // to the object, so this must NOT have changed with it.
  const left = place({ left: 0, top: 300, width: 80, height: 40 }).secondary.left;
  const right = place({ left: 280, top: 300, width: 80, height: 40 }).secondary.left;
  assert.ok(right > left, 'secondary should follow the object across the artboard');
});

test('primary bar height does not change with the selection', () => {
  const high = place({ left: 130, top: 0, width: 100, height: 40 }).primary.top;
  const low = place({ left: 130, top: 600, width: 100, height: 40 }).primary.top;
  assert.equal(high, low, 'primary is anchored to the band, not to the object');
});

test('secondary pill follows the object down the artboard', () => {
  const high = place({ left: 130, top: 100, width: 100, height: 40 }).secondary.top;
  const low = place({ left: 130, top: 400, width: 100, height: 40 }).secondary.top;
  assert.ok(low > high, 'secondary should ride with the selection');
  assert.equal(high, 100 + 40 + 12, 'secondary sits one gap below the object');
});

test('secondary pill clears the rotate handle hanging below the object', () => {
  // The handle sits on a stem 40px below the box, so a pill placed one gap
  // under the box lands on top of it and the handle becomes ungrabbable.
  const plain = place({ left: 130, top: 200, width: 100, height: 40 });
  const withHandle = place({ left: 130, top: 200, width: 100, height: 40 }, { clearance: 50 });
  assert.equal(withHandle.secondary.top - plain.secondary.top, 50);
  assert.ok(withHandle.secondary.top > 200 + 40 + 50, 'pill sits below the handle');
});

test('clearance still yields to the bottom band clamp', () => {
  // Clearance must not be able to push the pill off the stage — the clamp
  // still wins for an object near the floor.
  const { secondary } = place({ left: 130, top: 620, width: 100, height: 40 }, { clearance: 50 });
  assert.equal(secondary.top, ARTBOARD.height + MARGIN.bottom - SECONDARY.height - 4);
});

test('secondary pill is clamped into the bottom band for a layer at the floor', () => {
  const { secondary } = place({ left: 130, top: 620, width: 100, height: 40 });
  const maxTop = ARTBOARD.height + MARGIN.bottom - SECONDARY.height - 4;
  assert.equal(secondary.top, maxTop);
  assert.ok(secondary.top < ARTBOARD.height + MARGIN.bottom,
    'secondary must stay on stage');
});

test('secondary pill cannot ride above the artboard into the primary bar', () => {
  // Layers can hang off the top of the frame — the overlay deliberately
  // extends past the artboard so handles stay reachable — so a negative
  // rect.top is a real state, not a fabricated one.
  const { secondary, primary } = place({ left: 130, top: -200, width: 100, height: 40 });
  assert.ok(secondary.top >= 0, 'secondary must not leave the artboard upward');
  assert.ok(secondary.top > primary.top, 'the two bars must not collide');
});

test('a selection wider than the artboard still yields on-stage bars', () => {
  const { primary, secondary } = place({ left: -50, top: 300, width: 460, height: 40 });
  assert.ok(primary.left - PRIMARY.width / 2 >= 0);
  assert.ok(primary.left + PRIMARY.width / 2 <= ARTBOARD.width);
  assert.ok(secondary.left - SECONDARY.width / 2 >= 0);
  assert.ok(secondary.left + SECONDARY.width / 2 <= ARTBOARD.width);
});

test('explicit bounds let a full-width verb bar stay unclipped', () => {
  // The live regression: every verb present makes the bar ~520px against a
  // 360px artboard. Confined to the artboard it scrolled and hid verbs;
  // given the stage's real bounds it fits whole.
  const wideBar = { width: 520, height: 44 };
  const { primary } = place({ left: 130, top: 300, width: 100, height: 40 }, {
    primary: wideBar,
    bounds: { left: -300, right: 660 },
  });
  assert.ok(primary.left - wideBar.width / 2 >= -300, 'bar stays within the stage');
  assert.ok(primary.left + wideBar.width / 2 <= 660, 'bar stays within the stage');
});

test('bounds default to the artboard when not supplied', () => {
  const withDefault = place({ left: 0, top: 300, width: 80, height: 40 }).primary.left;
  const explicit = place({ left: 0, top: 300, width: 80, height: 40 }, {
    bounds: { left: 0, right: ARTBOARD.width },
  }).primary.left;
  assert.equal(withDefault, explicit);
});
