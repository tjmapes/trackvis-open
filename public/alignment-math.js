// Multi-select alignment and distribution. Pure on purpose: numbers in,
// numbers out. No DOM, no Fabric — so "does align-left actually line up the
// left edges" is an arithmetic question node --test can answer directly,
// instead of a screenshot-and-squint question.
//
// Every rect is an already-resolved axis-aligned bounding box in a shared
// pixel space: { left, top, width, height }. Callers get this straight from
// Fabric's own `proxy.getBoundingRect()`, which already accounts for
// rotation — this module never has to touch angle.

/**
 * Target { left, top } per input rect for a one-shot align operation. The
 * target line is derived from the OVERALL bounding box of the whole
 * selection (min-left, centre, max-right, etc.), matching Figma/Canva: the
 * group's own extent is the ruler, not any one member.
 *
 * @param {Array<{left:number, top:number, width:number, height:number}>} rects
 * @param {'align-left'|'align-h-center'|'align-right'|'align-top'|'align-v-center'|'align-bottom'} op
 * @returns {Array<{left:number, top:number}>}
 */
export function computeAlignedRects(rects, op) {
  if (rects.length === 0) return [];

  const minLeft = Math.min(...rects.map(r => r.left));
  const maxRight = Math.max(...rects.map(r => r.left + r.width));
  const minTop = Math.min(...rects.map(r => r.top));
  const maxBottom = Math.max(...rects.map(r => r.top + r.height));
  const hCentre = (minLeft + maxRight) / 2;
  const vCentre = (minTop + maxBottom) / 2;

  return rects.map(r => {
    switch (op) {
      case 'align-left':
        return { left: minLeft, top: r.top };
      case 'align-h-center':
        return { left: hCentre - r.width / 2, top: r.top };
      case 'align-right':
        return { left: maxRight - r.width, top: r.top };
      case 'align-top':
        return { left: r.left, top: minTop };
      case 'align-v-center':
        return { left: r.left, top: vCentre - r.height / 2 };
      case 'align-bottom':
        return { left: r.left, top: maxBottom - r.height };
      default:
        return { left: r.left, top: r.top };
    }
  });
}

/**
 * Target { left, top } per input rect for even distribution along one axis.
 * The first and last members (by centre, along the axis) are left in place —
 * they define the span being distributed into — and everything between them
 * is re-spaced so the GAPS between consecutive rects are equal. Requires at
 * least 3 rects to mean anything; fewer than 3 returns positions unchanged.
 *
 * @param {Array<{left:number, top:number, width:number, height:number}>} rects
 * @param {'h'|'v'} axis
 * @returns {Array<{left:number, top:number}>}
 */
export function computeDistributedRects(rects, axis) {
  if (rects.length < 3) return rects.map(r => ({ left: r.left, top: r.top }));

  const size = r => (axis === 'h' ? r.width : r.height);
  const pos = r => (axis === 'h' ? r.left : r.top);

  const order = rects
    .map((r, i) => ({ i, centre: pos(r) + size(r) / 2 }))
    .sort((a, b) => a.centre - b.centre);

  const first = rects[order[0].i];
  const last = rects[order[order.length - 1].i];
  const span = pos(last) + size(last) / 2 - (pos(first) + size(first) / 2);
  const totalSize = order.reduce((sum, o) => sum + size(rects[o.i]), 0);
  const gapCount = order.length - 1;
  // span is centre-to-centre; convert to edge-to-edge before dividing by the
  // gap count: subtract half of first's and half of last's size (the part of
  // the span already consumed by the two fixed end rects), then the rest of
  // the middle rects' sizes, leaving pure gap to split evenly.
  const edgeSpan = span - size(first) / 2 - size(last) / 2;
  const middleSize = totalSize - size(first) - size(last);
  const evenGap = gapCount > 0 ? (edgeSpan - middleSize) / gapCount : 0;

  const targets = new Array(rects.length);
  targets[order[0].i] = { left: rects[order[0].i].left, top: rects[order[0].i].top };
  targets[order[order.length - 1].i] = { left: last.left, top: last.top };

  let cursor = pos(first) + size(first);
  for (let k = 1; k < order.length - 1; k++) {
    cursor += evenGap;
    const r = rects[order[k].i];
    targets[order[k].i] = axis === 'h'
      ? { left: cursor, top: r.top }
      : { left: r.left, top: cursor };
    cursor += size(r);
  }

  return targets;
}
