import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isForeignStack, isForeignFrameList } from '../public/foreign-stack.js';

// The real stack from TRACKVIS-T: a Safari extension's own rejection, every
// frame masked, nothing of ours anywhere in it.
const SAFARI_MASKED = `s@webkit-masked-url://hidden/:1:958864
r@webkit-masked-url://hidden/:1:958660
@webkit-masked-url://hidden/:1:922241
l@webkit-masked-url://hidden/:1:922456
@webkit-masked-url://hidden/:1:958814`;

const OURS = `gT@https://app.example.com/assets/index-DOz0kCh5.js:524:30575
ut@https://app.example.com/assets/index-DOz0kCh5.js:46:16619`;

const MIXED = `s@chrome-extension://abcdef/injected.js:1:100
kickRender@https://app.example.com/assets/index-DOz0kCh5.js:400:12`;

test('a fully masked Safari stack is foreign', () => {
  assert.equal(isForeignStack(SAFARI_MASKED), true);
});

test('extension schemes are foreign', () => {
  assert.equal(isForeignStack('x@chrome-extension://abc/content.js:1:1'), true);
  assert.equal(isForeignStack('x@moz-extension://abc/content.js:1:1'), true);
  assert.equal(isForeignStack('x@safari-extension://abc/content.js:1:1'), true);
  assert.equal(isForeignStack('x@edge-extension://abc/content.js:1:1'), true);
});

test('our own stack is never foreign', () => {
  assert.equal(isForeignStack(OURS), false);
});

// The conservative half, and the one worth protecting: dropping a real error is
// worse than keeping noise, so anything ambiguous stays.
test('a stack mixing extension and our code is kept', () => {
  assert.equal(isForeignStack(MIXED), false);
});

test('an absent or unreadable stack is kept', () => {
  assert.equal(isForeignStack(undefined), false);
  assert.equal(isForeignStack(''), false);
  assert.equal(isForeignStack('   '), false);
  assert.equal(isForeignStack('TypeError: undefined is not an object'), false);
  assert.equal(isForeignStack(null), false);
  assert.equal(isForeignStack({ toString: () => 'chrome-extension://x' }), false);
});

test('a localhost or app frame anywhere keeps the error', () => {
  assert.equal(isForeignStack(`x@webkit-masked-url://hidden/:1:1
y@http://localhost:5173/main.js:2:2`), false);
});

test('frame lists follow the same rule', () => {
  assert.equal(isForeignFrameList([{ filename: 'webkit-masked-url://hidden/' }]), true);
  assert.equal(isForeignFrameList([{ filename: 'chrome-extension://a/b.js' }]), true);
  assert.equal(isForeignFrameList([
    { filename: 'chrome-extension://a/b.js' },
    { filename: 'https://app.example.com/assets/index.js' },
  ]), false);
  assert.equal(isForeignFrameList([]), false);
  assert.equal(isForeignFrameList(undefined), false);
  assert.equal(isForeignFrameList([{}]), false);
});

// ── Neutral frames ───────────────────────────────────────────────────────────
//
// The real payload from PostHog, 2026-09-10: a Safari extension's rejection
// with 11 masked frames and one `[native code]` (Promise internals). Requiring
// every frame to look foreign meant that single frame kept the event, so BOTH
// filters — Sentry's and PostHog's — had been doing nothing since they shipped.
const REAL_SAFARI_FRAMES = [
  { filename: 'webkit-masked-url://hidden/', function: 's' },
  { filename: 'webkit-masked-url://hidden/', function: 'r' },
  { filename: 'webkit-masked-url://hidden/' },
  { filename: 'webkit-masked-url://hidden/', function: 'l' },
  { filename: 'webkit-masked-url://hidden/' },
  { filename: '[native code]' },
  { filename: 'webkit-masked-url://hidden/' },
  { filename: 'webkit-masked-url://hidden/', function: 's' },
  { filename: 'webkit-masked-url://hidden/', function: 'r' },
  { filename: 'webkit-masked-url://hidden/' },
  { filename: 'webkit-masked-url://hidden/', function: 'l' },
  { filename: 'webkit-masked-url://hidden/' },
];

test('a [native code] frame does not rescue an extension stack', () => {
  assert.equal(isForeignFrameList(REAL_SAFARI_FRAMES), true);
});

test('other unattributable frames are ignored the same way', () => {
  assert.equal(isForeignFrameList([
    { filename: 'chrome-extension://abc/injected.js' },
    { filename: '<anonymous>' },
    { filename: '' },
    { filename: 'native' },
  ]), true);
});

test('one real app frame still keeps the event', () => {
  assert.equal(isForeignFrameList([
    ...REAL_SAFARI_FRAMES,
    { filename: 'https://app.example.com/assets/index-abc.js' },
  ]), false);
});

test('a stack of nothing but unattributable frames is not called foreign', () => {
  assert.equal(isForeignFrameList([{ filename: '[native code]' }, { filename: '<anonymous>' }]), false);
});

// PostHog names the field `source` after ingestion; Sentry uses `filename`.
test('either field name is read', () => {
  assert.equal(isForeignFrameList([{ source: 'webkit-masked-url://hidden/' }]), true);
  assert.equal(isForeignFrameList([{ source: 'https://app.example.com/x.js' }]), false);
});
