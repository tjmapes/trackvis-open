// What is wrong with a saved scene?
//
// Every template bug this project has shipped has the same shape: a layer that
// reaches storage describing media nobody can fetch back. The layer looks fine
// in the session that saved it — the picture is right there in memory — and
// arrives somewhere else empty. By then the row is rot, and fixing the code
// that wrote it does not clean the rows already written.
//
// This is the machine-readable version of "open it and look". Feed it a
// settings snapshot (a published template's `settings`, a personal template
// row, or a live scene) and it names the defects.
//
// Pure: settings in, findings out. No DOM, no fetch, no IndexedDB — so it runs
// in a test, in a server sweep over every stored row, and in the browser as a
// save-time gate, and all three agree because there is one implementation.
//
// It deliberately does NOT decide what a layer should show — that is
// layer-media-source.js's job, and this must not become a second opinion. It
// only asks whether ANY retrievable source exists.

/** A URL that can be fetched back later, from any device. */
function isRemote(url) {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}

/** A root-relative path this app serves — `/pexels/video?…`, `/elements/…`. */
function isAppRelative(url) {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//');
}

function isFetchable(url) {
  return isRemote(url) || isAppRelative(url) || (typeof url === 'string' && url.startsWith('data:'));
}

function isBlobUrl(url) {
  return typeof url === 'string' && url.startsWith('blob:');
}

/** `?v=2&v=2` — templateAssetUrl applied twice. Supabase Storage 400s on it. */
function hasStackedVersion(url) {
  if (typeof url !== 'string') return false;
  return (url.match(/[?&]v=/g) || []).length > 1;
}

/** Compare sources ignoring the cache-buster, so two spellings of one asset match. */
function normalizeSource(url) {
  if (typeof url !== 'string' || !url || url.startsWith('data:')) return url || '';
  const qi = url.indexOf('?');
  if (qi === -1) return url;
  const kept = url.slice(qi + 1).split('&').filter(p => p && !p.startsWith('v='));
  return kept.length ? `${url.slice(0, qi)}?${kept.join('&')}` : url.slice(0, qi);
}

/** Every URL-ish field a layer of either collection can carry. */
function layerUrls(l) {
  return [l.bgVideoUrl, l.imgUrl, l._imgSourceUrl, l._templateAsset, l.assetUrl, l.src]
    .filter(v => typeof v === 'string' && v);
}

/**
 * Does this layer name anything retrievable at all?
 *
 * An icon layer is exempt: it is regenerated from `iconFile` plus the SVG in
 * our own library, so it needs no stored bytes and never strands.
 */
function layerHasSource(l, assetUrl) {
  if (l.iconFile) return true;
  if (isFetchable(assetUrl)) return true;
  return layerUrls(l).some(isFetchable);
}

/**
 * @param {object} settings   a settings snapshot (`buildSettingsSnapshot()` output)
 * @param {object} [options]
 * @param {Record<string,string>} [options.assetUrls]  layerId -> uploaded asset URL
 * @returns {{code: string, severity: 'error'|'warn'|'info', layerId: string|null, detail: string}[]}
 */
