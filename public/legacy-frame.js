import { migrateToFrameContent } from './frame-content-math.js';

// Ten templates carry no `frame`. Their layout lives in the legacy fit fields —
// imgFit, imgInsetScale, imgFocusX/Y, imgCoverZoom — which migrateToFrameContent
// converts into one. That conversion needs the MEDIA's dimensions.
//
// It ran during applySettingsObject, while the layer still held the PREVIOUS
// template's image, so the frame came out sized for the wrong picture: Glitch
// release measured 0.78x0.25 after Space and 0.78x0.44 after Aloha, and its
// square photo drew full-bleed.
//
// Nulling the frame instead — the first attempt — was worse. Placement then
// fell back to applyLoadedImage's generic "72% of the artboard", discarding the
// template's own inset: Lighthouse specifies 0.78 and rendered at 0.72. That
// swapped a random error for a consistent one, which is not an improvement.
//
// Running the SAME migration once the right image is loaded gives the layout
// the template actually describes.

/**
 * Frame and content derived from a layer's legacy fit fields.
 *
 * @param {object} legacy - Layer record or flat settings carrying imgFit etc.
 * @param {number} canvasW
 * @param {number} canvasH
 * @param {{naturalWidth?: number, naturalHeight?: number}} img - The layer's own image.
 * @returns {{frame: object, content: object}|null} Null when it does not apply:
 *   an explicit frame wins, and legacy fields are needed to derive anything.
 */
export function legacyFrameContent(legacy, canvasW, canvasH, img) {
  if (!legacy || legacy.frame) return null;
  if (legacy.imgFit == null && legacy.imgInsetScale == null) return null;
  const mw = img?.naturalWidth;
  const mh = img?.naturalHeight;
  if (!(mw > 0) || !(mh > 0) || !(canvasW > 0) || !(canvasH > 0)) return null;
  return migrateToFrameContent(legacy, canvasW, canvasH, mw, mh);
}
