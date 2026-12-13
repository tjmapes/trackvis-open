// Pure geometry for the text layer's interaction box (the "purple box" the
// Fabric overlay draws) <-> the layer data the real renderer paints from.
// No DOM, no fabric, no imports from main.js — safe to import from both
// fabric-overlay.js (runtime) and node:test (unit tests).
//
// Same split, and the same reason, as photo-rect-math.js: this math is where
// the box and the rendered text can silently disagree, so it needs to be
// testable without a browser.

// Fabric ALWAYS rotates an object around its own center, regardless of what
// originX/Y is set to (confirmed the hard way in the prototype: a non-center
// origin makes left/top have to shift dramatically every rotation frame to
// keep the visual center fixed — nothing recomputes that, which is what sent
// a text layer "flying" the moment a rotate drag started). So every proxy
// uses originX/Y:'center' for interaction, and we convert to/from the real
// renderer's actual anchor (getLayerTextRect in main.js: layer.x/y mark the
// TOP of the text block, at its left/center/right edge depending on align —
// never the block's center) on the way in and out.
// `topInsetFrac` is how far the box's TOP sits from the layer anchor (layer.y),
// as a fraction of the box height. The anchor is the text's DRAW origin
// (fillText y, textBaseline='top'); the box hugs the glyph INK, whose top sits
// slightly ABOVE that origin (ascenders/caps poke up past it). So the box top
// is `topInsetFrac * h` above the anchor — topInsetFrac is negative. Zero
// reproduces the old behaviour (box top == anchor). A fraction, not an
// absolute px, so it stays invariant under a uniform corner-scale where h and
// the ink extent scale together — the round-trip below must hold at any scale.
export function textCenterFromLayer(layer, w, h, canvasWidth, canvasHeight, defaultAlign = 'left', topInsetFrac = 0) {
  const align = layer.align ?? defaultAlign;
  const ax = layer.x * canvasWidth;
  const ay = layer.y * canvasHeight;
  const left = align === 'center' ? ax - w / 2 : align === 'right' ? ax - w : ax;
  // Box top = ay + topInsetFrac*h; box centre = box top + h/2.
  return { x: left + w / 2, y: ay + topInsetFrac * h + h / 2 };
}

export function textLayerFromCenter(layer, centerX, centerY, w, h, canvasWidth, canvasHeight, defaultAlign = 'left', minReach = 40, topInsetFrac = 0) {
  const align = layer.align ?? defaultAlign;
  // Position guard, in two historical steps worth recording because each one
  // fixed a reported bug:
  //
  //  1. This once clamped the box's ANCHOR to [0.02, 0.98]. The anchor is the
  //     box's TOP edge (see textCenterFromLayer), so that capped how far the
  //     top could go — which a corner drag hits almost immediately when
  //     growing a tall block upward: stored y stuck at 0.02 while Fabric's box
  //     kept growing past it, so the text stopped tracking the drag and then
  //     snapped back on release (measured: 38.8px of jump at mouse-up, versus
  //     0.2px for the same drag away from the edge).
  //  2. It then clamped the box's CENTRE to the frame, which fixed that but
  //     still meant a layer could never hang off an edge by more than half.
  //
  // Now a reach rule on the BOX itself: hang off as far as you like, provided
  // `minReach` px stay on the artboard so it can always be grabbed again. The
  // guarantee is expressed in visible pixels rather than as a fraction, so it
  // holds the same way for a tiny caption and a full-bleed headline.
  const cx = centerX + clampBoxReach(centerX - w / 2, w, canvasWidth, { minReach });
  const cy = centerY + clampBoxReach(centerY - h / 2, h, canvasHeight, { minReach });
  const left = cx - w / 2;
  const ax = align === 'center' ? left + w / 2 : align === 'right' ? left + w : left;
  // Exact inverse of textCenterFromLayer's y: box top = cy - h/2, and the
  // anchor sits topInsetFrac*h BELOW the box top (topInsetFrac is negative),
  // so ay = (box top) - topInsetFrac*h.
  const ay = cy - h / 2 - topInsetFrac * h;
  return { x: ax / canvasWidth, y: ay / canvasHeight };
}