export function lintScene(settings, { assetUrls = {} } = {}) {
  if (!settings || typeof settings !== 'object') return [];
  const findings = [];
  const add = (code, severity, layerId, detail) => findings.push({ code, severity, layerId, detail });

  // No ids array means the scene predates it, and for those the lookup IS the
  // list — the same fallback templatePhotoLayerIds() makes. Treating an absent
  // array as an empty one called every layer of every legacy template a ghost.
  const photoData = settings.photoLayersData || settings.photoLayers || {};
  const photoIds = Array.isArray(settings.photoLayerIds) ? settings.photoLayerIds : Object.keys(photoData);
  const imageData = settings.imageLayers || {};
  const imageIds = Array.isArray(settings.imageLayerIds) ? settings.imageLayerIds : Object.keys(imageData);

  const layers = [
    ...photoIds.map(id => ({ id, kind: 'photo', l: photoData[id] })),
    ...imageIds.map(id => ({ id, kind: 'overlay', l: imageData[id] })),
  ];

  const sourceOwners = new Map(); // normalized source -> layer ids

  for (const { id, kind, l } of layers) {
    if (!l) {
      add('layer-without-data', 'error', id, `${kind} layer is declared but has no record`);
      continue;
    }
    // A video layer carries no still, and a Lottie animation regenerates from
    // its own JSON — neither is expected to have image bytes.
    // A locally-uploaded video is a KNOWN limitation, not rot: its bytes are
    // too big to bundle, the app says so at save time ("only photos carry
    // over"), and the layer is not blank for the person who uploaded it. It
    // must not be graded the same as a picture that silently vanished — doing
    // so would have blocked every save of a video-backed scene.
    if (typeof l.bgVideoUrl === 'string' && l.bgVideoUrl.startsWith('blob:')) {
      add('video-local-only', 'warn', id, 'a locally-uploaded video cannot travel with the template');
      continue;
    }
    const exempt = l.isLottie || (kind === 'overlay' && l.isVideo);
    if (!exempt && !layerHasSource(l, assetUrls[id])) {
      // A NAME is the evidence that media was once here: the layer records the
      // file it was given. Name plus no source means the bytes are gone — the
      // layer restores blank and the user loses work. No name and no source is
      // an empty slot somebody added and never filled: untidy, not data loss.
      // Reporting both as errors would drown the real ones, which is how a
      // report stops being read.
      const label = l._imgName || l.imgDisplayName || l.name;
      if (label) add('layer-without-source', 'error', id, `"${label}" names no retrievable media — it will restore blank`);
      else add('empty-layer', 'warn', id, 'layer has never had media');
    }
    for (const url of layerUrls(l)) {
      if (isBlobUrl(url)) {
        add('blob-url-persisted', 'error', id, `a blob: URL was stored (${url.slice(0, 40)}…) — it dies with the tab`);
      }
      if (hasStackedVersion(url)) {
        add('stacked-cache-version', 'error', id, `${url.slice(0, 70)} has a doubled v= param — storage answers 400`);
      }
    }
    const primary = normalizeSource(
      layerUrls(l).find(isRemote) || assetUrls[id] || ''
    );
    if (primary) {
      if (!sourceOwners.has(primary)) sourceOwners.set(primary, []);
      sourceOwners.get(primary).push(id);
    }
  }

  for (const [source, ids] of sourceOwners) {
    if (ids.length > 1) {
      add('duplicate-source', 'warn', ids[0], `${ids.length} layers share one source (${ids.join(', ')}): ${source.slice(0, 60)}`);
    }
  }

  // Records describing no declared layer. The published-template version of
  // this is what painted twelve invisible layers over Electric summer.
  for (const id of Object.keys(photoData)) {
    if (id === 'photo' || photoIds.includes(id)) continue;
    add('ghost-layer-record', 'warn', id, 'photoLayersData holds a record for an undeclared layer');
  }
  for (const id of Object.keys(imageData)) {
    if (imageIds.includes(id)) continue;
    add('ghost-layer-record', 'warn', id, 'imageLayers holds a record for an undeclared layer');
  }

  // Ordering has to describe exactly the layers that exist: an id in the stack
  // with nothing behind it renders nothing, and a layer absent from the stack
  // has no defined z-position.
  // Text layers are declared by the KEYS of `textLayers`, not by an ids array —
  // templates predate `layerIds` and most carry none. `photo`, `wave` and the
  // legacy `logo` are permanent slots that exist whether or not anything
  // declares them. Missing any of these read every published template as
  // broken, which is worse than useless: a linter that cries wolf gets ignored.
  const known = new Set([
    ...photoIds,
    ...imageIds,
    ...(settings.layerIds || []),
    ...Object.keys(settings.textLayers || {}),
    'photo', 'wave', 'logo',
  ]);
  for (const id of settings.layerOrder || []) {
    if (!known.has(id)) add('orphan-order-id', 'warn', id, 'layerOrder names a layer that does not exist');
  }
  const ordered = new Set(settings.layerOrder || []);
  if (ordered.size) {
    for (const { id } of layers) {
      if (!ordered.has(id)) add('layer-outside-stack', 'warn', id, 'layer is missing from layerOrder');
    }
  }

  for (const id of Object.keys(assetUrls)) {
    if (photoData[id] || imageData[id]) continue;
    add('unused-asset-url', 'info', id, 'an uploaded asset belongs to no layer in this scene');
  }

  return findings;
}

/** Counts by severity, for a one-line verdict. */
export function summarize(findings) {
  const out = { error: 0, warn: 0, info: 0 };
  for (const f of findings) out[f.severity] = (out[f.severity] || 0) + 1;
  return out;
}
