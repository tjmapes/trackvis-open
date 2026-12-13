// What should a layer actually show?
//
// This is the ONE place that answers that question. It used to be answered in
// six places that disagreed with each other — applySettingsObject's inline
// chain, restoreSessionImage, applyTemplateFromCatalog's asset loop, the
// personal-template load, the cloud restore and the local restore — and the
// disagreements are the whole history of the "template bleed" bug.
//
// The defect that mattered most: the old chain ranked `_imgSourceUrl` (a
// runtime breadcrumb, written by whatever happened to be on the layer when it
// was last saved) ABOVE `_templateAsset` (the template's own declared asset).
// A published template row whose `_imgSourceUrl` pointed at a DIFFERENT
// template's folder — which really happened, `carefree` had three of them
// pointing at `amethyst/` — therefore resolved to the other template's
// picture for every user, on every device, on a first cold click. Cached
// blobs outranked both, and the cache is keyed by layer id alone while layer
// ids are reused across templates (21 templates share the id `photo`), so a
// warm cache could substitute one template's art into another's layer with
// nothing to catch it.
//
// The order below inverts that: a template-owned layer trusts its OWN
// declared asset, and only accepts a cached blob that provably came from it.
//
// Pure: settings in, a decision out. No DOM, no fetch, no IndexedDB — the
// caller performs the I/O the decision asks for. Unit-tested in
// tests/layer-media-source.test.js, written before this was wired up.

import { sameTemplateAsset } from './template-layers.js';

/**
 * A cached blob that disagrees with its own recorded source is not usable.
 *
 * The specific shape: a JPEG blob recorded against a .png/.webp/.gif source
 * means an older build re-encoded it through a canvas, flattening animation
 * and destroying alpha. Refetching the real source beats showing that.
 */
function isUsableBlob(cached) {
  if (!cached?.blob) return false;
  const flattened = !!cached.sourceUrl
    && cached.blob.type === 'image/jpeg'
    && /\.(png|webp|gif)(\?|$)/i.test(cached.sourceUrl);
  return !flattened;
}

function isRemote(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

/**
 * @param {object} args
 * @param {object} args.layerData   the layer's saved record (photoLayersData[id])
 * @param {object|null} [args.cachedRecord]  session cache entry: { blob, name, sourceUrl }
 * @returns {{kind: 'icon'|'video'|'cachedVideo'|'templateAsset'|'cachedBlob'|'sourceUrl'|'none'} & object}
 *   `icon`         regenerate from iconFile+iconColor — deterministic, never fetched
 *   `video`        load this non-blob video URL
 *   `cachedVideo`  the layer wants a blob: video; caller looks up `vid-<id>`
 *   `templateAsset` fetch the template's own declared asset
 *   `cachedBlob`   use this cached blob (proven to belong to this layer)
 *   `sourceUrl`    fetch this remote URL
 *   `none`         nothing to show
 */
export function resolveLayerMedia({ layerData, cachedRecord } = {}) {
  const l = layerData || {};
  const cached = cachedRecord || null;

  // 1. An icon/mark layer is fully described by two strings and the SVG in our
  //    own library. Regenerating beats any stored bitmap, which is how the
  //    same icon id shared across templates stopped bleeding.
  if (l.iconFile) {
    return { kind: 'icon', iconFile: l.iconFile, iconColor: l.iconColor || null };
  }

  // 2. Video beats any still. A blob: URL is dead across sessions, so that
  //    case defers to the caller's `vid-<id>` cache lookup.
  if (typeof l.bgVideoUrl === 'string' && l.bgVideoUrl) {
    if (!l.bgVideoUrl.startsWith('blob:')) {
      return { kind: 'video', url: l.bgVideoUrl, name: l.bgVideoDisplayName || null };
    }
    return { kind: 'cachedVideo', name: l.bgVideoDisplayName || null };
  }

  const name = l._imgName || null;

  // 3. Template-owned layer: its own declared asset is authoritative. A
  //    cached blob is accepted ONLY when it provably came from that asset —
  //    `_imgSourceUrl` is deliberately not consulted here at all, because a
  //    poisoned one is exactly the bug this ordering exists to defeat.
  if (l._templateAsset) {
    if (isUsableBlob(cached) && sameTemplateAsset(cached.sourceUrl, l._templateAsset)) {
      return { kind: 'cachedBlob', blob: cached.blob, name: cached.name || name, sourceUrl: cached.sourceUrl || null };
    }
    return { kind: 'templateAsset', url: l._templateAsset, name };
  }

  // 4. The user's own media. No template declares this layer, so the cache is
  //    the best copy there is, then whatever remote URL we recorded for it.
  if (isUsableBlob(cached)) {
    return { kind: 'cachedBlob', blob: cached.blob, name: cached.name || name, sourceUrl: cached.sourceUrl || null };
  }
  if (isRemote(cached?.sourceUrl)) {
    return { kind: 'sourceUrl', url: cached.sourceUrl, name: cached.name || name };
  }
  if (isRemote(l._imgSourceUrl)) {
    return { kind: 'sourceUrl', url: l._imgSourceUrl, name };
  }

  return { kind: 'none' };
}
