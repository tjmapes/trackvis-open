// The content-target coordinator: which layer (if any) the next Media /
// Elements / Icons pick should land on.
//
// Those three used to be tabs inside one "Assets" panel; this module used
// to own tab-switching too; they were split because the rail scales to any
// number of items and the tab strip did not. Each is now its own rail button and drawer-section, so
// tab-switching is gone — what's still genuinely shared across all three is
// ADD-vs-REPLACE target state, since Replace can be reached from any of
// them (a photo-type layer's media can come from Media, Elements, or
// Icons).

import { mountPexelsInline, setPexelsTarget, NEW_PHOTO_LAYER } from './pexels.js';
import { mountElementsInline, setElementTarget } from './elements-picker.js';
import { mountIconsInline, setIconTarget } from './streaming-icons.js';
import { mountShapesInline, setShapeTarget } from './shapes-picker.js';
import { openUploadDialog } from './upload-flow.js';

const app = () => window.__tvApp;
const $ = id => document.getElementById(id);

/**
 * ADD or REPLACE, and never inferred from what happens to be selected.
 *
 * Guessing ("replace if a layer is selected") would make one click do two
 * different things depending on invisible state. The drawer title says
 * which mode it is in, and the mode is set by how the pane was opened.
 */
let _target = null; // layer id to replace, or null to create

export function contentTarget() { return _target; }
export function contentMode() { return _target ? 'replace' : 'add'; }

/** Point every picker at the same destination, so whichever pane it is
 *  opened from behaves the same. */
function retarget() {
  // Pexels uses a sentinel rather than null for "make me a layer".
  setPexelsTarget(_target || NEW_PHOTO_LAYER);
  setElementTarget(_target);
  setIconTarget(_target);
  setShapeTarget(_target);
}

export function setContentTarget(layerId) {
  _target = layerId || null;
  retarget();
}

function pickerHost(pane) {
  return document.querySelector(`[data-picker-host="${pane}"]`);
}

/** Mount or re-sync the Media pane's Pexels picker. Upload has no picker
 *  module of its own — its button is wired once in initContentPanels(). */
export function refreshMedia() {
  retarget();
  const host = pickerHost('media');
  if (host) mountPexelsInline(host);
}

export function refreshElements() {
  retarget();
  const host = pickerHost('elements');
  if (host) mountElementsInline(host);
}

export function refreshIconsPane() {
  retarget();
  const host = pickerHost('icons');
  if (host) void mountIconsInline(host);
}

export function refreshShapes() {
  retarget();
  const host = pickerHost('shapes');
  if (host) mountShapesInline(host);
}

/**
 * Which pane a layer's media came from — Media (Pexels or Upload),
 * Shapes, Elements, or Icons.
 *
 * Stamped by each picker at pick time (markSource, now checking both
 * photoLayers and imageLayers — Shapes lives only in imageLayers, and this
 * used to look at photoLayers exclusively, which meant an imageLayers
 * layer's stamp was never found here even though markSource wrote it).
 * Photos and Upload share one pane now, so there is nothing left to
 * disambiguate between them — any stamp that isn't 'shapes', 'elements' or
 * 'icons', including no stamp at all (layers created before markSource
 * existed), is Media.
 */
export function sourceTabFor(layerId) {
  const a = app();
  const s = a?.imageLayers?.[layerId]?._mediaSource ?? a?.photoLayers?.[layerId]?._mediaSource;
  if (s === 'shapes') return 'shapes';
  if (s === 'elements') return 'elements';
  if (s === 'icons') return 'icons';
  return 'media';
}

export function initContentPanels() {
  // Re-arm before EVERY pick. The pickers take a one-shot target and null it
  // as soon as it is used, which is right for a modal that closes afterwards
  // and wrong for a pane that stays open: the second replace found no
  // target. Capture phase, so this runs before the tile's own handler reads
  // it. One listener per pane's .assets-body now, not one shared element.
  document.querySelectorAll('.assets-body').forEach(el => {
    el.addEventListener('click', () => retarget(), true);
  });

  $('assetsUploadBtn')?.addEventListener('click', () => {
    const createdForUpload = !_target;
    const id = _target || app()?.addPhotoLayer?.();
    if (!id) return;
    // Photo layers' upload input is ${id}ImgInput; image-overlay layers'
    // (uploads, stickers, shapes) is ${id}FileInput — a different id for a
    // different panel template. This button only ever tried the photo one,
    // so replacing an overlay layer's media from here silently did nothing.
    const inputId = app()?.isImageLayer?.(id) ? `${id}FileInput` : `${id}ImgInput`;
    openUploadDialog($(inputId), id, createdForUpload);
  });

  retarget();
}
