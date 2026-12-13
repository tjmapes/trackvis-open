// Pure timing math for the intro (entrance) and exit animations. No DOM, no
// canvas, no render-loop state — the caller reads the clock and the scene
// state and passes plain numbers in.
//
// This is the "focus-fraction drift" bug class: a progress value that is
// meant to run 0 -> 1 exactly once, over a known window, and land on 1 and
// stay there. Off-by-one in the elapsed/duration ratio, or an unclamped
// value, shows up as a layer that never fully arrives or one that overshoots
// and snaps back. That is an arithmetic question and belongs in node --test.

// Zoom-style intro overshoots slightly past 1.0 and settles — the extra scale
// at progress 0.
export const ZOOM_INTRO_OVERSHOOT = 0.14;

// easeOutCubic — the one curve every intro uses. Kept private so this module
// has no cross-module easing dependency (it is one line).
function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

const clamp01 = (t) => Math.min(1, Math.max(0, t));

// The cascade step between staggered layers, as a fraction of the intro
// duration. One layer starts its intro this many ms after the previous one.
export function introStaggerMs(introDurationMs) {
  return introDurationMs * 0.2;
}

// Eased 0..1 progress for a window that opened `elapsedMs` ago and lasts
// `durationMs`. Clamps, so before the window it is 0 and after it is 1.
export function easedIntroProgress(elapsedMs, durationMs) {
  if (!(durationMs > 0)) return elapsedMs >= 0 ? 1 : 0;
  return easeOutCubic(clamp01(elapsedMs / durationMs));
}

/**
 * Entrance progress 0..1 for one layer at clock time `nowMs`.
 *
 * Three timing sources, in priority order — the caller supplies whichever
 * apply and this picks:
 *  1. `layerStartSec` set  -> the layer carries its own start offset and
 *     duration from the animation-timing lane; time it off the intro epoch
 *     directly, ignoring the shared stagger.
 *  2. `layerIntroStartMs` set -> the layer loaded after the intro began (a
 *     late secondary video) and got its own absolute start time.
 *  3. otherwise -> the shared cascade: introStartMs + staggerIndex * step.
 *
 * @param {object}  a
 * @param {number}  a.nowMs               animation clock, ms
 * @param {number}  a.introStartMs        when the intro epoch began, ms
 * @param {number}  a.introDurationMs     default per-layer intro length, ms
 * @param {number} [a.staggerIndex=0]     this layer's slot in the cascade
 * @param {?number} [a.layerStartSec]     lane-set start offset, seconds
 * @param {?number} [a.layerDurationMs]   lane-set duration, ms
 * @param {?number} [a.layerIntroStartMs] absolute start for a late loader, ms
 * @returns {number} 0..1
 */
export function layerIntroProgress({
  nowMs,
  introStartMs,
  introDurationMs,
  staggerIndex = 0,
  layerStartSec = null,
  layerDurationMs = null,
  layerIntroStartMs = null,
}) {
  if (layerStartSec != null) {
    const elapsed = nowMs - introStartMs - layerStartSec * 1000;
    return easedIntroProgress(elapsed, layerDurationMs ?? introDurationMs);
  }
  const base = layerIntroStartMs != null
    ? layerIntroStartMs
    : introStartMs + staggerIndex * introStaggerMs(introDurationMs);
  return easedIntroProgress(nowMs - base, introDurationMs);
}

/**
 * Exit fade factor 1..0 for a layer carrying an optional exitSec /
 * exitDurationMs (set by the animation timing lane). 1 before the exit
 * starts, falling on an easeInCubic curve to 0 once it is done. Mirrors
 * automation-lane-math.js's layerAlphaAt exit half — kept separate so it can
 * multiply into an already-computed entrance progress rather than recompute
 * entrance too.
 */
export function layerExitAlpha(nowSec, exitSec, exitDurationMs = 0) {
  if (exitSec == null) return 1;
  if (nowSec <= exitSec) return 1;
  if (!(exitDurationMs > 0)) return 0;
  const t = clamp01(((nowSec - exitSec) * 1000) / exitDurationMs);
  return 1 - Math.pow(t, 3); // easeInCubic, falling
}

/**
 * The {dx, dy, scale} offset a given intro `style` applies at `progress`.
 * `dxUnit` / `dyUnit` are the full travel distances at progress 0 (the caller
 * scales them off the canvas — e.g. width * 0.10, height * 0.07).
 */
export function introAnimTransform(progress, style, dxUnit, dyUnit) {
  const travel = 1 - progress;
  switch (style) {
    case 'fade-up': return { dx: 0, dy: travel * dyUnit, scale: 1 };
    case 'fade-down': return { dx: 0, dy: -travel * dyUnit, scale: 1 };
    case 'slide-left': return { dx: travel * dxUnit, dy: 0, scale: 1 };
    case 'slide-right': return { dx: -travel * dxUnit, dy: 0, scale: 1 };
    case 'zoom': return { dx: 0, dy: 0, scale: 1 + travel * ZOOM_INTRO_OVERSHOOT };
    case 'fade':
    default: return { dx: 0, dy: 0, scale: 1 };
  }
}
