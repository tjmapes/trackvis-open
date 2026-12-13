// Downscale a loaded <img> to a data URL, capped at maxDim on its long edge.
// Pulled out of the publish-template handler, which built this same canvas
// three times (poster asset, overlay asset, logo) with the sizing math
// duplicated in each. DOM-dependent (needs a canvas), so it isn't a
// PURE_MODULES candidate — just de-duplication.
export function scaleImageToDataUrl(imgEl, { maxDim = 1200, mime = 'image/webp', quality = 0.9 } = {}) {
  const iw = imgEl.naturalWidth || imgEl.width;
  const ih = imgEl.naturalHeight || imgEl.height;
  if (!iw || !ih) return null;
  const scale = Math.min(1, maxDim / Math.max(iw, ih));
  const tmp = document.createElement('canvas');
  tmp.width = Math.round(iw * scale);
  tmp.height = Math.round(ih * scale);
  tmp.getContext('2d').drawImage(imgEl, 0, 0, tmp.width, tmp.height);
  // Throws on a tainted canvas — a cross-origin image loaded without CORS.
  return tmp.toDataURL(mime, quality);
}