// Probe strings for the typeface's real vertical extents.
//
// Measuring the typed string directly gives a box that hugs it — but then the
// box height changes as you type ("Choice Pavilion" has no descender, so the
// box would jump the moment you add a "y"). Measuring a FIXED probe instead
// gives the same tight extents with none of the jitter: the answer depends on
// the font and size only.
export const ASCENDER_PROBE = 'Hbdfhklt';
export const DESCENDER_PROBE = 'gjpqy';

// The typeface's real ink extents, floored by the string's own.
//
// The alternative — fontBoundingBoxAscent/Descent — is the font's em box, not
// its glyphs, and for a display face the difference is most of the box.
// Measured on Quantico at 72px: em box 77 + 26 = 103px around 53px of ink, so
// the selection border sat about twice as tall as the text it was wrapping.
//
// The string's own ink is folded in as a floor so anything the probes don't
// cover — an accented capital, an unusually deep swash — still can't poke out.
export function tightTextExtents({ probeAscent, probeDescent, stringAscent, stringDescent }) {
  return {
    ascent: Math.max(probeAscent || 0, stringAscent || 0),
    descent: Math.max(probeDescent || 0, stringDescent || 0),
  };
}

// Vertical extent of a laid-out text block, given its line count, the spacing
// between lines, and the font's own ascent/descent (all in px).
//
// This is the BOX, not where the glyphs go: drawTextLayer paints line i at
// y = i * lineH with textBaseline='top', so this height never moves the text.
// It's what the selection rect wraps and what the rotation pivot (h / 2) is
// measured from.
//
// The formula used to be `lineH * lineCount`, which charges a full line-height
// to the LAST line as though another line followed it. Two consequences, both
// reported: with a tight lineHeight the box collapsed far smaller than the
// glyphs it was supposed to contain (measured at 180px/0.20x: a 36px box
// around ~165px of ink, text spilling out of the container in every
// direction), and a SINGLE-line layer's box tracked lineHeight at all — which
// is meaningless, since line height is the gap *between* lines and one line
// has no gap.
//
// Correct extent: the inter-line gaps, plus one full em box for the text
// itself. At lineCount 1 that collapses to `ascent + descent`, independent of
// lineHeight, which is the right answer.
export function textBlockHeight({ lineCount, lineH, ascent, descent }) {
  if (!lineCount) return 0;
  return (lineCount - 1) * lineH + ascent + descent;
}

// Where a center-origin box's center must move when its width is swapped from
// the layout FRAME width to the narrower INK width, so the edge the text is
// actually aligned to stays put.
//
// The hover outline hugs the glyphs, not the frame (see the note at the
// after:render handler in fabric-overlay.js), so it redraws the proxy at
// block.inkW instead of the frame width. But every proxy is originX:'center'
// — shrinking `width` alone pulls BOTH edges inward equally, moving the box
// off the text by (frameW - inkW)/2 in whichever direction the text is not
// centered.
//
// Measured live on a left-aligned layer before this existed: frame left edge
// 59.9, glyph ink starting at 65, and the drawn outline landing at 70.0 —
// shifted right by ~11px, exactly half the 22.5px the box had narrowed by.
// A right-aligned layer ("Artist") was visibly off by the same amount in the
// opposite direction. Only align:'center' was ever correct, which is why this
// read as "works on some, weird on others" rather than plainly broken.
//
// Returns the delta to ADD to the box's center x. Pure, and deliberately not
// applied to the stored layer: the frame stays authoritative for hit-testing
// and persistence, and this is undone right after the outline is drawn.
export function inkCenterOffset({ frameWidth, inkWidth, align = 'left' }) {
  if (!(frameWidth > 0) || !(inkWidth > 0)) return 0;
  const slack = frameWidth - inkWidth;
  // No slack means no correction. Returned early so the left branch below
  // can't hand back -0, which is !== 0 under assert.strictEqual and would
  // make an equality check on "no shift" fail for the wrong reason.
  if (align === 'center' || slack === 0) return 0;
  // left: keep the left edge -> center moves left by half the slack.
  // right: keep the right edge -> center moves right by half the slack.
  return align === 'right' ? slack / 2 : -slack / 2;
}

