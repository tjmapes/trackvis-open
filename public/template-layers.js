// Which photo layers does a template actually contain?
//
// `photoLayerIds` is the authoritative list — it is what the editor serialises
// from the live scene. `photoLayersData` is a lookup keyed by layer id, and it
// can hold MORE ids than that list.
//
// It gets extra entries because the admin publish route creates a record for
// any layer it uploads bytes for:
//
//     if (!settings.photoLayersData[layerId]) settings.photoLayersData[layerId] = {};
//     settings.photoLayersData[layerId]._templateAsset = publicUrl;
//
// The client sends bytes for every layer it still has an image in memory for,
// including ones the designer hid or deleted before saving. So a template can
// ship records that describe no layer at all — just a `_templateAsset` and
// nothing else. Three published templates carry them today: Mount Fuji (16),
// On tour (15), Electric summer (12).
//
// That was harmless until the asset loop in applyTemplateFromCatalog iterated
// `photoLayersData` rather than `photoLayerIds`. Loading a ghost's asset calls
// applyLoadedImage, which CREATES the missing layer and registers it in
// `photoLayerIds` — so it came back at defaults: visible, opacity 1, full
// bleed. Twelve of them painted over Electric summer and the scene rendered as
// a graffiti wall that appears nowhere in the design.
//
// Pure: settings in, list of ids out. No DOM.

/**
 * The photo layer ids a template legitimately declares, in `photoLayerIds`
 * order, restricted to ids that also have data to apply.
 *
 * Falls back to every key of `photoLayersData` when `photoLayerIds` is absent:
 * templates saved before that field existed have no authoritative list, and for
 * those the lookup IS the list.
 *
 * @param {object} settings - A template's `settings` object.
 * @returns {string[]} Layer ids safe to apply.
 */
export function templatePhotoLayerIds(settings) {
  const data = settings?.photoLayersData;
  if (!data || typeof data !== 'object') return [];
  const declared = settings?.photoLayerIds;
  if (!Array.isArray(declared)) return Object.keys(data);
  return declared.filter((id) => typeof id === 'string' && Object.hasOwn(data, id));
}

/**
 * Starts every asset load at once, returning jobs in the ORDER GIVEN.
 *
 * Awaiting each load before starting the next left a 5-asset template sitting
 * idle: 1851ms serial against 465ms for the same fetches in parallel. But the
 * results cannot be applied in completion order — applying an image can
 * register its layer, so stacking would depend on which request won the race.
 * Start together, apply in order.
 *
 * The rejection handler is attached at call time, not at await time: a queued
 * promise that rejects while earlier jobs are still awaited is an unhandled
 * rejection even though something awaits it later. Failures resolve to the
 * Error so the caller decides what a missing asset means.
 *
 * @param {string[]} layerIds - Ids to load, in the order they should apply.
 * @param {object} io
 * @param {(id: string) => object} io.dataFor - Layer record for an id.
 * @param {(asset: string) => string} io.urlFor - Stored asset to fetch URL.
 * @param {(url: string) => Promise<any>} io.load - Loader (rejects on failure).
 * @returns {{layerId: string, layerData: object, assetUrl: string, pending: Promise<any>}[]}
 */
export function startTemplateAssetLoads(layerIds, { dataFor, urlFor, load }) {
  return layerIds.map((layerId) => {
    const layerData = dataFor(layerId);
    if (!layerData?._templateAsset) return null;
    const assetUrl = urlFor(layerData._templateAsset);
    return { layerId, layerData, assetUrl, pending: load(assetUrl).catch((err) => err) };
  }).filter(Boolean);
}

/**
 * Entries of `photoLayersData` that describe no declared layer.
 *
 * Only meaningful when `photoLayerIds` is present — without it there is no list
 * to be absent from, so nothing is a ghost.
 *
 * @param {object} settings - A template's `settings` object.
 * @returns {string[]} Layer ids present in the lookup but not declared.
 */
export function ghostPhotoLayerIds(settings) {
  const data = settings?.photoLayersData;
  if (!data || typeof data !== 'object') return [];
  const declared = settings?.photoLayerIds;
  if (!Array.isArray(declared)) return [];
  const keep = new Set(declared);
  return Object.keys(data).filter((id) => !keep.has(id));
}

/** Cache-buster for stored template assets. Bump to force re-fetch. */
export const TEMPLATE_ASSET_CACHE_VERSION = '2';

