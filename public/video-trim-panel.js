// Choosing where a video layer starts.
//
// Only the START is chosen here, not the length: the scene already has one
// duration (the song's clip), and a video layer fills it by looping. So the
// window is a fixed-width region slid along the source — which is both
// simpler to operate and impossible to get into an inconsistent state, since
// there is no way to pick a length that disagrees with the scene.
//
// Nothing is cut. Applying writes `videoStart` and the renderer offsets from
// it (see sourceTimeFor), so re-opening this later and choosing differently
// costs nothing and works for as long as the layer exists.

import { formatTime, clampWindow } from './video-trim-math.js';

const app = () => window.__tvApp;

let _layerId = null;
let _sourceDur = 0;
let _windowDur = 0;
let _start = 0;
let _raf = null;

const $ = id => document.getElementById(id);
const els = () => ({
  modal: $('videoTrimModal'),
  video: $('videoTrimPreview'),
  track: $('videoTrimTrack'),
  win: $('videoTrimWindow'),
  playhead: $('videoTrimPlayhead'),
  startLabel: $('videoTrimStart'),
  endLabel: $('videoTrimEnd'),
  lenLabel: $('videoTrimLength'),
});

function sync() {
  const { win, startLabel, endLabel, lenLabel } = els();
  if (!win || !_sourceDur) return;
  win.style.left = `${(_start / _sourceDur) * 100}%`;
  win.style.width = `${Math.min(100, (_windowDur / _sourceDur) * 100)}%`;
  if (startLabel) startLabel.textContent = formatTime(_start);
  if (endLabel) endLabel.textContent = formatTime(Math.min(_start + _windowDur, _sourceDur));
  if (lenLabel) lenLabel.textContent = `${_windowDur.toFixed(1)}s scene`;
}

/** Loop the preview across the chosen window, wrapping like the renderer. */
function tick() {
  const { video, playhead, track } = els();
  if (!video || !_sourceDur) return;
  if (video.currentTime >= _start + _windowDur || video.currentTime < _start - 0.25) {
    try { video.currentTime = _start; } catch (_) {}
  }
  if (playhead && track) playhead.style.left = `${(video.currentTime / _sourceDur) * 100}%`;
  _raf = requestAnimationFrame(tick);
}

function beginDrag(e) {
  const { track } = els();
  if (!track) return;
  const rect = track.getBoundingClientRect();
  const at = clientX => ((clientX - rect.left) / rect.width) * _sourceDur;
  // Tracked by grab offset so the window does not jump under the cursor.
  const grab = at(e.clientX) - _start;
  const move = ev => {
    const w = clampWindow(at(ev.clientX) - grab, _windowDur, _sourceDur, { min: 0, max: _sourceDur });
    _start = w.start;
    sync();
    const { video } = els();
    if (video) { try { video.currentTime = _start; } catch (_) {} }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  move(e);
}

export function openVideoTrim(layerId) {
  const a = app();
  const layer = a?.photoLayers?.[layerId];
  const src = layer?._videoEl;
  const { modal, video } = els();
  if (!modal || !src || !Number.isFinite(src.duration) || src.duration <= 0) return;

  _layerId = layerId;
  _sourceDur = src.duration;
  // The scene's own length, which is what the layer has to fill.
  _windowDur = Math.min(a.clipDuration || 20, _sourceDur);
  _start = clampWindow(layer.videoStart || 0, _windowDur, _sourceDur, { min: 0, max: _sourceDur }).start;

  if (video) {
    video.src = src.currentSrc || src.src;
    video.muted = true;
    video.addEventListener('loadeddata', () => { try { video.currentTime = _start; video.play().catch(() => {}); } catch (_) {} }, { once: true });
  }
  sync();
  bootstrap.Modal.getOrCreateInstance(modal).show();
}

export function initVideoTrim() {
  const { modal, track, video } = els();
  if (!modal) return;

  track?.addEventListener('pointerdown', beginDrag);

  $('videoTrimApply')?.addEventListener('click', () => {
    const a = app();
    const layer = a?.photoLayers?.[_layerId];
    if (layer) {
      layer.videoStart = _start;
      // Move the live element too, so the artboard shows the new window
      // without waiting for a loop to come around.
      try { if (layer._videoEl) layer._videoEl.currentTime = _start; } catch (_) {}
      a.saveSettings?.();
      a.kickRender?.();
    }
    bootstrap.Modal.getInstance(modal)?.hide();
  });

  modal.addEventListener('shown.bs.modal', () => { cancelAnimationFrame(_raf); tick(); });
  modal.addEventListener('hidden.bs.modal', () => {
    cancelAnimationFrame(_raf);
    _raf = null;
    // Release the decoder rather than leaving a second copy of the video
    // playing behind a closed dialog.
    if (video) { try { video.pause(); video.removeAttribute('src'); video.load(); } catch (_) {} }
  });
}