// How far a layer may hang off the artboard, as a correction to apply along
// one axis. Returns the delta needed to satisfy the rule, or 0 if already fine.
//
// Two genuinely different rules, because "keep it inside" is wrong for half
// the cases:
//
//   keepCovering — a cover/full background photo is deliberately LARGER than
//     the artboard; that oversize is exactly what makes it pannable. It must
//     never pull away from an edge, or black shows through. (Applying the
//     inside rule to it is what broke background panning: `lo < 0` is
//     permanently true for an oversized layer, so every mousemove snapped it
//     back to the edge.)
//
//   otherwise — the layer may hang off as far as it likes, provided at least
//     `minReach` px stay on the artboard so it can always be grabbed again.
//     Clamped to the layer's own size, so a layer smaller than minReach isn't
//     forced to sit fully inside.
export function clampBoxReach(lo, size, extent, { minReach = 40, keepCovering = false } = {}) {
  const hi = lo + size;
  if (keepCovering && size > extent) {
    if (lo > 0) return -lo;
    if (hi < extent) return extent - hi;
    return 0;
  }
  const reach = Math.min(minReach, size);
  if (hi < reach) return reach - hi;                 // pushed off the near edge
  if (lo > extent - reach) return (extent - reach) - lo; // pushed off the far edge
  return 0;
}

// No slider exists for wrap width (it's drag-only), so the "logical" bound is
// derived rather than copied from a UI control. Since wrapTextLine (main.js)
// drops to character-level splitting for a word that doesn't fit, ANY width is
// safe — collapsing to one letter per line is the intended Canva-style
// behavior, not something to prevent. The floor only guards the real
// degenerate case (zero/negative width).
export function clampWrapWidth(fraction) {
  // The ceiling used to be 0.96 — "never past the frame edge" — from when a
  // layer could not leave the artboard. Now that layers may bleed, a text box
  // wider than the frame is a legitimate design (a headline running off both
  // edges), and the old cap actively misbehaved: the renderer pinned the block
  // at 96% while a side-handle drag kept growing the proxy, so the box visibly
  // outran its text until release. Position is guarded by clampBoxReach; width
  // only needs a sanity bound.
  return Math.max(0.02, Math.min(4, fraction));
}

// Fabric reports `angle` in [0, 360); every rotation control in the app is a
// -180…180 slider (see ROTATE_MIN/ROTATE_MAX and clampRotation in main.js).
// Writing Fabric's raw value straight into layer.rotation left anything
// rotated past half a turn out of the UI's own range — measured live: a drag
// to 328° pinned the rotate slider at its 180° maximum, so the next touch of
// that slider snapped the text back 148°. Same normalization clampRotation
// uses, applied at the point the two conventions actually meet.
export function normalizeAngle(deg) {
  const rounded = Math.round(deg);
  return ((rounded + 180) % 360 + 360) % 360 - 180;
}

// A corner drag is a UNIFORM scale of the whole text box — font size and, when
// the box has an explicit wrap width, that width too. Scaling only the font
// was the root cause of the reported "text breaks outside the purple box"
// (confirmed live: with wrapWidth 0.345 and a 1.27x corner drag, Fabric's box
// grew to 474.6px wide while measureLayerTextBlock stayed pinned at 372.9px,
// because wrapWidth — the number that measurement is derived from — never
// moved; the real text kept re-wrapping to the OLD width inside a box that had
// already grown, then the box snapped ~50px back on release). Scaling both by
// the same ratio keeps the line breaks identical through the gesture, so the
// block scales exactly uniformly and Fabric's box and the rendered text stay
// locked together from first frame to commit.
//
// The ratio is taken from the CLAMPED font size, not raw scaleX, so when a
// drag runs into the size slider's min/max the width stops with it instead of
// continuing to grow past a font that can no longer follow.
//
// baseSize/baseWrapWidth are the gesture-START snapshot: both layer.size and
// layer.wrapWidth are rewritten on every frame of a drag, so deriving frame
// N+1 from the already-mutated frame-N value compounds geometrically.
export function cornerScaleValues({ baseSize, baseWrapWidth, scaleX, sizeMin, sizeMax }) {
  const size = Math.max(sizeMin, Math.min(sizeMax, baseSize * scaleX));
  const out = { size };
  if (baseWrapWidth && baseSize > 0) {
    out.wrapWidth = clampWrapWidth(baseWrapWidth * (size / baseSize));
  }
  return out;
}
