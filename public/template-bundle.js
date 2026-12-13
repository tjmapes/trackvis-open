// What does a template have to carry for a layer to survive leaving this device?
//
// Saving a template writes two things: the scene (small JSON, synced) and the
// layer media (bytes, uploaded to storage). Deciding WHICH media each layer
// needs is the same question restore asks — "what should this layer show?" —
// asked one step earlier, and layer-media-source.js already answers it.
//
// It was not asked that way. The save path walked the layer's fields by hand,
// once per collection, with different field names in each — so every field the
// resolver knew about and the save path did not became a bug: a proxied
// `/pexels/video` URL, a photo layer's `_imgSourceUrl`, an overlay's blob-only
// `imgUrl`. Three separate "Some layers didn't upload" failures, one cause.
//
// So: normalize an overlay layer into the shape the resolver already reads,
// ask the resolver, and translate its answer into "upload these bytes", "store
// this URL", or "nothing to store". One implementation, one set of rules.
//
// Pure. The caller does the IndexedDB read and the upload.

import { resolveLayerMedia } from './layer-media-source.js';

/**
 * An overlay (imageLayers) record in photo-layer clothing.
 *
 * The two collections describe the same idea in different words — `imgUrl` and
 * `imgDisplayName` against `_imgSourceUrl` and `_imgName`. Rather than teach
 * the resolver a second vocabulary, translate at the boundary.
 *
 * A `blob:` imgUrl deliberately becomes nothing: it is not a source, it is a
 * handle that died with the tab that made it.
 */
export function asResolvableLayer(overlay) {
  const l = overlay || {};
  const remote = [l.imgUrl, l._imgSourceUrl, l.assetUrl, l.src]
    .find(u => typeof u === 'string' && /^(https?:|data:)/i.test(u)) || null;
  return {
    _imgName: l.imgDisplayName || l._imgName || null,
    _imgSourceUrl: remote,
    _templateAsset: l._templateAsset || null,
    iconFile: l.iconFile || null,
    bgVideoUrl: null, // an overlay video is `isVideo`, handled by the caller
  };
}

/**
 * What this layer contributes to the bundle.
 *
 * @param {object} args
 * @param {object} args.layerData     a photo layer record, or asResolvableLayer(overlay)
 * @param {object|null} [args.cachedRecord]  session cache entry: { blob, name, sourceUrl }
 * @param {Blob|null} [args.liveBlob] bytes held on the live layer (_imgBlob), which
 *                                    beat the cache: they are what is on screen
 * @returns {{kind: 'blob', blob: Blob, name: string}
 *          |{kind: 'url', sourceUrl: string, name: string}
 *          |{kind: 'skip', reason: string}}
 */
export function bundleForLayer({ layerData, cachedRecord = null, liveBlob = null } = {}) {
  const l = layerData || {};
  const name = l._imgName || 'Image';

  // Bytes in hand always win. They are the picture the user is looking at,
  // and uploading them is the only thing that makes the template portable.
  if (liveBlob instanceof Blob) return { kind: 'blob', blob: liveBlob, name };

  const decision = resolveLayerMedia({ layerData: l, cachedRecord });
  switch (decision.kind) {
    // Regenerated from our own SVG library — bytes would only go stale.
    case 'icon': return { kind: 'skip', reason: 'icon' };
    // Video is never bundled; the layer's own bgVideoUrl restores it, and a
    // blob: one cannot be carried anywhere by anybody.
    case 'video': return { kind: 'skip', reason: 'video' };
    case 'cachedVideo': return { kind: 'skip', reason: 'video-local-only' };
    case 'cachedBlob':
      return { kind: 'blob', blob: decision.blob, name: decision.name || name };
    case 'templateAsset':
      return { kind: 'url', sourceUrl: decision.url, name: decision.name || name };
    case 'sourceUrl':
      return { kind: 'url', sourceUrl: decision.url, name: decision.name || name };
    default:
      return { kind: 'skip', reason: 'none' };
  }
}
