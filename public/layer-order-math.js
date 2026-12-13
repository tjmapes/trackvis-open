// Where a newly created layer goes in `layerOrder`.
//
// `layerOrder[0]` is topmost — both the renderer and the Fabric overlay's
// `enforceZOrder` read it that way.
//
// Pure: takes the order and a predicate, returns an index.

/**
 * Index at which to insert a new photo layer.
 *
 * New photo layers used to be spliced in immediately before the primary
 * `'photo'` id, which put every new layer at the BOTTOM of the photo stack.
 * On any scene whose primary layer is a full-bleed photo or video — which is
 * most of them — the new layer landed underneath it: invisible, and
 * unclickable, because the covering layer won every hit test. Adding a
 * streaming icon to a scene with a Pexels video background looked like
 * nothing happened at all.
 *
 * New things go on top of their own group instead. Above every existing photo
 * layer, still below text, wave and logo, which is where scenes already expect
 * those to sit.
 *
 * @param {string[]} layerOrder  current order, topmost first
 * @param {(id: string) => boolean} isPhotoId  true for photo-type ids
 * @returns {number} splice index; `layerOrder.length` means "append"
 */
export function photoInsertIndex(layerOrder, isPhotoId) {
  if (!Array.isArray(layerOrder)) return 0;
  const first = layerOrder.findIndex(id => isPhotoId(id));
  // No photo layers yet: the new one goes to the bottom, under whatever text
  // or wave is already there, since it is background by default.
  return first === -1 ? layerOrder.length : first;
}
