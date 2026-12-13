// The "where does this layer's media come from" chooser.
//
// Originally only served the add-layer flow: the menu used to call
// `addPhotoLayer()` directly, which dropped an empty layer on the scene and
// left you to find the upload control inside its panel — and cancelling out
// left the orphan behind. Asking for the source first means the layer is
// created once there is something to put in it.
//
// It now serves REPLACE as well. A layer's Media tab used to carry one loud
// button per source (Pexels / Streaming icons / Elements), which read as the
// primary actions in the panel when all three are really the same action —
// "change this layer's media" — with a different library behind it. One
// quiet button opening this chooser says that, and the panel stops competing
// with itself. The libraries can be as loud as they like in here, where
// being distinguishable is the whole job.

import { NEW_PHOTO_LAYER, openPexelsPicker } from './pexels.js';
import { openIconPicker } from './streaming-icons.js';
import { openElementPicker } from './elements-picker.js';
import { openUploadDialog } from './upload-flow.js';

const app = () => window.__tvApp;

/** Layer being replaced, or null when the pick should create a new one. */
let _target = null;

function newPhotoLayer() {
  const id = app()?.addPhotoLayer?.();
  if (id) document.querySelector('[data-tab="elements"]')?.click();
  return id;
}

/**
 * @param {string|null} layerTarget - replace this layer's media, or null to
 *   create a layer once something is actually picked.
 */
export function openMediaSourceChooser(layerTarget = null) {
  _target = layerTarget;
  const el = document.getElementById('mediaSourceModal');
  if (!el) { if (!layerTarget) newPhotoLayer(); return; }
  const title = document.getElementById('mediaSourceLabel');
  if (title) title.textContent = layerTarget ? 'Replace media' : 'Add photo or video';
  bootstrap.Modal.getOrCreateInstance(el).show();
}

export function initMediaSourceChooser() {
  const el = document.getElementById('mediaSourceModal');
  if (!el) return;
  const close = () => bootstrap.Modal.getInstance(el)?.hide();

  document.getElementById('mediaSourceUpload')?.addEventListener('click', () => {
    close();
    const createdForUpload = !_target;
    const id = _target || newPhotoLayer();
    if (!id) return;
    openUploadDialog(document.getElementById(`${id}ImgInput`), id, createdForUpload);
  });

  // The three picker flows all take a layer id, and all create the layer
  // themselves when given none — so backing out of any of them still costs
  // nothing.
  document.getElementById('mediaSourcePexels')?.addEventListener('click', () => {
    close();
    openPexelsPicker(_target || NEW_PHOTO_LAYER);
  });

  document.getElementById('mediaSourceIcons')?.addEventListener('click', () => {
    close();
    openIconPicker(_target);
  });

  document.getElementById('mediaSourceElements')?.addEventListener('click', () => {
    close();
    openElementPicker(_target);
  });

  el.addEventListener('hidden.bs.modal', () => { _target = null; });
}
