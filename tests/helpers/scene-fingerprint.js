// A fingerprint of everything a template is supposed to fully determine.
//
// Extracted from template-determinism.spec.js so the reload-stability sweep
// compares the SAME shape. Two sweeps that fingerprint scenes differently can
// disagree about whether a scene changed, which defeats the point of both.
//
// Runs inside the page (passed to page.evaluate), so it must be a
// self-contained function body with no imports of its own.

/**
 * Layer media is fingerprinted by its DECODED PIXELS, not by `_imgEl.src`.
 *
 * A reload restores an image from the session cache as a `blob:` URL, so the
 * same picture legitimately has a different src before and after — comparing
 * srcs reports a change on every reload and proves nothing. Hashing a
 * downscaled draw of the actual bitmap answers the real question ("is the same
 * picture on screen") regardless of how it got there, and still catches a
 * genuinely different image.
 */
export function fingerprintFn() {
  const tv = window.__tvApp;
  const r3 = (n) => (typeof n === 'number' ? Number(n.toFixed(3)) : n ?? null);
  const file = (u) => (u || '').split('/').pop().split('?')[0] || null;

  // 16x16 average-per-cell, as an ARRAY of 0-255 values — not a string.
  //
  // Quantising to a string and comparing for equality cannot work here. The
  // applied copy is decoded from the asset and the restored one from a
  // re-encoded session-cache blob, so per-cell averages drift by a step or
  // two. At any bucket size some cells sit on a boundary and flip, and 34 of
  // 38 templates reported a phantom "image changed" while the long identical
  // runs either side of the drift showed it was plainly the same picture.
  //
  // So the tolerance belongs in the COMPARISON (see imagesDiffer), not in the
  // quantisation: keep full resolution here, and let the comparator decide
  // that a mean drift of a step or two is the same image.
  const pixelHash = (el) => {
    if (!el) return null;
    try {
      const w = el.naturalWidth || el.videoWidth || el.width;
      if (!w) return null;
      const c = document.createElement('canvas');
      c.width = 16; c.height = 16;
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(el, 0, 0, 16, 16);
      const d = cx.getImageData(0, 0, 16, 16).data;
      const out = [];
      for (let i = 0; i < d.length; i += 4) {
        out.push(((d[i] + d[i + 1] + d[i + 2]) / 3) | 0);
      }
      return out;
    } catch (_) {
      // A cross-origin image without CORS taints the canvas. Fall back to the
      // filename rather than dropping the layer from the fingerprint.
      return `tainted:${file(el.src)}`;
    }
  };

  const photo = (tv.photoLayerIds || []).map((id) => {
    const l = tv.photoLayers?.[id] || {};
    const f = l.frame || {};
    return {
      id,
      frame: f.w == null ? null : [r3(f.x), r3(f.y), r3(f.w), r3(f.h)],
      img: pixelHash(l._imgEl),
      video: file(l.bgVideoUrl),
      icon: l.iconFile ?? null,
      iconColor: l.iconColor ?? null,
      visible: l.visible !== false,
      opacity: r3(l.opacity),
      maskShape: l.maskShape ?? null,
      fx: l.fx?.effect ?? null,
      motion: l.motion ?? l.imgMotion ?? null,
    };
  });

  const text = (tv.layerIds || []).map((id) => {
    const t = tv.textLayers?.[id] || {};
    return { id, text: t.text ?? null, visible: t.visible !== false, fx: t.fx?.effect ?? null };
  });

  const image = (tv.imageLayerIds || []).map((id) => {
    const l = tv.imageLayers?.[id] || {};
    return { id, img: pixelHash(l.imgEl), visible: l.visible !== false, shape: l.shape ?? null };
  });

  return {
    photo, text, image,
    layerOrder: [...(tv.layerOrder || [])],
    ratio: tv.currentRatio ?? null,
    bgColor: tv.bgColor ?? null,
  };
}

/**
 * Are two pixel fingerprints different PICTURES?
 *
 * Mean absolute difference per cell, on a 0-255 scale. Re-encoding the same
 * image drifts cells by a step or two; a different picture moves the mean by
 * tens. 12 is comfortably between the two and far from either.
 */
const IMG_TOLERANCE = 12;
function imagesDiffer(a, b) {
  if (a == null || b == null) return a !== b;            // present vs absent IS a difference
  if (typeof a === 'string' || typeof b === 'string') return a !== b;  // tainted: filename
  if (a.length !== b.length) return true;
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length > IMG_TOLERANCE;
}

/** Compare, treating `img` fields with tolerance and everything else exactly. */
function valueDiffers(key, a, b) {
  if (key === 'img') return imagesDiffer(a, b);
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return true;
    return a.some((el, i) => valueDiffers(key, el, b[i]));
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].some((k) => valueDiffers(k, a[k], b[k]));
  }
  return JSON.stringify(a) !== JSON.stringify(b);
}

/** Name the fields that differ, rather than dumping two blobs of JSON. */
export function diffFingerprints(a, b, labelA = 'before', labelB = 'after') {
  const diffs = [];
  // Pixel arrays are 256 numbers; print a summary, not the array.
  const show = (v) => JSON.stringify(v, (k, val) => (k === 'img' && Array.isArray(val)
    ? `<${val.length}px>` : val)).slice(0, 500);
  for (const key of Object.keys(a)) {
    if (valueDiffers(key, a[key], b[key])) {
      diffs.push(`${key}:\n      ${labelA} ${show(a[key])}\n      ${labelB} ${show(b[key])}`);
    }
  }
  return diffs;
}
