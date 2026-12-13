// The bar style itself, extracted from drawTimelineCanvas (main.js) so the
// transport's overview strip and the automation lane's zoomed strip render
// from ONE function. That's what makes "the lane matches the waveform 1:1" true
// by construction — two call sites reading the same peaks through the same
// function can't drift apart the way two copies of the same loop eventually
// would.
//
// Pure drawing: takes a CanvasRenderingContext2D and plain numbers/arrays,
// never touches window/document/localStorage itself (the ctx it's handed
// already came from a canvas element the caller owns).

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number[]} peaks normalized 0..1 peaks, left-to-right across `width`
 * @param {{width: number, height: number, accentColor: string, mutedColor?: string, selStartX?: number, selEndX?: number}} geometry
 */
export function drawPeakBars(ctx, peaks, geometry) {
  const { width, height, accentColor, mutedColor = 'rgba(22,24,29,.18)', selStartX = -1, selEndX = -1 } = geometry;
  if (!peaks.length || width <= 0) return;

  const cy = height / 2;
  const barH = Math.max(1, (height - 8) / 2);
  const step = 3;
  const barW = 2;
  const n = peaks.length;
  const count = Math.max(1, Math.floor(width / step));

  for (let i = 0; i < count; i++) {
    const x = i * step;
    const p = peaks[Math.min(n - 1, Math.floor((i / count) * n))] || 0;
    const bh = Math.max(1.5, p * barH);
    const inSel = selStartX >= 0 && x >= selStartX && x <= selEndX;
    ctx.fillStyle = inSel ? accentColor : mutedColor;
    ctx.beginPath();
    ctx.roundRect(x, cy - bh, barW, bh * 2, barW / 2);
    ctx.fill();
  }
}
