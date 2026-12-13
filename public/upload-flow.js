// Opening the file picker for an "add media" click.
//
// The file <input> lives inside a layer's panel, so the layer has to exist
// before the input can be clicked. That left a trail of empty "Photo N"
// layers: the click handlers used to defer input.click() to the next frame
// (a Safari layout workaround), which spent the transient user-activation
// token, so the browser blocked the dialog ("File chooser dialog can only be
// shown with a user activation"). The user saw nothing, clicked again, and
// every retry added another empty layer. PostHog caught 5 layer_added events
// in 900ms that way.

const app = () => window.__tvApp;

/**
 * Click a freshly-mounted file input synchronously (activation intact) and,
 * when the layer was created only to receive this upload, remove it again if
 * the dialog closes without a file.
 *
 * @param {HTMLInputElement|null} input
 * @param {string} layerId
 * @param {boolean} createdForUpload - true when the layer exists only for this
 */
export function openUploadDialog(input, layerId, createdForUpload) {
  if (!input) {
    if (createdForUpload) app()?.removePhotoLayer?.(layerId);
    return;
  }
  if (createdForUpload) armEmptyLayerCleanup(input, layerId);
  // Force layout so Safari has the input positioned, then click in the SAME
  // task as the user gesture — a deferred click loses transient activation
  // and the dialog is silently blocked.
  void input.offsetHeight;
  input.click();
}

function isEmptyPhotoLayer(id) {
  const pl = app()?.photoLayers?.[id];
  return !!pl && !pl._imgEl && !pl._videoEl && !pl.bgVideoUrl && !pl.imgUrl && !pl.bgImage;
}

function armEmptyLayerCleanup(input, layerId) {
  let settled = false;
  const finish = (gotFile) => {
    if (settled) return;
    settled = true;
    input.removeEventListener('change', onChange);
    input.removeEventListener('cancel', onCancel);
    window.removeEventListener('focus', onFocus);
    if (!gotFile && isEmptyPhotoLayer(layerId)) app()?.removePhotoLayer?.(layerId);
  };
  const onChange = () => finish(!!input.files?.length);
  const onCancel = () => finish(false);
  // Safari fires no 'cancel' event; the window regains focus when the dialog
  // closes. Delay so a real pick (change) settles first.
  const onFocus = () => setTimeout(() => finish(false), 400);
  input.addEventListener('change', onChange, { once: true });
  input.addEventListener('cancel', onCancel, { once: true });
  window.addEventListener('focus', onFocus, { once: true });
}
