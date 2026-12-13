// Is this image actually animated? Pure byte inspection, no DOM — safe to
// import from both main.js (runtime) and node:test.
//
// Why this exists: grading (contrast/saturation/warmth) snapshots a single
// frame, so it is deliberately skipped for animated media that must keep
// playing. That skip used to be decided by FILE EXTENSION — anything matching
// /\.(gif|webp)$/ was assumed animated. WebP is only *sometimes* animated, and
// Supabase serves every template photo as .webp, so in practice every template
// silently lost contrast, saturation and warmth while exposure (a separate
// overlay pass) still worked. Reported as "only EXPOSURE is applying".
//
// The container format answers the question exactly, in the first 21 bytes, so
// there is no need to guess.

const ASCII = (bytes, offset, text) => {
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
};

/**
 * True only for an animated WebP.
 *
 * Layout (RIFF):
 *   0..3   "RIFF"
 *   4..7   file size
 *   8..11  "WEBP"
 *   12..15 first chunk fourCC
 *
 * A WebP can only animate through the extended format, whose first chunk is
 * "VP8X". Byte 20 of that chunk is a flags bitfield, and bit 1 (0x02) is the
 * ANIMATION flag. A plain "VP8 " (lossy) or "VP8L" (lossless) file is a single
 * still frame by definition.
 *
 * Anything too short, or not a WebP at all, returns false — callers treat
 * "unknown" as static, which is the safe default here: a static image wrongly
 * marked animated loses grading entirely (the bug), whereas an animated one
 * wrongly marked static merely renders as a still.
 */
export function isAnimatedWebp(bytes) {
  if (!bytes || bytes.length < 21) return false;
  if (!ASCII(bytes, 0, 'RIFF')) return false;
  if (!ASCII(bytes, 8, 'WEBP')) return false;
  if (!ASCII(bytes, 12, 'VP8X')) return false; // simple format => single frame
  return (bytes[20] & 0x02) !== 0;
}

/** How many leading bytes isAnimatedWebp needs — for ranged fetches. */
export const ANIMATION_SNIFF_BYTES = 32;

/**
 * Decide animation from a URL plus optionally-sniffed header bytes.
 *
 * GIF stays "assume animated" without inspection: it is what the grading skip
 * was written for, static GIFs are vanishingly rare in this app, and being
 * wrong there costs only grading — the same trade the old code made, kept
 * deliberately rather than by accident.
 */
export function isAnimatedSource(url, headerBytes) {
  if (/\.gif(\?|$)/i.test(url || '')) return true;
  if (headerBytes) return isAnimatedWebp(headerBytes);
  return false;
}
