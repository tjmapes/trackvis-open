// The fourteen stateless waveform styles — the counterpart to wave-extra.js's
// five trailing/memory styles, split out for the same reason: these functions
// used to read `ctx`, `waveColor`, `drawWaveH` and the live audio sampler
// straight off main.js's globals, which meant nothing could draw a waveform
// except the one live scene on the one real canvas. That stopped being true
// the moment a second consumer showed up — a style picker that needs to draw
// the same fourteen shapes into nineteen small, independent thumbnail
// canvases, most of them never touching the live audio graph at all.
//
// Every function takes the same shape wave-extra.js already established:
// `ctx` plus one params object, nothing read from outside either. `band` and
// `sample` are the injected sample sources — main.js passes its live
// getFreqBand/getSample (which already fall back to a synthetic sine wave
// when nothing is playing, see main.js), and a thumbnail passes a cheap
// deterministic or time-based synthetic source with no audio graph involved.
// Geometry (bar counts, gaps) is unchanged: still wave-density.js, still
// pure, imported directly rather than duplicated.

import { waveCount, waveGap, barCountFor } from './wave-density.js';

/**
 * roundRect with a manual fallback, moved here from main.js: after this
 * split it had exactly two callers (drawBlocks, drawPills) and no reason to
 * live anywhere else. max(0) because roundRect THROWS on a negative radius,
 * and a throw here used to abort the entire frame — text layers included —
 * for a single bad waveform style. Prevented at the geometry source now
 * (wave-density.js's fitCount), kept here as a second line of defence.
 */
function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  if (ctx.roundRect) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, rad);
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/**
 * @typedef {object} WaveDrawParams
 * @property {number}   wx      Waveform centre x, canvas px.
 * @property {number}   wy      Waveform baseline y, canvas px.
 * @property {number}   totalW  Waveform width, canvas px.
 * @property {number}   drawH   Waveform height, canvas px.
 * @property {string}   color   Fill/stroke colour.
 * @property {number}   alpha   Base alpha for this frame (opacity × intro
 *                               progress in the live scene, 1 for a static
 *                               preview). Effects multiply FROM this, then
 *                               restore it — never hardcode 1.
 * @property {(idx:number, total:number) => number} band
 *   Amplitude per element, 0..1. The "how loud is this frequency" source.
 * @property {(idx:number, total:number) => number} sample
 *   Waveform value per element, roughly -1..1. The "what does this instant
 *   look like" source, for the polyline/fill styles.
 */

function drawBars(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const gap = waveGap('bars', drawH);
  const count = barCountFor('bars', totalW, drawH);
  const bw = (totalW - gap * (count - 1)) / count;
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const h = amp * drawH;
    const x = wx - totalW / 2 + i * (bw + gap);
    ctx.fillRect(x, wy - h, bw, h);
  }
}

function drawLine(ctx, { wx, wy, totalW, drawH, color, sample }) {
  const count = waveCount(200, totalW, drawH);
  ctx.beginPath();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, drawH / 50);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const amp = sample(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy + amp * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawMirror(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const gap = waveGap('mirror', drawH);
  const count = barCountFor('mirror', totalW, drawH);
  const bw = (totalW - gap * (count - 1)) / count;
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const h = amp * drawH;
    const x = wx - totalW / 2 + i * (bw + gap);
    ctx.fillRect(x, wy - h, bw, h);
    ctx.globalAlpha = alpha * 0.4;
    ctx.fillRect(x, wy, bw, h);
    ctx.globalAlpha = alpha;
  }
}

function drawDots(ctx, { wx, wy, totalW, drawH, color, band }) {
  const count = waveCount(48, totalW, drawH);
  const baseR = Math.max(4, drawH / 28);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const x = wx - totalW / 2 + (i / Math.max(1, count - 1)) * totalW;
    const y = wy - amp * drawH;
    const r = baseR + amp * baseR * 1.2;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawBlob(ctx, { wx, wy, totalW, drawH, color, alpha, sample }) {
  const count = waveCount(120, totalW, drawH);
  ctx.beginPath();
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = sample(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy + amp * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.lineTo(wx + totalW / 2, wy);
  ctx.lineTo(wx - totalW / 2, wy);
  ctx.closePath();
  ctx.globalAlpha = alpha * 0.5;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const amp = sample(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy + amp * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, drawH / 50);
  ctx.stroke();
}

function drawBlocks(ctx, { wx, wy, totalW, drawH, color, band }) {
  const gap = waveGap('blocks', drawH);
  const count = barCountFor('blocks', totalW, drawH);
  const bw = (totalW - gap * (count - 1)) / count;
  const r = Math.min(bw / 2, 10);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const h = amp * drawH;
    const x = wx - totalW / 2 + i * (bw + gap);
    roundRect(ctx, x, wy - h, bw, Math.max(2, h), r);
    ctx.fill();
  }
}

function drawFill(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const count = waveCount(120, totalW, drawH);
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy - amp * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.lineTo(wx + totalW / 2, wy);
  ctx.lineTo(wx - totalW / 2, wy);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha * 0.4;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy - amp * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, drawH / 50);
  ctx.stroke();
}

