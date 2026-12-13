// What text layers does a save or template actually contain?
//
// `layerIds` is the authoritative list, but four disk templates predate it —
// lighthouse, space, lofi and jazz carry `textLayers` and no `layerIds`. For
// those, applySettingsObject skipped its add/remove sync entirely and left the
// PREVIOUS scene's text layers in place: applying Lighthouse over Stand Up
// loaded the lighthouse photo while "KATE", "AUSTIN" and "GIGGLE FACTORY"
// stayed on the artboard. Only ids the template happened to define were
// overwritten; everything else hung over.
//
// For a record with no `layerIds`, the keys of `textLayers` ARE the list.
//
// Pure: object in, ids out. No DOM.

/**
 * The text layer ids a record declares.
 *
 * @param {object} s - A settings snapshot or template settings object.
 * @param {Record<string, string>} [legacyMap] - Old id to current id
 *   (tagline→text1, artist→text2, title→text3). Applied so a pre-rename save
 *   resolves to the ids the editor actually uses, matching the migration
 *   applySettingsObject performs on the layer data itself.
 * @returns {string[]|null} Ids, or null when the record declares nothing —
 *   the caller must then leave the current layers alone rather than clear them.
 */
export function declaredTextLayerIds(s, legacyMap = {}) {
  if (Array.isArray(s?.layerIds)) return s.layerIds.filter((id) => typeof id === 'string');
  const layers = s?.textLayers;
  if (!layers || typeof layers !== 'object') return null;
  const out = [];
  for (const key of Object.keys(layers)) {
    const id = Object.hasOwn(legacyMap, key) ? legacyMap[key] : key;
    // A record carrying both `artist` and `text2` maps both onto text2; the
    // layer data migration already merges them, so the id must appear once.
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