/**
 * Fetch URL for a stored template asset.
 *
 * Shared rather than local to main.js so speculative prefetching and the real
 * load build the SAME string. A prefetch that omitted the version param would
 * warm a URL nothing later asks for — the cache entry would be a pure waste and
 * the miss would be invisible.
 *
 * @param {string} url - Stored asset URL (or a data: URL, returned untouched).
 * @returns {string}
 */
export function templateAssetUrl(url) {
  if (!url || url.startsWith('data:')) return url;
  // Strip any version we already added before adding one. The input is not
  // always raw: applyMyTemplate writes a personal template's asset_urls entry
  // back onto the layer as `_templateAsset`, and the restore paths hand that
  // value straight back here — so blind appending produced `?v=2&v=2`, which
  // Supabase Storage answers with a 400 and the layer never loaded.
  const base = stripAssetVersion(url);
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}v=${TEMPLATE_ASSET_CACHE_VERSION}`;
}

function stripAssetVersion(url) {
  if (!url || typeof url !== 'string' || url.startsWith('data:')) return url;
  const qi = url.indexOf('?');
  if (qi === -1) return url;
  const kept = url.slice(qi + 1).split('&').filter((p) => p && !p.startsWith('v='));
  return kept.length ? `${url.slice(0, qi)}?${kept.join('&')}` : url.slice(0, qi);
}

/**
 * Do two URLs point at the same stored template asset, ignoring the `v=`
 * cache-buster that templateAssetUrl() appends?
 *
 * The session cache records the URL a layer was actually fetched from — which
 * ran through templateAssetUrl and so carries `?v=2` — while `_templateAsset`
 * is the raw stored value. A plain `!==` between them is ALWAYS true, so the
 * restore path's "cached image doesn't match its template asset" check fired
 * for every template-image layer on every reload and refetched the lot.
 */
export function sameTemplateAsset(a, b) {
  return stripAssetVersion(a) === stripAssetVersion(b);
}

/**
 * Does this layer still show the template asset it claims?
 *
 * `_templateAsset` is a CLAIM: "this layer shows the template's own picture".
 * resolveLayerMedia ranks that claim above any cached blob — deliberately, it
 * is what stopped one template's art bleeding into another's layer. But
 * nothing dropped the claim when the user replaced the picture, so on the next
 * reload the template's original image was refetched straight over the user's
 * upload. Reported as "I replaced the photo and it came back".
 *
 * Restoring is not replacing. A restore from the session cache carries no
 * source URL and must keep the claim, or every reload would strip it and the
 * template's own layers would lose their asset.
 *
 * Pure. Unit-tested in tests/template-layers.test.js.
 *
 * @param {object} args
 * @param {string|null} args.templateAsset      the layer's current claim
 * @param {string|null} args.incomingSourceUrl  where the incoming media came from
 * @param {boolean} args.hasFreshBlob           incoming media is fresh user bytes, not a cache restore
 * @returns {boolean} true when the claim is stale and must be dropped
 */
export function shouldDropTemplateAsset({ templateAsset, incomingSourceUrl, hasFreshBlob } = {}) {
  if (!templateAsset) return false;
  if (typeof incomingSourceUrl === 'string' && incomingSourceUrl) {
    return !sameTemplateAsset(incomingSourceUrl, templateAsset);
  }
  return !!hasFreshBlob;
}

/**
 * The provenance fields a layer should carry after media is applied to it.
 *
 * Two fields answer "where did this picture come from": `_imgSourceUrl` (a
 * remote URL, kept because it is what survives a cloud sync — IndexedDB does
 * not) and `_templateAsset` (the claim that this layer shows a template's own
 * asset). They have to move together, and doing it inline in applyLoadedImage
 * meant only one of them ever did.
 *
 * @param {object} args
 * @param {string|null} args.imgSourceUrl      the layer's current _imgSourceUrl
 * @param {string|null} args.templateAsset     the layer's current _templateAsset
 * @param {string|null} args.incomingSourceUrl where the incoming media came from
 * @param {boolean} args.hasFreshBlob          fresh user bytes, not a cache restore
 * @returns {{_imgSourceUrl: string|null, _templateAsset: string|null}}
 */
export function nextLayerProvenance({ imgSourceUrl, templateAsset, incomingSourceUrl, hasFreshBlob } = {}) {
  // http(s) only: a blob:/data: URL is either dead in the next session or large
  // enough to bloat every settings write and sync.
  const remote = /^https?:\/\//i.test(incomingSourceUrl || '');
  return {
    _imgSourceUrl: remote ? incomingSourceUrl : (imgSourceUrl || null),
    _templateAsset: shouldDropTemplateAsset({ templateAsset, incomingSourceUrl, hasFreshBlob })
      ? null
      : (templateAsset || null),
  };
}