function drawPills(ctx, { wx, wy, totalW, drawH, color, band }) {
  const count = waveCount(40, totalW, drawH);
  const slot = totalW / count;
  const pillH = Math.max(6, drawH / 12);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const pw = Math.max(4, (slot - 5) * (0.3 + amp * 0.7));
    const x = wx - totalW / 2 + i * slot + (slot - pw) / 2;
    const y = wy - amp * drawH - pillH / 2;
    roundRect(ctx, x, y, pw, pillH, pillH / 2);
    ctx.fill();
  }
}

function drawSpectrum(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const gap = waveGap('spectrum', drawH);
  const count = barCountFor('spectrum', totalW, drawH);
  const bw = Math.max(2, (totalW - gap * (count - 1)) / count);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const h = amp * drawH;
    const x = wx - totalW / 2 + i * (bw + gap);
    ctx.globalAlpha = alpha * (0.45 + amp * 0.55);
    ctx.fillRect(x, wy - h, bw, h);
  }
  ctx.globalAlpha = alpha;
}

function drawSpark(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const count = waveCount(72, totalW, drawH);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, drawH / 90);
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const x = wx - totalW / 2 + (i / Math.max(1, count - 1)) * totalW;
    const h = amp * drawH;
    ctx.globalAlpha = alpha * (0.35 + amp * 0.65);
    ctx.beginPath();
    ctx.moveTo(x, wy);
    ctx.lineTo(x, wy - h);
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
}

function drawRidge(ctx, { wx, wy, totalW, drawH, color, alpha, sample }) {
  const count = waveCount(140, totalW, drawH);
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const amp = sample(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy - Math.abs(amp) * drawH;
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  for (let i = count - 1; i >= 0; i--) {
    const amp = sample(i, count);
    const x = wx - totalW / 2 + (i / (count - 1)) * totalW;
    const y = wy + Math.abs(amp) * drawH * 0.85;
    ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha * 0.35;
  ctx.fill();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, drawH / 55);
  ctx.stroke();
}

function drawOrb(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const count = waveCount(72, totalW, drawH);
  const baseR = drawH * 0.28;
  const maxExt = drawH * 0.72;
  const lw = Math.max(2, (2 * Math.PI * baseR / count) * 0.55);
  ctx.beginPath();
  ctx.arc(wx, wy, baseR, 0, Math.PI * 2);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, lw * 0.4);
  ctx.globalAlpha = alpha * 0.3;
  ctx.stroke();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    const r1 = baseR + 2;
    const r2 = baseR + amp * maxExt;
    ctx.globalAlpha = alpha * (0.4 + amp * 0.6);
    ctx.beginPath();
    ctx.moveTo(wx + Math.cos(angle) * r1, wy + Math.sin(angle) * r1);
    ctx.lineTo(wx + Math.cos(angle) * r2, wy + Math.sin(angle) * r2);
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
}

function drawSteps(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const gap = waveGap('steps', drawH);
  const count = barCountFor('steps', totalW, drawH);
  const bw = Math.max(1, (totalW - gap * (count - 1)) / count);
  const segments = 12;
  const segGap = Math.max(1, bw * 0.18);
  const segH = Math.max(1, (drawH - segGap * (segments - 1)) / segments);
  ctx.fillStyle = color;
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const lit = Math.round(amp * segments);
    const x = wx - totalW / 2 + i * (bw + gap);
    for (let s = 0; s < lit; s++) {
      const y = wy - (s + 1) * (segH + segGap) + segGap;
      const a = 0.35 + (s / segments) * 0.65;
      ctx.globalAlpha = alpha * a;
      // Plain fillRect, not roundRect — see main.js's original comment on
      // this call site: measured as a dominant per-frame cost at up to ~500
      // calls/frame, and a few px tall makes the corner radius negligible.
      ctx.fillRect(x, y, bw, segH);
    }
  }
  ctx.globalAlpha = alpha;
}

function drawComb(ctx, { wx, wy, totalW, drawH, color, alpha, band }) {
  const count = waveCount(64, totalW, drawH);
  const lw = Math.max(2, totalW / count * 0.55);
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const amp = band(i, count);
    const x = wx - totalW / 2 + (i / Math.max(1, count - 1)) * totalW;
    const h = amp * drawH;
    const up = i % 2 === 0;
    ctx.globalAlpha = alpha * (0.4 + amp * 0.6);
    ctx.beginPath();
    ctx.moveTo(x, wy);
    ctx.lineTo(x, up ? wy - h : wy + h);
    ctx.stroke();
  }
  ctx.globalAlpha = alpha;
}

/** style id -> draw function, same shape as the old WAVE_DRAW table. */
export const WAVE_STYLES = {
  bars: drawBars, blocks: drawBlocks, line: drawLine, fill: drawFill, mirror: drawMirror,
  dots: drawDots, pills: drawPills, blob: drawBlob, spectrum: drawSpectrum, spark: drawSpark,
  ridge: drawRidge, orb: drawOrb, steps: drawSteps, comb: drawComb,
};

/**
 * Which of the fourteen stateless styles get the taller height band —
 * mirrors CENTRED_EXTRA_STYLES's role for the five trailing styles in
 * wave-extra.js, kept separate because these two style sets are otherwise
 * unrelated modules.
 */
export const TALL_STYLES = new Set(['mirror', 'ridge', 'orb', 'comb']);
