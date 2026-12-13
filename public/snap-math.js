// Object-to-object drag snapping. Pure on purpose, same reasoning as
// alignment-math.js: "does dragging near another object's edge snap to it"
// is an arithmetic question, not a browser question.
//
// Every rect is an axis-aligned bounding box in a shared pixel space:
// { left, top, width, height }. This is additive to the artboard-relative
// centre/edge snap fabric-overlay.js already does in its `object:moving`
// handler — this module only ever compares the moving object against OTHER
// objects, never the artboard.

/**
 * The three snap lines a rect offers on one axis: its two edges and its
 * centre. Shared logic for both x and y so the two axes can't drift apart.
 */
function linesFor(left, size) {
  return [left, left + size / 2, left + size];
}

/**
 * Closest snap on one axis between the moving rect's own three lines
 * (leading edge, centre, trailing edge) and every other rect's three lines,
 * within threshold. Returns `{ guideAt, delta }` for the best match, or null
 * if nothing is close enough.
 */
function snapAxis(movingLeft, movingSize, otherRects, axisLeft, axisSize, thresholdPx) {
  const movingLines = linesFor(movingLeft, movingSize);
  let best = null;

  for (const other of otherRects) {
    const otherLines = linesFor(axisLeft(other), axisSize(other));
    for (const otherLine of otherLines) {
      for (const movingLine of movingLines) {
        const dist = Math.abs(otherLine - movingLine);
        if (dist <= thresholdPx && (!best || dist < best.dist)) {
          best = { dist, guideAt: otherLine, delta: otherLine - movingLine };
        }
      }
    }
  }

  return best ? { guideAt: best.guideAt, delta: best.delta } : null;
}

/**
 * @param {{left:number, top:number, width:number, height:number}} movingRect
 * @param {Array<{left:number, top:number, width:number, height:number}>} otherRects
 * @param {number} thresholdPx
 * @returns {{x: {guideAt:number, delta:number}|null, y: {guideAt:number, delta:number}|null}}
 */
export function findSnapTargets(movingRect, otherRects, thresholdPx) {
  return {
    x: snapAxis(movingRect.left, movingRect.width, otherRects, r => r.left, r => r.width, thresholdPx),
    y: snapAxis(movingRect.top, movingRect.height, otherRects, r => r.top, r => r.height, thresholdPx),
  };
}

/**
 * Shift-drag axis lock (Figma/Illustrator-style): once a drag has moved
 * further on one axis than the other, snap the OTHER axis back to where the
 * drag started, so the object travels in a straight horizontal or vertical
 * line for the rest of the gesture. Whichever axis is currently dominant is
 * left untouched — a caller applying this after its own snap logic won't
 * undo a legitimate snap on the free axis, only cancel one on the locked
 * axis.
 *
 * @param {{left:number, top:number}} start Position when the drag began.
 * @param {{left:number, top:number}} current Position this frame.
 * @returns {{left:number, top:number}}
 */
export function constrainToAxis(start, current) {
  const dx = Math.abs(current.left - start.left);
  const dy = Math.abs(current.top - start.top);
  if (dx >= dy) return { left: current.left, top: start.top };
  return { left: start.left, top: current.top };
}
