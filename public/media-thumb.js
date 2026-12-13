// The little poster on a layer's media card.
//
// A filename answers "what file is this"; it does not answer "what is on
// this layer", and for video it does not even tell you it IS a video. The
// thumbnail answers both at a glance, which is the whole reason it exists —
// the media card is the one place in the panel that should be unambiguous.
//
// Painted from the live media element the layer already holds, so there is
// nothing to fetch, decode or cache: if the layer can render it, this can
// draw it.

/** Cover-fit a source into a square, matching how the card presents it. */
function coverRect(sw, sh, size) {
  if (!sw || !sh) return null;
  const scale = Math.max(size / sw, size / sh);
  const w = sw * scale;
  const h = sh * scale;
  return { x: (size - w) / 2, y: (size - h) / 2, w, h };
}

/**
 * Paint (or hide) a layer's media thumbnail.
 *
 * @param {string} layerId
 * @param {{_imgEl?: HTMLImageElement, _videoEl?: HTMLVideoElement}} layer
 */
export function syncMediaThumb(layerId, layer) {
  const canvas = document.getElementById(`${layerId}Thumb`);
  if (!canvas) return;
  const src = layer?._videoEl || layer?._imgEl || null;
  const sw = src ? (src.videoWidth || src.naturalWidth || src.width || 0) : 0;
  const sh = src ? (src.videoHeight || src.naturalHeight || src.height || 0) : 0;
  const rect = src ? coverRect(sw, sh, canvas.width) : null;
  if (!rect) { canvas.hidden = true; return; }

  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  try {
    ctx.drawImage(src, rect.x, rect.y, rect.w, rect.h);
    canvas.hidden = false;
  } catch (_) {
    // A video with no decoded frame yet throws rather than drawing nothing.
    // Staying hidden is right: an empty box reads as broken media.
    canvas.hidden = true;
  }
}

/**
 * A video's thumbnail is only as good as the frame that happened to be
 * decoded when it was drawn — which, right after load, is often none. This
 * repaints once the element reports a frame, without the caller having to
 * know whether it is dealing with a video at all.
 */
export function scheduleMediaThumb(layerId, layer) {
  syncMediaThumb(layerId, layer);
  const vid = layer?._videoEl;
  if (!vid) return;
  const repaint = () => syncMediaThumb(layerId, layer);
  if (vid.readyState >= 2) { repaint(); return; }
  vid.addEventListener('loadeddata', repaint, { once: true });
}
