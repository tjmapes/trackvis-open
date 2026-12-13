// Will this template be able to render itself after it is published?
//
// Publishing serialises each photo layer's image to a data URL and the server
// uploads it. Layers it cannot serialise were skipped and the publish went
// ahead anyway, with a console.warn nobody sees:
//
//   if (!pl._imgEl) continue;      // a video layer, or an image still loading
//   if (!iw || !ih) continue;      // an image that never decoded
//   catch (_) { assetFailures.push(layerId); }   // tainted canvas (no CORS)
//
// The poster is a flattened render, so it still looked right in the panel — and
// then the template applied with layers missing. Eleven of twenty-three
// published templates shipped that way: Tie Dye lost 3 of 6 layers, Fire 2 of
// 4, Graffiti 2 of 7. The layer images are not recoverable, because nothing in
// the record stores where they came from.
//
// Pure: settings and the assets about to be sent, in; the layers that would
// ship broken, out.

/**
 * Declared, visible photo layers that would have no image after publishing.
 *
 * A layer counts as covered if this publish carries an asset for it OR it
 * already references one from a previous publish.
 *
 * @param {object} settings - The settings about to be published.
 * @param {Record<string, string>} photoAssets - layerId to data URL for this publish.
 * @returns {string[]} Layer ids that would ship with nothing to draw.
 */
export function layersMissingAssets(settings, photoAssets = {}) {
  const data = settings?.photoLayersData;
  if (!data || typeof data !== 'object') return [];
  const declared = Array.isArray(settings.photoLayerIds)
    ? settings.photoLayerIds
    : Object.keys(data);
  return declared.filter((id) => {
    const layer = data[id];
    if (!layer || typeof layer !== 'object') return false;
    // An intentionally hidden layer draws nothing either way.
    if (layer.visible === false) return false;
    // A video layer carries its source in settings, not as an uploaded image.
    if (layer.bgVideoUrl) return false;
    if (Object.hasOwn(photoAssets, id)) return false;
    return !layer._templateAsset;
  });
}
