// Transparent Fabric.js canvas overlaid on the real preview <canvas id="stage">.
// Builds one invisible Fabric Text "proxy" per text layer so users can
// drag/scale/rotate text layers via Fabric's native interaction handling;
// results are written back into the real app's textLayers state.

import {
  textCenterFromLayer as pureTextCenterFromLayer,
  textLayerFromCenter as pureTextLayerFromCenter,
  clampWrapWidth,
  inkCenterOffset,
  normalizeAngle,
  cornerScaleValues,
  clampBoxReach,
} from './text-box-math.js';
import { refreshIcons, setIcon } from './icons.js';
import { ensureFrameContent } from './photo-rect-math.js';
import { clampFrame, isFullFrame } from './frame-content-math.js';
import { placeFloatingToolbars } from './floating-toolbar-math.js';
import { computeAlignedRects, computeDistributedRects } from './alignment-math.js';
import { findSnapTargets, constrainToAxis } from './snap-math.js';

// Artboard pixels of a layer that must remain on-canvas. Everything else may
// hang off the edge; the content still clips at the frame because the real
// render canvas has no pixels outside it — only the selection overlay extends
// past, so the handles stay reachable.
const MIN_REACH = 40;

let fabricCanvas = null;
let deps = null;
const proxyById = new Map();
// The photo layer being cropped, or null.
//
// Crop mode swaps what the proxy REPRESENTS: normally the mask, in crop mode
// the media's draw rect. Everything else follows from that one substitution —
// dragging then pans the picture inside its frame and a corner scales the
// picture, because those are simply what moving and scaling the draw rect mean.
let cropModeId = null;

/**
 * The selection colour, read from the CSS token rather than hardcoded.
 *
 * Fabric takes literal colour strings, so this cannot be a var() — it has to
 * be resolved in JS. It was hardcoded as #693bff in three places, which then
 * drifted as the UI token moved to #4c5bd4 and then #2a2d36.
 *
 * Reads --tv-overlay-accent, NOT --tv-accent. Chasing the UI accent was the
 * wrong correction: it went near-black so panel chrome stays quiet, and a
 * near-black outline vanishes against dark artwork, reading as composition
 * rather than as a tool. The two move independently. Cached per control
 * render; invalidate on theme change.
 */
let _accent = null;
function accentColor() {
  if (_accent) return _accent;
  _accent = getComputedStyle(document.documentElement)
    .getPropertyValue('--tv-overlay-accent').trim() || '#693bff';
  return _accent;
}
export function invalidateOverlayAccent() { _accent = null; }

/**
 * The layer the pointer is over, or null. One module-scoped nullable, matching
 * the house pattern (mask-panel.js's _hover, main.js's _motionHoverPreview)
 * rather than per-object state.
 *
 * Deliberately NOT a fabric object added to the canvas: enforceZOrder() removes
 * every object not in proxyById, whitelisting only the guides and crop decor,
 * so an outline object would be silently deleted on the next rebuild. Drawn in
 * after:render instead.
 */
let hoverProxy = null;

// Crop-mode decoration, drawn on the OVERLAY rather than the artboard canvas.
//
// This is the whole reason it lives here: the artboard canvas IS 1080x1920 and
// clips to itself, so a ghost drawn there can never show the part of the
// picture that hangs off the artboard — which is exactly the part you need to
// see while cropping. The overlay spans the entire pane and its
// viewportTransform maps artboard coordinates onto it, so negative and
// past-the-edge coordinates render fine.
let cropGhost = null;
let cropKeep = null;
let cropBorder = null;

let vGuide = null;
let hGuide = null;
let objVGuide = null;
let objHGuide = null;
// Live text/image/wave preview while dragging a multi-selection — see the
// object:moving handler below. Keyed off opt.transform.original's own
// object identity so a NEW gesture (a fresh mousedown) is detected simply by
// that reference changing, with no separate mousedown/mouseup bookkeeping.
let groupDragBaselineOriginal = null;
let groupDragMemberBaselines = null;
// Same pattern as the pair above, for a group RESIZE — see object:scaling.
let groupScaleBaselineOriginal = null;
let groupScaleMemberBaselines = null;

// ── Prototype-parity interaction config (ported from test-fabric-in-app.html) ──
// Shift-gated rotation snap: free rotation normally, clean 15° steps with Shift
// held — object-level snapAngle would make free rotation impossible, so the snap
// is applied per-event only while the modifier is down.
const ROTATE_SNAP_STEP = 15;
let shiftDown = false;
window.addEventListener('keydown', e => { if (e.key === 'Shift') shiftDown = true; });
window.addEventListener('keyup', e => { if (e.key === 'Shift') shiftDown = false; });

// Single rotate handle at the BOTTOM of the selection with a connector line to
// the box (withConnection) — same control the prototype validated. Default mtr
// sits above the object, where it collides with the floating toolbar.
let bottomRotateControl = null;

export function initFabricOverlay(dependencies) {
  deps = dependencies;
  const el = document.getElementById('fabricOverlayCanvas');
  if (!el || !window.fabric) return;
  fabricCanvas = new fabric.Canvas('fabricOverlayCanvas', {
    backgroundColor: 'transparent',
    uniScaleKey: null,
  });
  bottomRotateControl = new fabric.Control({
    x: 0, y: 0.5, offsetY: ROTATE_HANDLE_OFFSET_Y, // screen px, zoom-independent
    actionHandler: fabric.controlsUtils.rotationWithSnapping,
    cursorStyleHandler: fabric.controlsUtils.rotationStyleHandler,
    withConnection: true,
    actionName: 'rotate',
  });
  // Fabric's rotate handle computes angle fresh each event from
  // atan2(pointer - center) — proportional to gesture SPEED near the pivot,
  // not to how far the pointer actually moved, so a fast flick can swing
  // the angle far more than the user intended in a single event (confirmed
  // via live trace: the underlying data was always internally consistent —
  // this isn't a bug in the numbers, it's the numbers doing something the
  // user didn't intend). Clamping the per-event delta bounds how much any
  // single sample can move the object, without capping the TOTAL rotation
  // reachable over a gesture — full spins, fast or slow, still work, they
  // just can't teleport within one event. Canva-style: full spin allowed,
  // no instant jumps.
  const MAX_ROTATE_DEGREES_PER_EVENT = 20;
  fabricCanvas.on('mouse:down', opt => {
    if (opt.target) delete opt.target._prevAngle;
  });
  fabricCanvas.on('object:rotating', opt => {
    const target = opt.target;
    // Compute the DESIRED angle first (raw, or snapped to the 15° grid if
    // shift is held) — snapping must happen BEFORE the delta clamp below,
    // not after. Clamping first and snapping second let the snap's own
    // rounding jump past the clamp's bound right after it was enforced
    // (e.g. clamped to 253°, then snapped to the nearest 15° -> 255°, a
    // bigger single-event jump than the clamp was supposed to allow) —
    // exactly the "still broken, feels like shift is the cause" bug this
    // was meant to fix. Snapping first and clamping the delta needed to
    // REACH that snapped target keeps the per-event cap authoritative
    // regardless of grid quantization.
    let desired = shiftDown ? Math.round(target.angle / ROTATE_SNAP_STEP) * ROTATE_SNAP_STEP : target.angle;
    if (target._prevAngle != null) {
      // Shortest-path delta, normalized to (-180, 180] — a raw subtraction
      // would misread a wraparound (e.g. 359° -> 1°, really a +2° step) as
      // a huge -358° jump and clamp the wrong direction entirely.
      let delta = ((desired - target._prevAngle + 180) % 360 + 360) % 360 - 180;
      if (Math.abs(delta) > MAX_ROTATE_DEGREES_PER_EVENT) {
        delta = Math.sign(delta) * MAX_ROTATE_DEGREES_PER_EVENT;
        desired = target._prevAngle + delta;
      }
    }
    target.angle = desired;
    // Fabric's rotationWithSnapping action handler tracks its own internal
    // angle offset across the gesture (computed from the raw pointer
    // position each frame) — overwriting `angle` here without updating the
    // object's coordinate cache leaves that internal tracking looking at a
    // stale bounding box, and the discrepancy compounds frame over frame
    // until it snaps/jumps visibly partway through a drag (a real reported
    // bug). setCoords() keeps the object's own cache consistent with the
    // angle we just forced.
    target.setCoords();
    target._prevAngle = target.angle;
  });
  // Snap any dragged layer (wave, photo, text) to the artboard's
  // horizontal/vertical center — dead-center is the overwhelmingly common
  // placement for all of these, and eyeballing pixel-perfect center by eye
  // is exactly the kind of thing a small drag-snap threshold exists to
  // remove. Every proxy uses originX/Y:'center' (see buildWaveProxy et al.),
  // so target.left/top is always the object's center regardless of layer
  // type — safe to apply uniformly. Solid guide lines flash in on the axis
  // that's currently snapped so the snap is visible, not just felt.
  // strokeWidth is in canvas-internal px, which is much larger than screen
  // px (canvas is CSS-shrunk ~1/3) — a width of 1 anti-aliases to a
  // sub-pixel sliver on screen (worse, and sometimes invisible, when a
  // coordinate lands exactly on a pixel boundary and splits across two
  // half-intensity columns). screenPxFactor() converts an intended
  // on-screen thickness into canvas-internal px, same trick
  // applyProxyControls already uses for handle sizes.
  const CENTER_SNAP_THRESHOLD = 10; // canvas-internal px, not CSS px
  const guideLineOpts = {
    stroke: '#ff21b0',
    strokeWidth: 2 * screenPxFactor(),
    selectable: false,
    evented: false,
    excludeFromExport: true,
    visible: false,
  };
  vGuide = new fabric.Line([artW() / 2, 0, artW() / 2, artH()], guideLineOpts);
  hGuide = new fabric.Line([0, artH() / 2, artW(), artH() / 2], guideLineOpts);
  // Object-to-object snap guides — same look, separate lines from vGuide/
  // hGuide above: those two are reused for crop-edge snapping and their
  // visibility is toggled by that unrelated logic, so sharing them here would
  // mean one feature's guide flashing off because of the other's state.
  objVGuide = new fabric.Line([0, 0, 0, artH()], guideLineOpts);
  objHGuide = new fabric.Line([0, 0, artW(), 0], guideLineOpts);
  fabricCanvas.add(vGuide, hGuide, objVGuide, objHGuide);
  fabricCanvas.on('object:moving', opt => {
    const target = opt.target;
    // Layers may hang off the artboard (Canva-style) as long as MIN_REACH px
    // stay on it, so nothing can be dragged somewhere it can't be grabbed
    // again. The single exception is a cover/full background photo, which is
    // oversized precisely so it can be panned and must never pull away from an
    // edge — see clampBoxReach.
    target.setCoords();
    const bound = target.getBoundingRect(true, true);
    const movingId = getIdForProxy(target);
    // Only a FULL-FRAME layer must keep covering — it is the background, and
    // pulling it off an edge opens a gap. Any other frame is a mask and may
    // hang off as long as MIN_REACH stays grabbable.
    //
    // This read `imgFit !== 'inset'` until step 6 deleted that field, at which
    // point `undefined !== 'inset'` made it unconditionally true and every photo
    // layer became impossible to drag off the artboard.
    const movingFrame = deps.photoLayers?.[movingId]?.frame;
    const keepCovering = target._layerType === 'photo' && (!movingFrame || isFullFrame(movingFrame));
    const opts = { minReach: MIN_REACH, keepCovering };
    const dx = clampBoxReach(bound.left, bound.width, artW(), opts);
    const dy = clampBoxReach(bound.top, bound.height, artH(), opts);
    if (dx || dy) {
      target.left += dx;
      target.top += dy;
      target.setCoords();
    }
    // Snap the layer's NEAR edge, CENTRE, or FAR edge to the artboard's
    // matching line — Canva's three-per-axis behaviour. The centre-to-centre
    // case is one of the three, so the previous behaviour is preserved rather
    // than replaced.
    //
    // Nearest-match, not first-match: an edge 2px away must win over a centre
    // 9px away, or a layer near an artboard edge feels like it is fighting the
    // guide. Bounds come from getBoundingRect so a rotated layer snaps by its
    // envelope, which is what is visually on the artboard.
    const bounds = target.getBoundingRect(true, true);
    const snapAxis = (near, size, extent) => {
      let best = null, bestDist = CENTER_SNAP_THRESHOLD;
      for (const [edge, line] of [[near, 0], [near + size / 2, extent / 2], [near + size, extent]]) {
        const d = Math.abs(edge - line);
        if (d < bestDist) { bestDist = d; best = { delta: line - edge, line }; }
      }
      return best;
    };
    const sx = snapAxis(bounds.left, bounds.width, artW());
    const sy = snapAxis(bounds.top, bounds.height, artH());
    if (sx) { target.left += sx.delta; vGuide.set({ x1: sx.line, x2: sx.line }); }
    if (sy) { target.top += sy.delta; hGuide.set({ y1: sy.line, y2: sy.line }); }
    target.setCoords();
    vGuide.visible = !!sx;
    hGuide.visible = !!sy;

    // Object-to-object snap: only on whichever axis the artboard snap above
    // didn't already claim, so the two never both nudge the same axis in one
    // frame. Excludes every proxy currently part of the thing being dragged
    // (the target itself, or all of an ActiveSelection's members) — snapping
    // a group to its own member would be a no-op at best, a jitter at worst.
    const OBJ_SNAP_THRESHOLD = 8 * screenPxFactor();
    const draggingIds = target.type === 'activeselection'
      ? new Set(target.getObjects().map(getIdForProxy))
      : new Set([getIdForProxy(target)]);
    const otherRects = [...proxyById.entries()]
      .filter(([id]) => !draggingIds.has(id))
      .map(([, p]) => p.getBoundingRect(true, true));
    if (otherRects.length) {
      const movingBounds = target.getBoundingRect(true, true);
      const snap = findSnapTargets(movingBounds, otherRects, OBJ_SNAP_THRESHOLD);
      if (!sx && snap.x) { target.left += snap.x.delta; objVGuide.set({ x1: snap.x.guideAt, x2: snap.x.guideAt }); }
      if (!sy && snap.y) { target.top += snap.y.delta; objHGuide.set({ y1: snap.y.guideAt, y2: snap.y.guideAt }); }
      target.setCoords();
      objVGuide.visible = !sx && !!snap.x;
      objHGuide.visible = !sy && !!snap.y;
    } else {
      objVGuide.visible = false;
      objHGuide.visible = false;
    }

    // Shift held: lock the drag to a straight horizontal or vertical line
    // from where the gesture started (Figma/Illustrator convention). Applied
    // LAST, after both snap passes above, so it wins over — rather than gets
    // overwritten by — a snap that landed on the axis being locked; the free
    // (dominant) axis is untouched, so a legitimate snap there still applies.
    // opt.transform.original is Fabric's own record of the object's position
    // when this gesture began, already tracked for its own undo/redo use.
    if (opt.e?.shiftKey && opt.transform?.original) {
      const start = opt.transform.original;
      const constrained = constrainToAxis({ left: start.left, top: start.top }, { left: target.left, top: target.top });
      target.left = constrained.left;
      target.top = constrained.top;
      target.setCoords();
    }

    // Live preview while dragging a MULTI-selection. Dragging a group is
    // pure translation (Fabric never scales/rotates individual members via
    // a group drag), so every member can be moved by the same delta the
    // group itself has moved since the gesture started — no per-member
    // matrix math needed. Without this, the group's own outline tracked the
    // drag (that's Fabric's native transform) but every real element stayed
    // frozen until release, because each proxy's own per-type live-update
    // hook (scheduleLiveTextUpdate etc.) is bound on the INDIVIDUAL member
    // object and Fabric only fires 'object:moving' on the ActiveSelection
    // during a group drag, never on its members. Reported: "dragging 2+
    // selected layers moves the outline but not the elements themselves."
    //
    // Text/image/wave only — photo layers are frame/content rects, not a
    // simple x/y, so there's no cheap delta to apply; a dragged photo inside
    // a group still commits correctly on release via commitGroupModified,
    // it just doesn't live-preview mid-drag yet.
    if (target.type === 'activeselection' && opt.transform?.original) {
      const original = opt.transform.original;
      if (groupDragBaselineOriginal !== original) {
        groupDragBaselineOriginal = original;
        groupDragMemberBaselines = new Map();
        target.getObjects().forEach(proxy => {
          const id = getIdForProxy(proxy);
          if (!id) return;
          if (id === 'wave') {
            groupDragMemberBaselines.set(id, { x: deps.waveAccessors.waveX, y: deps.waveAccessors.waveY, type: 'wave' });
          } else if (deps.textLayers[id]) {
            groupDragMemberBaselines.set(id, { x: deps.textLayers[id].x, y: deps.textLayers[id].y, type: 'text' });
          } else if (deps.imageLayerOf?.(id)) {
            const layer = deps.imageLayerOf(id);
            groupDragMemberBaselines.set(id, { x: layer.x, y: layer.y, type: 'image' });
          }
        });
      }
      const dxFrac = (target.left - original.left) / artW();
      const dyFrac = (target.top - original.top) / artH();
      groupDragMemberBaselines.forEach((baseline, id) => {
        const nx = baseline.x + dxFrac;
        const ny = baseline.y + dyFrac;
        if (baseline.type === 'text') { deps.textLayers[id].x = nx; deps.textLayers[id].y = ny; }
        else if (baseline.type === 'image') { const layer = deps.imageLayerOf(id); layer.x = nx; layer.y = ny; }
        else if (baseline.type === 'wave') { deps.waveAccessors.waveX = nx; deps.waveAccessors.waveY = ny; }
      });
      deps.kickRender();
    } else {
      groupDragBaselineOriginal = null;
      groupDragMemberBaselines = null;
    }
    fabricCanvas.requestRenderAll();
  });
  // Snap a crop edge to the artboard's edges and centre lines.
  //
  // Only the four side handles, because only they move a single edge — a corner
  // moves two at once and snapping both fights the uniform-scale lock. The
  // opposite edge is held fixed, which is what a crop handle visibly does: with
  // originX/originY 'center', growing the box by `delta` also shifts the centre
  // by delta/2, and those two together leave the far edge exactly where it was.
  //
  // Skipped on a rotated layer: the bounding rect is then the axis-aligned
  // envelope, not the layer's own edges, so "snap the right edge" would snap
  // something the user cannot see.
  const EDGE_SNAP_THRESHOLD = 8; // intended on-screen px
  const nearestSnap = (value, candidates, threshold) => {
    let best = null, bestDist = threshold;
    for (const c of candidates) {
      const d = Math.abs(value - c);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return best;
  };
  fabricCanvas.on('object:scaling', opt => {
    const target = opt.target;
    // Live text preview while RESIZING a multi-selection — same root cause
    // and same fix shape as the group-drag preview in object:moving: each
    // proxy's own live-update hook is bound on the individual member, but
    // Fabric only fires object:scaling on the ActiveSelection during a group
    // resize, so those hooks never ran and only the group's own outline
    // visibly resized. Reported: "resizing the group does the same ghosted
    // box thing."
    //
    // Unlike the pure-translation drag case, a group resize genuinely
    // changes each member's size, not just its position — so this reads the
    // member's LIVE absolute box via getBoundingRect() (which correctly
    // composes the group's in-progress transform with the member's own,
    // where a plain proxy.width/scaleX read would not: Fabric leaves a
    // grouped member's own scaleX/scaleY untouched during a group resize,
    // the effective size change only exists in the composed transform) and
    // derives a per-member scale FACTOR from it, rather than assuming a
    // fixed group-wide scaleX/scaleY.
    //
    // Text only for now — image/wave/photo have their own scale semantics
    // (shape aspect, wave anchor-bottom offset, photo frame/content rects)
    // that need their own conversion, not just a width ratio; they still
    // commit correctly on release via commitGroupModified, they just don't
    // live-preview mid-resize yet.
    if (target.type === 'activeselection' && opt.transform?.original) {
      const original = opt.transform.original;
      if (groupScaleBaselineOriginal !== original) {
        groupScaleBaselineOriginal = original;
        groupScaleMemberBaselines = new Map();
        target.getObjects().forEach(proxy => {
          const id = getIdForProxy(proxy);
          if (!id || !deps.textLayers[id]) return;
          const rect = proxy.getBoundingRect(true, true);
          groupScaleMemberBaselines.set(id, {
            width: rect.width, height: rect.height,
            size: deps.textLayers[id].size,
            wrapWidth: deps.textLayers[id].wrapWidth,
          });
        });
      }
      groupScaleMemberBaselines.forEach((baseline, id) => {
        const layer = deps.textLayers[id];
        const proxy = proxyById.get(id);
        if (!layer || !proxy || baseline.width <= 0) return;
        const rect = proxy.getBoundingRect(true, true);
        const factor = rect.width / baseline.width;
        layer.size = baseline.size * factor;
        if (baseline.wrapWidth != null) layer.wrapWidth = clampWrapWidth(baseline.wrapWidth * factor);
        const center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        const pos = textLayerFromCenter(layer, center.x, center.y, rect.width, rect.height);
        layer.x = pos.x;
        layer.y = pos.y;
      });
      deps.kickRender();
    } else {
      groupScaleBaselineOriginal = null;
      groupScaleMemberBaselines = null;
    }

    const corner = opt.transform?.corner;
    const horizontal = corner === 'ml' || corner === 'mr';
    const vertical = corner === 'mt' || corner === 'mb';
    if ((!horizontal && !vertical) || Math.abs((target.angle || 0) % 360) > 0.01) {
      vGuide.visible = false;
      hGuide.visible = false;
      objVGuide.visible = false;
      objHGuide.visible = false;
      return;
    }
    target.setCoords();
    // Geometry straight from the object, NOT getBoundingRect: that includes the
    // stroke, so snapping against it left the committed edge ~0.4px off the
    // artboard. writePhotoProxyBack derives the layer's rect from exactly these
    // expressions, so computing the edge the same way makes the snap land
    // exactly by construction instead of nearly.
    const threshold = EDGE_SNAP_THRESHOLD * screenPxFactor();
    const extent = horizontal ? artW() : artH();
    const size = horizontal ? target.width * target.scaleX : target.height * target.scaleY;
    const near = (horizontal ? target.left : target.top) - size / 2;
    const growing = corner === 'mr' || corner === 'mb';
    const movingEdge = growing ? near + size : near;
    const artSnap = nearestSnap(movingEdge, [0, extent / 2, extent], threshold);

    // Object-to-object edge snap while resizing — same candidates
    // (near/centre/far edge) as the drag-time object snap in object:moving,
    // just applied to the one edge this handle is moving instead of the
    // whole box. Compared against the artboard snap above and whichever is
    // NEARER wins, so an edge 2px from another object beats an artboard
    // centre 9px away, matching the same nearest-match rule the drag snap
    // already uses.
    const movingId = getIdForProxy(target);
    const otherRects = [...proxyById.entries()]
      .filter(([id]) => id !== movingId)
      .map(([, p]) => p.getBoundingRect(true, true));
    const objectCandidates = otherRects.flatMap(r => horizontal
      ? [r.left, r.left + r.width / 2, r.left + r.width]
      : [r.top, r.top + r.height / 2, r.top + r.height]);
    const objSnap = nearestSnap(movingEdge, objectCandidates, threshold);

    let snapTo = artSnap;
    let isObjectSnap = false;
    if (objSnap !== null && (artSnap === null || Math.abs(objSnap - movingEdge) < Math.abs(artSnap - movingEdge))) {
      snapTo = objSnap;
      isObjectSnap = true;
    }

    let snapped = false;
    if (snapTo !== null) {
      const delta = snapTo - movingEdge;
      const nextSize = growing ? size + delta : size - delta;
      if (nextSize > 1) {
        const guide = isObjectSnap ? { v: objVGuide, h: objHGuide } : { v: vGuide, h: hGuide };
        if (horizontal) {
          target.scaleX *= nextSize / size;
          target.left += delta / 2;
          guide.v.set({ x1: snapTo, x2: snapTo });
        } else {
          target.scaleY *= nextSize / size;
          target.top += delta / 2;
          guide.h.set({ y1: snapTo, y2: snapTo });
        }
        snapped = true;
        target.setCoords();
      }
    }
    vGuide.visible = snapped && horizontal && !isObjectSnap;
    hGuide.visible = snapped && vertical && !isObjectSnap;
    objVGuide.visible = snapped && horizontal && isObjectSnap;
    objHGuide.visible = snapped && vertical && isObjectSnap;
    fabricCanvas.requestRenderAll();
  });

  // Double-click a photo to crop it; double-click again to leave. Double-click
  // TEXT to focus its field straight away — not in-canvas WYSIWYG (text is
  // drawn on the real canvas, the proxy is an invisible box only), but the
  // panel field the artboard already updates from live as you type.
  fabricCanvas.on('mouse:dblclick', opt => {
    const target = opt.target;
    const id = target && getIdForProxy(target);
    if (id && target._layerType === 'text') {
      window.__tvDesktopEditor?.selectLayerTab?.(id);
      window.__tvDesktopNav?.showDrawerPane?.('settings');
      // Every other showDrawerPane call in the app follows it with
      // syncCtxToolbar() so the toolbar's active/highlighted state matches
      // the pane it now shows — this one didn't, so the toolbar could keep
      // reading a stale pane (e.g. still showing Replace highlighted after
      // the pane had already moved to settings). Reported.
      window.__tvDesktopNav?.syncCtxToolbar?.();
      requestAnimationFrame(() => {
        const input = document.getElementById(`${id}Input`);
        if (input) { input.focus(); input.select?.(); }
      });
      return;
    }
    if (!id || target._layerType !== 'photo') { exitCropMode(); return; }
    setCropMode(isCropMode(id) ? null : id);
  });
  // Clicking empty canvas, or selecting anything else, leaves crop mode. A
  // crop is committed continuously, so there is nothing to confirm on exit.
  fabricCanvas.on('mouse:down', opt => {
    if (!cropModeId) return;
    const id = opt.target && getIdForProxy(opt.target);
    if (id !== cropModeId) exitCropMode();
  });

  fabricCanvas.on('mouse:up', () => {
    vGuide.visible = false;
    hGuide.visible = false;
    objVGuide.visible = false;
    objHGuide.visible = false;
    // The guides double as crop-edge indicators, so put them back where the
    // centre-snap handler expects to find them.
    vGuide.set({ x1: artW() / 2, x2: artW() / 2 });
    hGuide.set({ y1: artH() / 2, y2: artH() / 2 });
    if (deferredPanelOpen) { const fn = deferredPanelOpen; deferredPanelOpen = null; fn(); }
    fabricCanvas.requestRenderAll();
  });
  // Fabric inserts its wrapper where the original <canvas> was, i.e. inside
  // #stageWrap — which is exactly the artboard and is clipped to it. The
  // overlay has to span the whole pane instead, so it is reparented once here.
  // Being outside #stageWrap also means it is unaffected by the CSS zoom
  // sizing applied to the wrap; its own dimensions come from overlayViewport().
  if (fabricCanvas.wrapperEl && overlayHostEl()) overlayHostEl().appendChild(fabricCanvas.wrapperEl);
  resizeToMatchRealCanvas();
  // The overlay is pinned to the pane, so scrolling a zoomed-in artboard moves
  // the artboard beneath it and the mapping has to follow.
  paneEl()?.addEventListener('scroll', () => resizeToMatchRealCanvas(), { passive: true });
  // The pane's own size feeds the overlay's dimensions.
  if (window.ResizeObserver && paneEl()) {
    new ResizeObserver(() => resizeToMatchRealCanvas()).observe(paneEl());
  }
  // Call order here doesn't determine the final stack — enforceZOrder() does
  // (see its comment: photo proxies are gated on async media load and often
  // aren't actually added to the canvas until well after this first pass, so
  // add-order alone can't be trusted). Each of these three calls ends with
  // its own enforceZOrder(), so whichever one runs last on any given boot
  // still leaves photo/text/wave in the correct bottom-to-top stack.
  rebuildPhotoProxies();
  rebuildImageProxies();
  rebuildTextProxies();
  buildWaveProxy();
  buildToolbar();
  ensureTextFontsLoaded();
  fabricCanvas.on('selection:created', notifySelection);
  fabricCanvas.on('selection:updated', notifySelection);
  fabricCanvas.on('selection:created', captureInitialState);
  fabricCanvas.on('selection:updated', captureInitialState);
  fabricCanvas.on('selection:created', positionToolbar);
  fabricCanvas.on('selection:updated', positionToolbar);
  fabricCanvas.on('selection:cleared', hideToolbar);
  // Dragging/scaling/rotating a multi-selection fires 'object:modified' on
  // the ActiveSelection itself — none of the per-proxy `.on('modified', ...)`
  // commit handlers bound at each proxy's creation ever run, since those are
  // registered on the individual member objects, not the group. Without
  // this, a group drag silently did nothing: the selection outline visibly
  // moved (that's Fabric's own group transform), but no layer's x/y ever
  // persisted, so it snapped back to its start position on the next reload.
  fabricCanvas.on('object:modified', opt => {
    if (opt.target?.type === 'activeselection') commitGroupModified();
  });
  fabricCanvas.on('object:moving', scheduleToolbarPosition);
  fabricCanvas.on('object:scaling', scheduleToolbarPosition);
  fabricCanvas.on('object:rotating', scheduleToolbarPosition);

  // ── Hover border ──────────────────────────────────────────────────────
  // Every proxy is fully transparent, so before this there was no way to tell
  // what you were about to click without clicking it. Canva and Polotno both
  // outline on hover; this is that.
  const setHover = (next) => {
    if (hoverProxy === next) return;          // no repaint if nothing moved
    hoverProxy = next;
    fabricCanvas.requestRenderAll();
  };
  fabricCanvas.on('mouse:over', (opt) => {
    // Fabric 7 fires this for the canvas background with no target.
    setHover(opt?.target || null);
  });
  fabricCanvas.on('mouse:out', () => setHover(null));
  // mouse:out is unreliable once a drag starts, and a drag ending off the
  // object never fires it at all — so clear on every other exit too, or a
  // stale outline sticks to a layer the pointer has long left.
  fabricCanvas.on('mouse:down', () => setHover(null));
  fabricCanvas.on('object:moving', () => setHover(null));
  fabricCanvas.on('selection:created', () => setHover(null));
  fabricCanvas.on('selection:updated', () => setHover(null));
  fabricCanvas.upperCanvasEl?.addEventListener('mouseleave', () => setHover(null));

  // Drawn in after:render rather than as an object — see the note on
  // hoverProxy. _renderControls applies the viewport transform itself, so this
  // is the one path needing no artboard->pane maths, and it follows rotation
  // and zoom for free.
  fabricCanvas.on('after:render', () => {
    if (!hoverProxy || !hoverProxy.canvas) return;
    if (hoverProxy === fabricCanvas.getActiveObject()) return;  // already outlined
    if (cropModeId !== null) return;            // cropBorder owns the frame
    const id = getIdForProxy(hoverProxy);
    if (!id) return;
    // Locked layers still hover — they are selectable by design — but read as
    // not-editable rather than pretending they can be dragged.
    const locked = getLayerLockedState(id);
    const ctx = fabricCanvas.contextContainer;

    // Hover outlines the GLYPHS, not the text frame. A proxy's width is
    // layer.wrapWidth * canvasWidth, routinely far wider than a short centred
    // line, so outlining it drew a rectangle unrelated to the words — while
    // layers with no wrapWidth (frame IS ink) looked right. Hence "works on
    // some, weird on others".
    //
    // Restored below, before anything else reads it: the frame stays
    // authoritative for hit-testing and persistence. Tightening the proxy
    // itself corrupted layer.y on every drag commit once before.
    let frameWidth = null;
    let frameLeft = null;
    const textLayer = deps.textLayers?.[id];
    if (textLayer) {
      const block = deps.measureLayerTextBlock?.(textLayer);
      if (block?.inkW && block.inkW < hoverProxy.width) {
        frameWidth = hoverProxy.width;
        // Narrowing `width` alone is not enough: the proxy is originX:'center',
        // so it pulls both edges in and slides the outline off whichever edge
        // the text is aligned to (measured: ~11px right on a left-aligned
        // layer, and the same the other way on a right-aligned one — only
        // centred text was ever correct). See inkCenterOffset.
        frameLeft = hoverProxy.left;
        hoverProxy.left += inkCenterOffset({
          frameWidth,
          inkWidth: block.inkW,
          align: textLayer.align ?? deps.getTextAlignMode?.() ?? 'left',
        });
        hoverProxy.width = block.inkW;
      }
    }

    ctx.save();
    if (locked) ctx.setLineDash([4, 3]);
    hoverProxy._renderControls(ctx, {
      hasControls: false,
      borderColor: locked ? 'rgba(22,24,29,.45)' : accentColor(),
    });
    ctx.restore();

    // Both restored, not just width: `left` is what writeTextProxyBack and
    // scheduleLiveTextUpdate derive layer.x from, so leaving the drawing-only
    // shift on the proxy would bake it into the layer on the next drag commit.
    if (frameWidth !== null) hoverProxy.width = frameWidth;
    if (frameLeft !== null) hoverProxy.left = frameLeft;
  });
}

// Real root cause of the text proxy box being measurably wrong (traced via
// live metrics: document.fonts.check() came back false for the template's
// actual custom fonts — e.g. "Instrument Serif" — at the moment
// syncTextProxyFromLayer measured them, so ctx.measureText() silently used a
// fallback system font's ascent/descent instead of the real one). All fonts
// are declared via one big Google Fonts @import with `display=swap`
// (styles.css) — a font already IN that stylesheet isn't necessarily
// fetched yet; the browser only fetches an @font-face once something
// actually asks to use it, and a plain `document.fonts.ready` awaited too
// early can resolve before a template's own fonts have even started
// downloading. document.fonts.load() explicitly requests each font this
// template's layers actually use and resolves once it's really available,
// which is what rebuildTextProxies' remeasurement needs to be correct.
async function ensureTextFontsLoaded() {
  if (!deps?.textLayers || !document.fonts) return;
  const specs = new Set(
    Object.values(deps.textLayers).map(layer => {
      const { fontFamily, fontWeight, fontStyle } = deps.getLayerFontProps(layer);
      // Weight/style included, not just size+family: a layer set to bold
      // requests the family's bold face specifically. Omitting it defaults to
      // 400, which for a single-weight display font (e.g. "Abril Fatface" —
      // no true bold file exists) resolves near-instantly against whatever's
      // already cached, giving a false "ready" signal while the browser is
      // still synthesizing the actual rendered weight.
      return `${fontStyle} ${fontWeight} 16px ${fontFamily}`;
    })
  );
  await Promise.all([...specs].map(spec => document.fonts.load(spec).catch(() => {})));
  rebuildTextProxies();
  // Confirmed live: a text proxy's height stayed measurably wrong (~150px
  // short on a 3-line block) minutes after load, with the per-font load()
  // calls above having already resolved — the real, correctly-loaded font
  // was available (the rendered text on canvas used it correctly throughout)
  // but this rebuild pass never re-ran with it. document.fonts.ready is the
  // browser's own authoritative "all font-loading activity has settled"
  // signal — awaited too EARLY it can resolve before the load() calls above
  // even started (see this function's leading comment, from a prior fix),
  // but awaited AFTER them — once those fetches are already in flight — it's
  // a safety net that doesn't depend on correctly guessing every spec string
  // this file's font-loading approach might miss.
  await document.fonts.ready;
  rebuildTextProxies();
}

// Reverse lookup used both by the nav-sync bridge and the toolbar — finds
// the layer id whose proxy is the given Fabric object (or null for the wave
// proxy's own case, id 'wave', or no match at all).
function getIdForProxy(proxy) {
  if (!proxy) return null;
  return [...proxyById.entries()].find(([, p]) => p === proxy)?.[0] ?? null;
}

// Members of a multi-selection, resolved back to layer ids. An
// ActiveSelection itself has no entry in proxyById — it's a Fabric-internal
// grouping object, not one of our proxies — but its member objects are
// ordinary proxies once you walk into it via getObjects(). Returns null for
// a single selection or none at all, so callers can bail in one check.
function getMultiSelectionMembers() {
  const active = fabricCanvas?.getActiveObject();
  if (!active || active.type !== 'activeselection') return null;
  return active.getObjects()
    .map(proxy => ({ proxy, id: getIdForProxy(proxy), layerType: proxy._layerType }))
    .filter(m => m.id);
}

// Fabric → nav bridge: when a proxy is selected directly on canvas (click or
// programmatic), tell desktop-editor.js's nav to highlight the matching row
// and switch the settings panel. selectProxy() (below) guards against calling
// setActiveObject on an already-active proxy, so this doesn't loop forever
// against the nav→Fabric bridge in selectLayerTab.
//
// Deferred one frame, deliberately: `selection:created` fires synchronously
// inside Fabric's OWN mousedown handling — BEFORE the matching mouseup of
// the same click. selectLayerTab() swaps the right-hand settings panel's
// content, which reflows the page layout and can shift the canvas's actual
// on-screen position (confirmed live: getBoundingClientRect().left measured
// differently across two clicks, panel content differs). If that reflow runs
// synchronously between this mousedown and its mouseup, Fabric's OWN pointer
// math (which re-measures the canvas's position fresh on every event, no
// caching bug involved) computes a genuinely different point for the mouseup
// than for the mousedown — reproduced live: mousedown on the wave correctly
// resolved target='wave', but by mouseup the canvas had shifted enough that
// the same click coordinates landed back on 'photo', silently reverting the
// selection the instant it was made. Deferring the panel swap to the next
// frame keeps the current gesture's coordinate frame stable through its own
// mouseup (and any immediately-following mousemove, e.g. drag-to-rotate
// starting on an unselected object).
// setTimeout, not requestAnimationFrame: rAF callbacks are suspended entirely
// while a tab is backgrounded/not visible, which would leave the nav pane
// permanently out of sync with an active selection made before backgrounding
// (confirmed while testing this exact fix — rAF never fired in a background
// tab even after several seconds). setTimeout(0) achieves the same goal —
// run after the current click's full synchronous event-handling burst has
// finished — without that visibility dependency.
let pendingSelectionSync = null;
// Set by notifySelection when a selection came from a real canvas gesture;
// flushed by the mouse:up handler once that gesture (click or drag) ends.
let deferredPanelOpen = null;
function notifySelection(opt) {
  // Checked FIRST, before resolving opt.selected[0]: for a group-selection
  // event, opt.selected lists the individual MEMBER proxies Fabric just
  // added, not the ActiveSelection itself — so opt.selected[0] resolves to a
  // real single id even when 2+ objects are selected. Falling through to the
  // single-id path below with that id fires the deferred selectLayerTab(id)
  // -> selectProxy(id) -> setActiveObject(singleProxy), which silently
  // collapses the whole group back down to one object. Confirmed live: a
  // forced 2-object ActiveSelection consistently dropped to 1 within the
  // same tick this handler's deferred timeout ran.
  if ((fabricCanvas?.getActiveObjects().length || 0) > 1) {
    if (pendingSelectionSync) { clearTimeout(pendingSelectionSync); pendingSelectionSync = null; }
    window.__tvDesktopNav?.syncCtxToolbar?.();
    return;
  }
  // getActiveObject() as the fallback: `opt.selected` is not populated on
  // every selection event Fabric emits, and when it was missing this returned
  // early — leaving the artboard showing a selection box with no matching row
  // in the Layers list and a toolbar describing something else. Reported.
  const target = opt?.selected?.[0] || fabricCanvas?.getActiveObject();
  if (!target) return;
  const id = getIdForProxy(target);
  if (!id) return;
  if (pendingSelectionSync) clearTimeout(pendingSelectionSync);
  const openPanel = () => {
    window.__tvDesktopEditor?.selectLayerTab?.(id);
    // Canvas selection of text, the wave, or a shape opens its edit settings
    // too — same reasoning and bridge as the Layers-list row click in
    // desktop-editor.js. Photo/image-with-media stays on the toolbar-driven
    // flow (Replace can leave it deliberately empty); a shape never has an
    // empty state, so there is always something to show.
    if (target._layerType === 'text' || id === 'wave' || deps?.imageLayerOf?.(id)?.shape) {
      window.__tvDesktopNav?.showDrawerPane?.('settings');
      // See the matching comment on the dblclick handler above: showDrawerPane
      // alone leaves the toolbar showing whatever pane was active before this
      // call, since nothing else here re-renders it against the new one.
      window.__tvDesktopNav?.syncCtxToolbar?.();
    }
  };
  // opt.e present means this selection came from an actual canvas pointer
  // gesture (click or click-and-drag) — defer opening the panel to that
  // gesture's own mouse:up (flushed via deferredPanelOpen below) rather than
  // firing on a fixed timer. A plain click's mouseup follows its mousedown
  // within the same tick or two, so this is imperceptible; a click that
  // turns into a drag no longer opens the panel — and reflows the layout,
  // shifting the canvas under the cursor — before the drag has even started.
  // Reported: click-and-drag in one motion on a fresh page load snapped the
  // canvas sideways mid-gesture.
  //
  // Programmatic selection (opt.e absent — e.g. a Layers-panel row click
  // driving selectProxy()) has no corresponding canvas mouseup to defer to,
  // so it keeps the original immediate-via-microtask behaviour.
  if (opt?.e) {
    deferredPanelOpen = openPanel;
  } else {
    pendingSelectionSync = setTimeout(() => { pendingSelectionSync = null; openPanel(); }, 0);
  }
}

// Nav → Fabric bridge: exposed on window so desktop-editor.js's selectLayerTab
// can drive Fabric's active object without the two modules importing each
// other. Guarded to no-op when the proxy is already active, both to avoid
// redundant work and to break the cycle with notifySelection() above.
export function selectProxy(id) {
  if (!fabricCanvas) return;
  let proxy = proxyById.get(id);
  // Self-heal: a proxy can be missing here because an earlier rebuild pass
  // caught this layer's media not-yet-loaded and dropped it (confirmed via
  // a real stack trace during investigation — an async settings/geometry
  // pass racing the image's own decode), with nothing afterward to rebuild
  // it — a real reported bug ("select the photo layer, nothing happens").
  // The exact timing is hard to pin to one call site, so retry the rebuild
  // right here instead: harmless no-op if the proxy already exists or the
  // layer's media genuinely isn't ready yet.
  if (!proxy) {
    if (deps?.isPhotoLayer?.(id)) rebuildPhotoProxies();
    else if (deps?.isImageLayer?.(id)) rebuildImageProxies();
    else if (deps?.isTextLayer?.(id)) rebuildTextProxies();
    proxy = proxyById.get(id);
  }
  if (fabricCanvas.getActiveObject() === proxy) return;
  // A hidden layer must not be selectable from the nav either. Fabric's
  // `selectable`/`evented` flags (set by interactivityFlags) only govern
  // hit-testing, so setActiveObject bypasses them entirely — clicking a hidden
  // layer's nav row drew its selection box and handles over content it is not
  // even rendering. Locked layers ARE still selectable on purpose: the floating
  // toolbar's unlock button is how you get them back.
  if (proxy && !getLayerVisibleState(id)) {
    _pendingSelectId = null;
    if (fabricCanvas.getActiveObject()) {
      fabricCanvas.discardActiveObject();
      fabricCanvas.renderAll();
    }
    return;
  }
  if (!proxy) {
    // The requested layer has no proxy (its media is still decoding, typically
    // right after an upload). Do NOT leave the previous layer's proxy active:
    // the settings panel has already switched, so the canvas would be showing
    // and DRAGGING a different layer than the one the panel describes.
    //
    // That is the reported "added a new image, set it to inset, and when I drag
    // it acts like a FULL" — the drag was moving the primary cover background,
    // whose selection box is also why the purple outline was nowhere near the
    // new image. Confirmed from a live capture: the active object was id
    // 'photo' with fit 'cover' and a 3413x1920 box, while the panel showed a
    // 3000x3000 inset layer.
    //
    // markPendingSelection lets the rebuild that follows the media load finish
    // the job, so the layer ends up selected rather than merely not-wrong.
    _pendingSelectId = id;
    if (fabricCanvas.getActiveObject()) {
      fabricCanvas.discardActiveObject();
      fabricCanvas.renderAll();
    }
    return;
  }
  _pendingSelectId = null;
  fabricCanvas.setActiveObject(proxy);
  fabricCanvas.renderAll();
}

// The layer the UI asked to select before its proxy existed. Claimed by
// resolvePendingSelection() once a rebuild produces one.
let _pendingSelectId = null;

function resolvePendingSelection() {
  if (!_pendingSelectId || !fabricCanvas) return;
  const proxy = proxyById.get(_pendingSelectId);
  if (!proxy) return;
  // Only if the user has not selected something else in the meantime — this
  // must complete an intent, never override a newer one.
  if (fabricCanvas.getActiveObject()) { _pendingSelectId = null; return; }
  const id = _pendingSelectId;
  _pendingSelectId = null;
  selectProxy(id);
}
window.__fabricOverlaySelectProxy = selectProxy;

// True once the Fabric overlay canvas exists — callers use this to know
// the overlay now owns interaction (e.g. to short-circuit native on-canvas
// text dragging so the same drag isn't processed twice).
function cropMediaElement(id) {
  const l = deps?.photoLayers?.[id];
  // _decodeCanvas first: for video it holds the current decoded frame, and a
  // raw <video> element would paint whatever frame it happens to be showing.
  return l?._decodeCanvas || l?._imgEl || l?._videoEl || null;
}

function removeCropDecor() {
  for (const o of [cropGhost, cropKeep, cropBorder]) if (o) fabricCanvas?.remove(o);
  cropGhost = null;
  cropKeep = null;
  cropBorder = null;
}

/**
 * Repaint the crop decoration: the full picture, dimmed, everywhere EXCEPT the
 * kept region, plus a bright outline around the kept region.
 *
 * The hole is an inverted clipPath rather than a dark scrim over the outside.
 * That matters: a scrim would also dim the layers beneath, so a photo cropped
 * over a busy background would look like the whole composition had faded. This
 * way the kept region is the untouched artboard and only the overhang is ghosted.
 */
function updateCropDecor() {
  if (!fabricCanvas || !deps) return;
  removeCropDecor();
  const id = cropModeId;
  if (!id) { fabricCanvas.requestRenderAll(); return; }
  const layer = deps.photoLayers?.[id];
  const media = deps.getPhotoLayerMediaSize?.(id);
  const el = cropMediaElement(id);
  if (!layer?.frame || !media?.width || !el) return;

  const d = deps.drawRectFromPhotoLayer(layer, artW(), artH(), media.width, media.height);
  const f = {
    x: layer.frame.x * artW(), y: layer.frame.y * artH(),
    w: layer.frame.w * artW(), h: layer.frame.h * artH(),
  };
  const angle = layer.rotation || 0;
  // Centre origins and a shared angle, so a rotated layer's ghost, hole and
  // outline all pivot the same way the renderer does.
  const hole = new fabric.Rect({
    left: f.x + f.w / 2, top: f.y + f.h / 2, width: f.w, height: f.h,
    originX: 'center', originY: 'center', angle,
    absolutePositioned: true, inverted: true,
  });
  cropGhost = new fabric.Image(el, {
    left: d.left + d.width / 2, top: d.top + d.height / 2,
    originX: 'center', originY: 'center', angle,
    scaleX: d.width / media.width, scaleY: d.height / media.height,
    opacity: 0.4,
    selectable: false, evented: false, excludeFromExport: true,
    clipPath: hole,
  });
  // The KEPT region, painted at full strength.
  //
  // Necessary because a frame may extend past the artboard, and the artboard
  // canvas can only paint within itself — so relying on it to show through the
  // hole left a bright border drawn around nothing out there. Painting the kept
  // region here makes the preview independent of the artboard's own clip.
  //
  // Inside the artboard this duplicates what is already rendered. The one
  // visible difference is that it is the raw media, without grading or FX; that
  // is a fair trade for a transient mode, and it is what Canva shows too.
  cropKeep = new fabric.Image(el, {
    left: d.left + d.width / 2, top: d.top + d.height / 2,
    originX: 'center', originY: 'center', angle,
    scaleX: d.width / media.width, scaleY: d.height / media.height,
    selectable: false, evented: false, excludeFromExport: true,
    clipPath: new fabric.Rect({
      left: f.x + f.w / 2, top: f.y + f.h / 2, width: f.w, height: f.h,
      originX: 'center', originY: 'center', angle, absolutePositioned: true,
    }),
  });

  cropBorder = new fabric.Rect({
    left: f.x + f.w / 2, top: f.y + f.h / 2, width: f.w, height: f.h,
    originX: 'center', originY: 'center', angle,
    fill: 'transparent', stroke: '#ffffff', strokeWidth: 2 * screenPxFactor(),
    strokeUniform: true,
    selectable: false, evented: false, excludeFromExport: true,
  });
  fabricCanvas.add(cropGhost, cropKeep, cropBorder);
  // Behind the proxies so handles stay grabbable and on top.
  // Reverse order: each call puts its object at the very back, so sending the
  // kept region first and the ghost second leaves the ghost underneath it.
  for (const o of [cropKeep, cropGhost]) {
    if (fabricCanvas.sendObjectToBack) fabricCanvas.sendObjectToBack(o);
    else o.sendToBack?.();
  }
  fabricCanvas.requestRenderAll();
}

export function isCropMode(id) { return cropModeId !== null && (id === undefined || cropModeId === id); }

export function setCropMode(id) {
  if (cropModeId === id) return;
  cropModeId = id;
  rebuildPhotoProxies();
  if (id) selectProxy(id);
  updateCropDecor();
}

export function exitCropMode() { setCropMode(null); }

export function isFabricOverlayActive() {
  return !!fabricCanvas;
}

// ── Artboard extent ─────────────────────────────────────────────────────
// The ARTBOARD is the exported frame (1080x1920 et al). Every layer
// coordinate is a fraction of it, every snap and clamp is measured against
// it, and it is what the real render canvas draws.
//
// Today the Fabric overlay canvas happens to be exactly the same size, so
// `fabricCanvas.width` and "artboard width" are interchangeable — which is
// precisely the trap: there were 28 places reading `fabricCanvas.width` where
// every single one meant the artboard. The moment the overlay canvas grows
// past the artboard (so selection handles can be drawn outside it, the way
// Canva shows a half-off-canvas element), all 28 would silently start
// measuring against the wrong box, and the failures would be spread across
// proxy geometry, the centre-snap guides, the wave anchor and wrap width.
//
// Reading the artboard from the real render canvas instead makes the
// distinction explicit and keeps it correct by construction.
function artW() { return deps?.realCanvas?.width || fabricCanvas?.width || 0; }
function artH() { return deps?.realCanvas?.height || fabricCanvas?.height || 0; }

// ── Overlay viewport ────────────────────────────────────────────────────
// The overlay canvas is sized to the VISIBLE PANE (the checkerboard area), in
// screen pixels. Its viewportTransform then maps artboard coordinates onto
// that pane: scale = the artboard's current CSS scale, translate = where the
// artboard's top-left sits inside the pane.
//
// It was previously artboard-sized plus a fixed 30% margin, which bore no
// relation to how much was actually on screen — so a selection box could be
// clipped by the edge of the overlay's own bitmap. Measured at 25% zoom: the
// overlay covered 428x636 of a 688x816 pane, which is why a rotated
// background's outline showed as disconnected fragments and a layer dragged
// right lost its handles entirely.
//
// Sizing to the pane also costs far less. Denominated in artboard units, the
// old scheme needed a 3456x5136 backing store (17.8 MP) at 25% and grew as you
// zoomed OUT; the pane is 0.56 MP and constant at every zoom level.
//
// Proxies stay in artboard coordinates throughout — as before, the mapping
// lives in exactly one place.
function paneEl() { return document.getElementById('previewStage'); }
// The overlay is parented here — OUTSIDE the scrolling pane — deliberately.
// An absolutely-positioned child of a scroll container contributes to that
// container's scrollable overflow, so an overlay sized to cover the pane makes
// the pane scrollable by its own size: measured 859px of phantom horizontal
// overflow at Fit, i.e. scrollbars appearing when the whole artboard was
// comfortably visible. Anchoring to the non-scrolling column removes the
// feedback entirely.
function overlayHostEl() { return document.querySelector('.preview-col'); }

function overlayViewport() {
  const pane = paneEl();
  const wrap = deps?.realCanvas?.parentElement;
  if (!pane || !wrap || !artW()) return null;
  const host = overlayHostEl();
  if (!host) return null;
  const pr = pane.getBoundingClientRect();
  const wr = wrap.getBoundingClientRect();
  const hr = host.getBoundingClientRect();
  return {
    width: Math.max(1, Math.round(pr.width)),
    height: Math.max(1, Math.round(pr.height)),
    scale: wr.width / artW(),
    // Artboard offset within the overlay, which is aligned to the pane.
    tx: wr.left - pr.left,
    ty: wr.top - pr.top,
    // Where the overlay sits inside its non-scrolling host.
    left: pr.left - hr.left,
    top: pr.top - hr.top,
  };
}

function resizeToMatchRealCanvas() {
  if (!fabricCanvas || !deps?.realCanvas) return;
  const v = overlayViewport();
  if (!v) return;
  fabricCanvas.setDimensions({ width: v.width, height: v.height });
  // artboard -> pane. Every proxy stays in artboard coordinates; this is the
  // only place the mapping exists, which is what keeps the artW()/artH() call
  // sites correct.
  fabricCanvas.setViewportTransform([v.scale, 0, 0, v.scale, v.tx, v.ty]);
  if (fabricCanvas.wrapperEl) {
    fabricCanvas.wrapperEl.style.left = `${v.left}px`;
    fabricCanvas.wrapperEl.style.top = `${v.top}px`;
  }
  const guideWidth = 2 * screenPxFactor();
  if (vGuide) vGuide.set({ x1: artW() / 2, x2: artW() / 2, y2: artH(), strokeWidth: guideWidth });
  if (hGuide) hGuide.set({ y1: artH() / 2, y2: artH() / 2, x2: artW(), strokeWidth: guideWidth });
  fabricCanvas.renderAll();
}

// Everything Fabric draws lives in the canvas's internal pixel space (matching
// the real render canvas, e.g. 1080×1920) and is then CSS-shrunk to the stage's
// on-screen size — usually ~1/3. Control sizes are specified in canvas pixels,
// so without compensation a 12px corner handle renders at ~4px on screen:
// nearly invisible and nearly ungrabbable. This factor converts "intended
// screen px" into canvas px. Recomputed on every geometry change since the
// stage's CSS size shifts with aspect ratio and window size.
function screenPxFactor() {
  const s = getCssScale();
  return s > 0 ? 1 / s : 1;
}

// The prototype's applyObjectControls, ported: circle corner handles
// (white fill, purple stroke), purple selection border, side/edge handles
// REMOVED so non-uniform stretch isn't just locked but unreachable, and the
// single bottom rotate handle with its connector line. `rotatable: false`
// (wave) hides the rotate handle entirely instead.
// Canva's side (edge-midpoint) handles render as elongated pills, not
// squares — Fabric only lets cornerStyle:'circle' affect CORNER controls;
// mt/mb/ml/mr always draw as plain rects unless given their own `render`
// callback. Sized off fabricObject.cornerSize (kept in sync with
// screenPxFactor() by refreshControlSizing) rather than a fixed px value,
// so the pill stays crisp and proportionate across CSS scale/aspect-ratio
// changes — a fixed size would look right at one canvas scale and wrong at
// another, exactly the class of bug screenPxFactor exists to avoid.
function renderPillControl(vertical) {
  return function (ctx, left, top, styleOverride, fabricObject) {
    const unit = fabricObject.cornerSize || 12;
    const w = vertical ? unit * 0.55 : unit * 1.4;
    const h = vertical ? unit * 1.4 : unit * 0.55;
    const r = Math.min(w, h) / 2;
    ctx.save();
    ctx.translate(left, top);
    ctx.rotate(fabric.util.degreesToRadians(fabricObject.angle));
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = accentColor();
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + r, -h / 2);
    ctx.lineTo(w / 2 - r, -h / 2);
    ctx.arcTo(w / 2, -h / 2, w / 2, -h / 2 + r, r);
    ctx.lineTo(w / 2, h / 2 - r);
    ctx.arcTo(w / 2, h / 2, w / 2 - r, h / 2, r);
    ctx.lineTo(-w / 2 + r, h / 2);
    ctx.arcTo(-w / 2, h / 2, -w / 2, h / 2 - r, r);
    ctx.lineTo(-w / 2, -h / 2 + r);
    ctx.arcTo(-w / 2, -h / 2, -w / 2 + r, -h / 2, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };
}

function applyProxyControls(proxy, { rotatable = true, sides = false } = {}) {
  proxy.set({
    cornerStyle: 'circle',
    cornerColor: '#ffffff',
    cornerStrokeColor: accentColor(),
    borderColor: accentColor(),
    transparentCorners: false,
    // Screen pixels directly. Fabric draws controls after resetting the
    // viewport transform, and the overlay canvas is now denominated in screen
    // px, so these need no zoom compensation at all — which is the main
    // simplification the pane-sized overlay buys. They previously had to be
    // recomputed on every zoom step to hold a constant apparent size.
    cornerSize: 12,
    touchCornerSize: 24,
    borderScaleFactor: 1.5,
  });
  proxy.controls.ml.render = renderPillControl(true);
  proxy.controls.mr.render = renderPillControl(true);
  proxy.controls.mt.render = renderPillControl(false);
  proxy.controls.mb.render = renderPillControl(false);
  if (rotatable) proxy.controls = { ...proxy.controls, mtr: bottomRotateControl };
  proxy.setControlsVisibility({
    mt: sides, mb: sides, ml: sides, mr: sides,
    mtr: rotatable,
    tl: true, tr: true, bl: true, br: true,
  });
}

// Re-derive every size that was computed from the CSS scale — called from
// onFrameGeometryChanged, since both the canvas's internal dimensions and its
// on-screen CSS size change on aspect-ratio switches.
// Control sizes are zoom-independent now (see applyProxyControls), so the only
// thing still needing re-derivation is object-space geometry: the guide lines,
// whose stroke width IS scaled by the viewport transform.
function refreshControlSizing() {
  if (bottomRotateControl) bottomRotateControl.offsetY = ROTATE_HANDLE_OFFSET_Y;
  const guideWidth = 2 * screenPxFactor();
  if (vGuide) vGuide.set({ strokeWidth: guideWidth });
  if (hGuide) hGuide.set({ strokeWidth: guideWidth });
}

// The artboard's on-screen SIZE changed but nothing about the scene did —
// i.e. a zoom step or a window resize. Deliberately much lighter than
// onFrameGeometryChanged: no setDimensions (which clears Fabric's active
// object as a side effect, so a zoom would drop the user's selection), and no
// proxy rebuilds (nothing about the layer data moved).
//
// What genuinely has to be redone is every size that was derived from the CSS
// scale — handle sizes, the border width, the rotate handle's offset and the
// guide lines — because those are specified in canvas-internal px and are
// meant to hold a constant APPARENT size on screen. Without this, zooming in
// makes the handles balloon and zooming out makes them vanish.
export function onViewportScaleChanged() {
  if (!fabricCanvas || !deps) return;
  // The artboard's scale and its offset within the pane both changed, so the
  // whole viewport mapping is re-derived. Still much lighter than
  // onFrameGeometryChanged: no proxy rebuilds, and setDimensions here is a
  // no-op unless the pane itself resized.
  resizeToMatchRealCanvas();
  refreshControlSizing();
  proxyById.forEach(proxy => proxy.setCoords());
  scheduleToolbarPosition();
  fabricCanvas.requestRenderAll();
}

export function onFrameGeometryChanged() {
  // Captured before anything below runs: resizeToMatchRealCanvas()'s
  // setDimensions() call clears Fabric's own active-object tracking as a
  // side effect, even when called with the SAME width/height (true for
  // most onFrameGeometryChanged triggers — e.g. a photo's Full/Inset
  // toggle never actually changes canvas pixel dimensions, but still
  // routes through here). Without capturing this first, there'd be no way
  // to tell afterward whether the selection was really lost (layer
  // deleted) or just discarded as a side effect of an unrelated resize —
  // a real reported bug: switching Full->Inset silently dropped the
  // selection and left the layer unclickable until selecting something
  // else and back.
  const previousActiveId = getIdForProxy(fabricCanvas?.getActiveObject());
  resizeToMatchRealCanvas();
  refreshControlSizing();
  // See initFabricOverlay: photo before text so text proxies stay on top.
  rebuildPhotoProxies();
  rebuildImageProxies();
  rebuildTextProxies();
  repositionWaveProxy();
  // A rebuild can drop the proxy that was active (e.g. a real delete just
  // ran and removed its layer) or leave it in place at a new on-screen
  // position (e.g. an aspect-ratio switch). Follow either outcome so the
  // toolbar never points at a stale/removed selection.
  syncToolbarAfterGeometryChange(previousActiveId);
  // Loading a template can introduce fonts nothing on the page has asked
  // for yet — re-check and re-measure once they're actually available (see
  // ensureTextFontsLoaded's comment).
  ensureTextFontsLoaded();
}

// Thin binders over the pure math in text-box-math.js — they supply the three
// pieces of ambient state the pure functions deliberately don't reach for:
// the canvas dimensions, the app's global default text alignment, and the
// layer's topInsetFrac (how far the ink-hugging box top sits above the draw
// anchor, as a fraction of height — scale-invariant, so measuring the block
// mid-gesture is safe; see measureLayerTextBlock). Both binders read the SAME
// topInsetFrac so the center<->anchor round-trip stays an exact inverse.
function topInsetFracOf(layer) {
  return deps.measureLayerTextBlock?.(layer)?.topInsetFrac || 0;
}

function textCenterFromLayer(layer, w, h) {
  return pureTextCenterFromLayer(
    layer, w, h, artW(), artH(), deps.getTextAlignMode?.() ?? 'left', topInsetFracOf(layer)
  );
}

function textLayerFromCenter(layer, centerX, centerY, w, h) {
  return pureTextLayerFromCenter(
    layer, centerX, centerY, w, h, artW(), artH(), deps.getTextAlignMode?.() ?? 'left', 40, topInsetFracOf(layer)
  );
}

function buildTextProxy(id) {
  const layer = deps.textLayers[id];
  if (!layer) return;
  // Content/font here only need to be "close enough" to give the proxy a
  // sensible clickable bounding box — the real glyphs are still drawn by
  // the app's own canvas renderer; this proxy stays fully transparent.
  //
  // fabric.Text (not Textbox) deliberately: Textbox forces a default `width`
  // when none is given and reflow-wraps to it, which made the invisible hit
  // box far narrower than the actual (unwrapped) rendered text — clicks on
  // most of the visible text missed the proxy entirely. Text auto-sizes to
  // the real glyph metrics of each line (respecting existing "\n"s) with no
  // forced wrapping, and supports the same drag/scale/rotate controls.
  const proxy = new fabric.Text(layer.text || ' ', {
    originX: 'center',
    originY: 'center',
    fontSize: layer.size,
    ...deps.getLayerFontProps(layer),
    fill: 'transparent',
    // Fabric defaults strokeWidth to 1 and getBoundingRect includes it, which
    // put every bounds-derived snap ~0.5px out. Nothing draws this stroke.
    strokeWidth: 0,
    lockUniScaling: true,
    lockSkewingX: true,
    lockSkewingY: true,
  });
  applyProxyControls(proxy);
  // Corner handles keep doing what they always did — lockUniScaling's
  // symmetric scaleX+scaleY drives font size (fontSize * scaleX below).
  // Left/right side handles are a second, distinct action: they resize the
  // text BOX's wrap width (layer.wrapWidth) without touching font size,
  // matching the validated prototype's Textbox-based left/right handles.
  // Fabric only ever moves scaleX for a side handle regardless of
  // lockUniScaling, so the two controls stay cleanly separable by which one
  // initiated the gesture (proxy._activeCorner, captured below).
  proxy.setControlsVisibility({ ml: true, mr: true });
  proxy.on('modified', () => writeTextProxyBack(id, proxy));
  proxy.on('moving', () => scheduleLiveTextUpdate(id, proxy));
  // Gesture-start snapshot of the two values a corner drag has to move
  // TOGETHER (see scheduleLiveTextUpdate). Fabric's scaleX is cumulative
  // from gesture start, while layer.size/layer.wrapWidth are rewritten on
  // every frame of the drag — deriving frame N+1 from the already-mutated
  // frame-N value compounds geometrically (the same class of bug the wave
  // proxy's _waveSizeBaseline exists to prevent). Captured on mousedown,
  // which Fabric always fires before the first 'scaling' of that gesture.
  proxy.on('mousedown', () => {
    const l = deps.textLayers[id];
    proxy._sizeBaseline = l?.size;
    proxy._wrapWidthBaseline = l?.wrapWidth;
    // Also cleared here, not just set on 'scaling': nothing else ever resets
    // it, so a plain move or rotate right after a width-handle drag still saw
    // the previous gesture's 'mr' and took the wrap-width branch on commit —
    // re-deriving wrapWidth from a box that gesture never touched.
    proxy._activeCorner = undefined;
  });
  // Capture which control is driving this gesture directly from the event
  // (opt.transform.corner is Fabric's own public API for this) into a
  // property we own, rather than reading Fabric's internal proxy.__corner
  // later — that internal field gets reset to undefined as part of Fabric's
  // own mouse-up finalization, and empirically that reset can beat the
  // 'modified' handler below, which would silently fall through to the
  // font-size branch on every width-drag's final commit and shrink the text
  // the instant you let go (a real reported bug: dragging left/right looked
  // like it shrunk text rather than wrapping it).
  proxy.on('scaling', (opt) => {
    proxy._activeCorner = opt?.transform?.corner;
    scheduleLiveTextUpdate(id, proxy);
  });
  proxy.on('rotating', () => scheduleLiveTextUpdate(id, proxy));
  proxy._layerType = 'text';
  fabricCanvas.add(proxy);
  proxyById.set(id, proxy);
  syncTextProxyFromLayer(id, proxy);
}

// Re-derive the proxy's full transform + lock state from the layer data it
// mirrors. This is the single source-of-truth direction: the proxy always
// reflects what the data (and therefore the real renderer) says, never the
// raw end state of a gesture. Without this, any difference between the
// gesture's raw values and what actually got stored (clamps, per-ratio
// restores, slider edits, template loads) leaves the selection box drifted
// away from the rendered content.
function syncTextProxyFromLayer(id, proxy) {
  const layer = deps.textLayers[id];
  if (!layer) return;
  proxy.set({ text: layer.text || ' ', fontSize: layer.size, scaleX: 1, scaleY: 1, ...deps.getLayerFontProps(layer) });
  proxy.setCoords();
  // Override Fabric's own auto-measured width/height (computed with whatever
  // generic font Fabric defaulted to, since this proxy never sets
  // fontFamily/weight/style) with the real renderer's measurement — without
  // this the proxy's box can diverge substantially from the actual rendered
  // text block, especially with custom fonts, and the error gets amplified
  // into a visibly offset box once rotation is involved.
  const block = deps.measureLayerTextBlock(layer);
  if (block) proxy.set({ width: block.w, height: block.h });
  // Deliberately the ONLY height source here. An earlier attempt shrank the
  // box to tight ink bounds at this one spot and had to be reverted:
  // writeTextProxyBack/scheduleLiveTextUpdate compute layer.x/y back out of
  // proxy.width/height (via textLayerFromCenter), so they must stay symmetric
  // with THIS function's textCenterFromLayer call. Shrinking only here broke
  // that symmetry and corrupted layer.y a little further on every drag commit.
  // The fix went into measureLayerTextBlock itself instead (see
  // textBlockHeight in text-box-math.js) — so the renderer and the proxy now
  // move together and symmetry holds by construction, rather than being
  // patched on one side.
  const center = textCenterFromLayer(layer, proxy.width, proxy.height);
  proxy.set({
    left: center.x,
    top: center.y,
    angle: layer.rotation || 0,
    ...interactivityFlags(id),
  });
  proxy.setCoords();
}

// Live update during an active drag/scale/rotate: pushes the gesture's
// CURRENT state into the real layer data and kicks a real-canvas redraw, so
// the actual photo/text visibly follows the cursor instead of only the
// invisible Fabric selection box moving (which is all that happened before —
// nothing re-rendered the real canvas until the gesture ended). Deliberately
// does NOT call saveSettings() (that stays on 'modified' only, and is itself
// throttled) or touch whichever dimension the ACTIVE gesture itself is
// already driving (width/left during an ml/mr drag, scaleX during a corner
// drag) — overwriting those mid-gesture would fight Fabric's own drag.
// Height/top during a width-handle drag are a different story: Fabric
// never touches them for a pure ml/mr scale, so re-deriving them live from
// the newly-wrapped line count (below) doesn't fight anything — it fixes a
// real gap where only the WIDTH tracked the drag and the box's height (and
// the real text's own reflow) stayed frozen until release. Runs SYNCHRONOUSLY
// on every 'scaling' event, no rAF throttle — a previous rAF-throttled
// version (one update per animation frame) let Fabric's own box-outline
// render get visibly ahead of the throttled text reflow during a fast real
// drag (native mousemove can fire faster than one update/frame), causing
// the box to shrink while the actual text briefly stayed unwrapped and
// overflowed past it — a real reported bug, confirmed by comparing against
// the validated prototype, whose equivalent handler is also unthrottled.
// A left/right side handle (ml/mr) only ever moves scaleX, regardless of
// lockUniScaling — it's how a corner drag (uniform font-size scale) and a
// side drag (wrap-width resize, font size untouched) stay distinguishable.
// Reads the gesture-start snapshot captured in buildTextProxy's 'scaling'
// listener, not Fabric's own proxy.__corner (unsafe to read post-gesture,
// see that listener's comment).
function isWidthHandle(proxy) {
  return proxy._activeCorner === 'ml' || proxy._activeCorner === 'mr';
}

function scheduleLiveTextUpdate(id, proxy) {
  const layer = deps.textLayers[id];
  if (!layer) return;
  const w = proxy.width * proxy.scaleX, h = proxy.height * proxy.scaleY;
  const pos = textLayerFromCenter(layer, proxy.left, proxy.top, w, h);
  layer.x = pos.x;
  layer.y = pos.y;
  if (isWidthHandle(proxy)) {
    layer.wrapWidth = clampWrapWidth(w / artW());
    // Width tracks the drag directly (Fabric's own scaleX) — that part
    // was already live. Height wasn't: as more lines wrapped in, the box
    // stayed frozen at its pre-drag height while the real text visibly
    // grew past its bottom edge until release (confirmed live in the
    // prototype, same root cause here — a real reported gap: "can it
    // redraw the height in real time?"). Safe to touch height/top here
    // specifically because Fabric doesn't touch them during a pure
    // horizontal ml/mr drag (scaleY and top stay untouched by the
    // gesture itself) — this doesn't fight the drag the way touching
    // width/left would.
    const block = deps.measureLayerTextBlock(layer);
    if (block) {
      const center = textCenterFromLayer(layer, block.w, block.h);
      proxy.set({ height: block.h, top: center.y });
      proxy.setCoords();
    }
  } else {
    applyCornerScale(id, layer, proxy);
    deps.updateTextSizeUI?.(id);
  }
  layer.rotation = normalizeAngle(proxy.angle);
  deps.updateRotateUI?.(id);
  deps.kickRender();
}

// Binder over cornerScaleValues (text-box-math.js) — resolves the gesture-start
// baselines this module owns and the size range the slider owns, then writes
// the pure result back into the layer.
function applyCornerScale(id, layer, proxy) {
  const range = getTextSizeRange(id);
  const next = cornerScaleValues({
    baseSize: proxy._sizeBaseline ?? proxy.fontSize,
    baseWrapWidth: proxy._wrapWidthBaseline,
    scaleX: proxy.scaleX,
    sizeMin: range.min,
    sizeMax: range.max,
  });
  layer.size = next.size;
  if (next.wrapWidth != null) layer.wrapWidth = next.wrapWidth;
}

// Same bounds the per-layer size slider (#<id>Size) already enforces — the
// drag handle should honor the same "logical" min/max as the slider it's a
// stand-in for, not let a fast drag push font size to an unreadable extreme.
function getTextSizeRange(id) {
  return deps.getTextSizeRange ? deps.getTextSizeRange(id) : { min: 12, max: 400 };
}

function clampTextSize(id, size) {
  const range = getTextSizeRange(id);
  return Math.max(range.min, Math.min(range.max, size));
}

function writeTextProxyBack(id, proxy) {
  const layer = deps.textLayers[id];
  if (!layer) return;
  // Same as writePhotoProxyBack: the lock is enforced where data is written.
  if (getLayerLockedState(id)) { syncTextProxyFromLayer(id, proxy); return; }
  const w = proxy.width * proxy.scaleX, h = proxy.height * proxy.scaleY;
  const pos = textLayerFromCenter(layer, proxy.left, proxy.top, w, h);
  layer.x = pos.x;
  layer.y = pos.y;
  if (isWidthHandle(proxy)) layer.wrapWidth = clampWrapWidth(w / artW());
  else applyCornerScale(id, layer, proxy);
  layer.rotation = normalizeAngle(proxy.angle);
  // Snap the proxy back to exactly what was stored — if the clamps above
  // changed anything, the selection box follows the data, not the gesture.
  syncTextProxyFromLayer(id, proxy);
  deps.saveSettings();
  deps.updateRotateUI?.(id);
  deps.updateTextSizeUI?.(id);
  deps.kickRender();
  scheduleToolbarPosition();
}

// Rebuild the proxy set from the current textLayers — adds proxies for any
// text layer id that doesn't have one yet and drops proxies for ids that no
// longer exist. Kept idempotent so it's safe to call on every geometry
// change (e.g. aspect-ratio switch) without recreating unaffected proxies.
// Stacks proxies to match deps.getLayerOrder() — the same array the real
// renderer paints from (`[...layerOrder].reverse().forEach(drawVisualLayer)`:
// index 0 is topmost) — rather than the order proxies happened to be BUILT
// in. Build order only reflects call sequence, which for photo layers
// depends on async media-load timing, and doesn't distinguish one photo
// layer's stacking from another's at all — a real reported bug: an inset
// photo layer sitting visually above the full-frame background photo still
// lost every click to the background's proxy, because both were photo
// layers and enforceZOrder previously only guaranteed "all photos below all
// text," never their order relative to each other. Called at the end of
// every rebuild rather than relied upon from add-order alone (cheap — these
// fire on user actions, not every frame).
function enforceZOrder() {
  if (!fabricCanvas || !deps?.getLayerOrder) return;
  // Reversed: layerOrder[0] is topmost, and bringObjectToFront'ing in
  // bottom-to-top sequence leaves the last call (the topmost id) frontmost.
  [...deps.getLayerOrder()].reverse().forEach(id => {
    const proxy = proxyById.get(id);
    if (proxy) fabricCanvas.bringObjectToFront(proxy);
  });
  // Defensive orphan cleanup: every object this module ever adds to
  // fabricCanvas is tracked in proxyById (see the three fabricCanvas.add()
  // calls in build*Proxy above) — anything present on the canvas but NOT in
  // that map got there some other way, most plausibly a drop/rebuild pass
  // (rebuildPhotoProxies' fabricCanvas.remove()+proxyById.delete() pairing)
  // where the remove silently didn't take, leaving a stale, untracked,
  // fully-transparent object still attached to the canvas — invisible, but
  // still a real Fabric object that can still win hit-testing over the
  // live, tracked proxy underneath it depending on where it landed in the
  // stack. Matches a real reported bug: a photo layer's proxy provably
  // exists with correct, valid geometry (confirmed live) and still never
  // received a real click, while a synthetic click dispatched directly
  // still worked (bypassing whatever was silently intercepting the real
  // hit-test). Removing anything untracked can only help — every object
  // this code relies on is always re-addable from data on the next
  // rebuild pass regardless.
  const tracked = new Set(proxyById.values());
  for (const obj of [...fabricCanvas.getObjects()]) {
    if (obj === vGuide || obj === hGuide || obj === objVGuide || obj === objHGuide || obj === cropGhost || obj === cropKeep || obj === cropBorder) continue;
    if (!tracked.has(obj)) fabricCanvas.remove(obj);
  }
  fabricCanvas.renderAll();
}

export function rebuildTextProxies() {
  if (!fabricCanvas || !deps) return;
  for (const [id, proxy] of proxyById) {
    // Real, pre-existing bug found via live tracing: this loop had no guard
    // for "only touch text-owned ids" (rebuildPhotoProxies already had the
    // equivalent `if (!isPhotoLayer(id)) continue;`) — for any non-text id
    // (photo, wave), `isTextLayer(id) && textLayers[id]` is false, so it
    // fell through and deleted that proxy on every single call. Wave
    // appeared unaffected only because repositionWaveProxy() runs right
    // after in onFrameGeometryChanged() and silently rebuilds it — photo
    // has no such follow-up call and just stayed gone. Root cause of a
    // major reported bug: any photo layer became permanently unselectable
    // the moment a Full/Inset toggle (or any other onFrameGeometryChanged
    // trigger) ran, since rebuildPhotoProxies() runs BEFORE this and never
    // gets a second chance within the same call.
    // Ownership is read off the proxy's own tag, NOT isTextLayer(id).
    // isTextLayer is a membership test against layerIds, so the moment
    // removeTextLayer splices the id out, the guard says "not mine" and the
    // proxy is skipped forever — an invisible, still-selectable hit target
    // over deleted data. (Photo escaped this only because isPhotoLayer is a
    // prefix test.) Confirmed by deleting a layer and watching its proxy
    // survive.
    if (proxy._layerType !== 'text') continue;
    // Liveness is membership in layerIds, NOT the presence of a key in
    // textLayers. Those differ: the default text1/text2/text3 layer objects
    // stay in textLayers forever, so loading a scene that doesn't use them left
    // this guard saying "still alive" and their proxies survived as invisible,
    // still-selectable hit targets floating over the artboard. Reported as "a
    // rogue element that isn't selecting itself in the layers and doesn't
    // technically exist here" — measured on the reported scene: layerIds held
    // one text layer while text1/2/3 all had live, evented proxies.
    //
    // Ownership above still comes from the proxy's own _layerType tag; that is
    // a different question from liveness and the two must not be conflated,
    // which is what the previous fix in this loop was about.
    if (deps.getTextLayerIds().includes(id)) continue;
    fabricCanvas.remove(proxy);
    proxyById.delete(id);
  }
  Object.keys(deps.textLayers).forEach(id => {
    if (!deps.isTextLayer(id)) return;
    // Existing proxies get RE-SYNCED, not skipped: rebuilds fire exactly when
    // layer data may have changed underneath them (template load, ratio
    // switch, cloud pull) — an add-missing-only pass left surviving proxies
    // stale at their old position/size in all of those cases.
    if (!proxyById.has(id)) buildTextProxy(id);
    else syncTextProxyFromLayer(id, proxyById.get(id));
  });
  enforceZOrder();
  resolvePendingSelection();
}

// Mirrors buildTextProxy/writeTextProxyBack above, for photo layers (both the
// primary 'photo' layer and any secondary 'photo_*' inset layer — they share
// identical position/scale/rotation math via rectFromPhotoLayer/
// photoLayerFromRect, so one code path handles both).
function buildPhotoProxy(id) {
  const layer = deps.photoLayers[id];
  if (!layer) return;
  const media = deps.getPhotoLayerMediaSize(id);
  if (!media) return; // no image/video loaded yet on this layer — nothing to make a proxy for

  // Repair a focus fraction that puts the layer off the artboard entirely.
  //
  // Nothing else can: focus is only clamped when a drag is committed, and a
  // layer whose handles are off-canvas cannot be dragged. So a scene saved with
  // a bad value stayed broken across reloads with no way back through the UI.
  // Saves written before the pixel-space clamp landed can carry one (the
  // reported case was imgFocusY 18.882) — and this is the first moment the
  // media size, and therefore the layer's real size, is known.
  //
  // Idempotent: clamping an in-range fraction returns it unchanged, so this is
  // a no-op for every healthy layer and does not fight the reach rule.
  // Most of what this used to repair is now handled upstream: migration runs
  // the placement through clampFrame/clampContent, so the reported save
  // (imgFocusY 18.882) is corrected the first time its geometry is requested.
  // This remains for a frame that was stored off-artboard by some other route.
  ensureFrameContent(layer, artW(), artH(), media.width, media.height);
  if (layer.frame) {
    const fixed = clampFrame(layer.frame, MIN_REACH / artW());
    if (['x', 'y', 'w', 'h'].some(k => Math.abs(fixed[k] - layer.frame[k]) > 1e-9)) {
      deps.writePhotoLayerProp(id, 'frame', fixed);
    }
  }

  // In crop mode the proxy is the MEDIA, not the mask.
  const rect = isCropMode(id)
    ? deps.drawRectFromPhotoLayer(layer, artW(), artH(), media.width, media.height)
    : deps.rectFromPhotoLayer(layer, artW(), artH(), media.width, media.height);
  // rectFromPhotoLayer returns left/top as the rect's TOP-LEFT corner (verified
  // against getImageRect/getPhotoLayerRect in main.js, which compute dx/dy the
  // same way). The real renderer rotates every photo layer around its rect's
  // own center — in cover mode this isn't obvious from getPhotoClipRect (whose
  // clip is the full canvas, not the rect), but the translate it feeds ctx.rotate
  // algebraically simplifies to rect.dx + rect.dw/2 / rect.dy + rect.dh/2 regardless
  // of clip size — so originX/Y:'center' with left/top shifted by width/2,height/2
  // matches the real pivot exactly in both cover and inset modes.
  // Crop handles appear only once the layer has a real mask. A full-frame
  // layer's box is the MEDIA covering the artboard, not a mask, so a side
  // handle there would be asking to reshape the artboard.
  //
  // lockUniScaling stays true: it governs CORNERS only, and corners must stay
  // uniform — they scale the mask, and content.scale is relative to covering
  // it, so the crop survives a corner drag untouched. Side controls are
  // unaffected by the flag, which is what makes one-axis cropping possible.
  const cropCapable = !isCropMode(id);
  const proxy = new fabric.Rect({
    left: rect.left + rect.width / 2,
    top: rect.top + rect.height / 2,
    originX: 'center',
    originY: 'center',
    width: media.width,
    height: media.height,
    fill: 'transparent',
    // Fabric defaults strokeWidth to 1 and getBoundingRect includes it, which
    // put every bounds-derived snap ~0.5px out. Nothing draws this stroke.
    strokeWidth: 0,
    lockUniScaling: true,
    lockSkewingX: true,
    lockSkewingY: true,
  });
  applyProxyControls(proxy, { sides: cropCapable });
  // The gesture kind is passed through, because a MOVE must never write the
  // layer's size. A photo layer stores no size in proxy units — it stores a
  // scale that size is derived from — so recomputing that scale from the proxy
  // on every drag frame means any momentarily stale proxy silently becomes the
  // new truth. Reported: add an image, set Inset, drag it, and it inflates to
  // full-bleed. The proxy was still carrying its cover-mode size (1920x1920 for
  // a 3000x3000 image on a 1080x1920 artboard), and the first move faithfully
  // converted that into imgInsetScale = max(1920/1080, 1920/1920) = 1.778 — the
  // drag did not resize anything, it committed a stale size.
  proxy.on('modified', opt => writePhotoProxyBack(id, proxy, opt?.transform?.action));
  proxy.on('moving', () => scheduleLivePhotoUpdate(id, proxy, 'drag'));
  proxy.on('scaling', opt => scheduleLivePhotoUpdate(id, proxy, opt?.transform?.action || 'scale'));
  proxy.on('rotating', () => scheduleLivePhotoUpdate(id, proxy, 'rotate'));
  proxy._layerType = 'photo';
  fabricCanvas.add(proxy);
  proxyById.set(id, proxy);
  syncPhotoProxyFromLayer(id, proxy);
}

// Same rationale as scheduleLiveTextUpdate: without this, dragging/scaling/
// rotating a photo proxy only moved the invisible selection box — the actual
// rendered photo never updated until the gesture ended (mouse-up), so the
// canvas looked frozen mid-drag. Writes the gesture's current state straight
// into photoLayers[id] and kicks a redraw every frame, without touching
// saveSettings() or resyncing the proxy (that stays on 'modified' only).
// A photo layer stores no position — only a FOCUS FRACTION, which
// rectFromPhotoLayer maps as `left = (extent - size) * focus`. That makes the
// meaning of [0, 1] depend entirely on whether the layer is bigger or smaller
// than the artboard:
//
//   cover (size > extent): the span is negative, so [0, 1] runs from "flush
//     left" to "flush right" of an OVERSIZED layer — exactly the set of
//     positions that still cover the frame. Clamping to [0, 1] is what stops a
//     background opening a gap, and must stay.
//
//   inset (size < extent): the span is positive, so [0, 1] runs from "flush
//     left" to "flush right" INSIDE the frame. Clamping to [0, 1] therefore
//     made bleeding mathematically impossible rather than merely disallowed —
//     which is why images could not be dragged off the edge the way text could.
//

let livePhotoPending = false;
// `action` is Fabric's gesture kind: 'drag' for a move, 'scale'/'scaleX'/
// 'scaleY' for a resize, 'rotate' for a rotation. Only a resize may write the
// layer's scale — see the comment on the 'modified' binding.
const IS_SCALING_ACTION = a => typeof a === 'string' && a.startsWith('scale');
// Fabric reports 'scaleX'/'scaleY' for the side controls and 'scale' for the
// corners. That is the whole crop/scale distinction: a side changes ONE axis of
// the mask and holds the media still (crop), a corner scales the mask uniformly
// and the crop rides along unchanged.
const IS_CROP_ACTION = a => a === 'scaleX' || a === 'scaleY';

// Convert a gesture's rect into placement data, choosing crop vs scale by which
// handle was used.
function convertPhotoGesture(id, layer, rect, action, media) {
  if (isCropMode(id) && deps.contentPhotoFromRect) {
    // The proxy IS the media here, so every gesture writes content.
    return deps.contentPhotoFromRect(rect, layer, artW(), artH(), media.width, media.height);
  }
  if (IS_SCALING_ACTION(action) && !IS_CROP_ACTION(action) && deps.photoFrameFromRect) {
    // Corner: the box is the frame, so resizing the box resizes the frame.
    return deps.photoFrameFromRect(rect, layer, artW(), artH(), media.width, media.height);
  }
  if (IS_CROP_ACTION(action) && layer.frame && deps.cropPhotoFrameFromRect) {
    // A side handle ALWAYS crops, including on a full-bleed layer — grabbing a
    // handle is how you dislodge it from filling the artboard.
    //
    // This used to be gated on the frame not already being full, so a side drag
    // on a background fell through to the pan path instead. Dragging the right
    // handle then did nothing at all: panning is driven by the box's left edge,
    // and an mr drag leaves that edge exactly where it was, so the delta was
    // zero. Reported as "it's like it's locked to fill artboard".
    return deps.cropPhotoFrameFromRect(rect, layer, artW(), artH(), media.width, media.height);
  }
  return deps.photoLayerFromRect(rect, layer, artW(), artH(), media.width, media.height);
}

// Commit a photo gesture onto the layer's frame/content placement.
//
// `converted` carries a frame OR a content transform, never both — which one
// depends on whether the layer fills the artboard (see photoLayerFromRect).
//
// A MOVE must not change size. `action` is undefined for programmatic commits,
// which are also not resizes. Without this guard a stale proxy could redefine
// the layer's size on a plain drag — the reported "set Inset, drag, and it fills
// the frame" bug.
//
// Note what is NOT here any more: the scale-then-focus ordering dance. The old
// model's position was a fraction of (extent - size), so writing the size first
// and clamping position against the SETTLED size was load-bearing, and getting
// it backwards stranded layers off-canvas. Frame and content clamp
// independently, so there is no ordering left to get wrong.
// After a full-frame pan the picture has moved but the mask has not, so the
// proxy must go back onto the mask. Without this the drag delta is measured
// from a stale origin and compounds: one slow drag would fling the image to its
// limit within a few frames.
function reseatProxyOnFrame(id, proxy, media) {
  const layer = deps.photoLayers[id];
  if (!layer) return;
  const r = deps.rectFromPhotoLayer(layer, artW(), artH(), media.width, media.height);
  proxy.set({ left: r.left + r.width / 2, top: r.top + r.height / 2 });
  proxy.setCoords();
}

function photoPlacementPatch(layer, converted, action) {
  const scaling = IS_SCALING_ACTION(action);
  const patch = {};
  if (converted.frame) {
    patch.frame = scaling ? converted.frame
      : { ...converted.frame, w: layer.frame?.w ?? converted.frame.w, h: layer.frame?.h ?? converted.frame.h };
  }
  if (converted.content) {
    patch.content = scaling ? converted.content
      : { ...converted.content, scale: layer.content?.scale ?? converted.content.scale };
  }
  return patch;
}

function scheduleLivePhotoUpdate(id, proxy, action) {
  if (livePhotoPending) return;
  livePhotoPending = true;
  requestAnimationFrame(() => {
    livePhotoPending = false;
    const layer = deps.photoLayers[id];
    const media = { width: proxy._mediaWidth, height: proxy._mediaHeight };
    if (!layer || !media.width) return;
    const width = proxy.width * proxy.scaleX, height = proxy.height * proxy.scaleY;
    const rect = { left: proxy.left - width / 2, top: proxy.top - height / 2, width, height, angle: normalizeAngle(proxy.angle) };
    const converted = convertPhotoGesture(id, layer, rect, action, media);
    // Scale first, then focus against the SETTLED size — same ordering, and the
    // same reason, as writePhotoProxyBack. Clamping focus against the size the
    // drag asked for is what let a fraction through whose meaning changed once
    // the clamped scale was applied.
    Object.assign(layer, photoPlacementPatch(layer, converted, action));
    layer.rotation = converted.rotation;
    if (converted.panned) reseatProxyOnFrame(id, proxy, media);
    if (isCropMode(id)) updateCropDecor();
    // Primary layer's render path reads module-level globals, not
    // photoLayers.photo directly — see syncPrimaryPhotoGlobals in main.js.
    if (id === 'photo') deps.syncPrimaryPhotoGlobals?.(layer);
    // Keep the Inset slider tracking the drag. Already inside a rAF, so this
    // costs one slider write per frame at most.
    deps.kickRender();
  });
}

// Photo counterpart to syncTextProxyFromLayer — re-derives the proxy's whole
// transform from the layer's stored focus/zoom/rotation via the same
// rectFromPhotoLayer math the renderer's geometry comes from. Critically this
// runs AFTER every write-back too (see writePhotoProxyBack): the stored data
// round-trips through aspect-preserving, clamped conversions, so the rendered
// photo can legitimately differ from the proxy's raw gesture-end transform —
// without this snap-back, one non-uniform or clamped gesture leaves the
// selection box permanently detached from the image it's supposed to wrap.
function syncPhotoProxyFromLayer(id, proxy) {
  const layer = deps.photoLayers[id];
  const media = deps.getPhotoLayerMediaSize(id);
  if (!layer || !media) return;
  const rect = isCropMode(id)
    ? deps.drawRectFromPhotoLayer(layer, artW(), artH(), media.width, media.height)
    : deps.rectFromPhotoLayer(layer, artW(), artH(), media.width, media.height);
  // minScaleLimit BEFORE the set, not after.
  //
  // Fabric clamps any scale assignment against the CURRENT minScaleLimit. Crop
  // mode leaves a floor on this proxy (the picture may not shrink below
  // covering its mask), so leaving that floor in place while writing the
  // frame's own scale clamped it straight back up to the covering scale — the
  // box stayed the size of the whole picture after leaving crop mode, its left
  // and right edges off the artboard, which reads as "I repositioned the image
  // and lost the left/right crop lines". Reported.
  proxy.minScaleLimit = 0;
  proxy.set({
    left: rect.left + rect.width / 2,
    top: rect.top + rect.height / 2,
    width: media.width,
    height: media.height,
    scaleX: rect.width / media.width,
    scaleY: rect.height / media.height,
    angle: rect.angle,
    ...interactivityFlags(id),
  });
  // Cover-mode floor: a corner-drag can shrink the proxy down to (but not below)
  // the scale at which the image still fully fills the frame — matches the
  // Math.max(1, ...) floor photoLayerFromRect's imgCoverZoom conversion applies,
  // so the two clamps agree instead of fighting each other on every writeback.
  // A FULL-FRAME layer cannot shrink below covering — its content scale floors
  // at 1, so without this Fabric would let the drag run and then snap back on
  // release. An inset frame has no such floor: it is a mask and may be any size.
  // Gated on the frame, not on imgFit, which is dead data after migration.
  // Crop mode: the picture may not shrink below covering its mask, or a gap
  // opens inside the frame. Same rule as a full-frame layer, measured against
  // the mask rather than the artboard.
  const f = layer.frame;
  // Crop mode still floors the PICTURE at covering its mask, or a gap opens
  // inside the frame. Outside crop mode the box is the frame, which may be any
  // size — flooring it here is what made a full-bleed layer unshrinkable.
  proxy.minScaleLimit = isCropMode(id) && f
    ? Math.max((f.w * artW()) / media.width, (f.h * artH()) / media.height)
    : 0;
  // Crop handles must appear and disappear with the mask. Toggling Full/Inset
  // does not rebuild the proxy, so without this a layer switched to Inset kept
  // corner-only controls until the next full rebuild.
  const showCropHandles = !isCropMode(id);
  proxy.setControlsVisibility({
    mt: showCropHandles, mb: showCropHandles, ml: showCropHandles, mr: showCropHandles,
  });
  proxy._mediaWidth = media.width;
  proxy._mediaHeight = media.height;
  proxy.setCoords();
}

function writePhotoProxyBack(id, proxy, action) {
  const layer = deps.photoLayers[id];
  if (!layer) return;
  // A locked layer is selectable now, so gestures can still REACH it. Locking
  // its transforms stops Fabric moving the proxy, but this writeback runs on
  // object:modified regardless and re-derives the frame from whatever the
  // proxy currently reports — which measurably moved a locked layer. The lock
  // has to be enforced where the data is written, not only where the pointer
  // is handled.
  if (getLayerLockedState(id)) { syncPhotoProxyFromLayer(id, proxy); return; }
  const media = { width: proxy._mediaWidth, height: proxy._mediaHeight };
  const width = proxy.width * proxy.scaleX;
  const height = proxy.height * proxy.scaleY;
  const rect = {
    left: proxy.left - width / 2,
    top: proxy.top - height / 2,
    width,
    height,
    angle: normalizeAngle(proxy.angle),
  };
  const converted = convertPhotoGesture(id, layer, rect, action, media);

  // ORDER MATTERS: scale first, then focus.
  //
  // photoLayerFromRect clamps the scale (imgInsetScale to its slider's range,
  // imgCoverZoom to [1, 8]), so the size the layer ENDS UP with is not always
  // the size the drag asked for. Focus is a fraction of `extent - size`, so
  // clamping it against the dragged size wrote a value whose meaning changed
  // the moment the clamped scale was applied — the mechanism behind the
  // reported "stretched an inset video wide and the handles are gone": focus
  // was clamped against a nearly-artboard-tall drag (denominator ~1, so a
  // huge fraction looked fine), then the scale clamp shrank the layer and that
  // same fraction became a ~13,300px offset.
  //
  // So write the scale, re-derive the geometry the data now actually implies,
  // and clamp focus against THAT. Same rule as the image-overlay proxy: clamp
  // the scale before deriving anything positional from it, and always use the
  // settled size rather than the last one seen.
  // A move leaves the scale exactly as the data already has it. Writing it
  // would let a stale proxy redefine the layer's size — the reported
  // "set Inset, drag, and it fills the frame" bug. `action` is undefined for
  // programmatic commits, which are also not resizes.
  const placed = photoPlacementPatch(layer, converted, action);
  if (placed.frame) deps.writePhotoLayerProp(id, 'frame', placed.frame);
  if (placed.content) deps.writePhotoLayerProp(id, 'content', placed.content);
  if (converted.panned) reseatProxyOnFrame(id, proxy, media);
  deps.writePhotoLayerProp(id, 'rotation', converted.rotation);
  // writePhotoLayerProp saves and re-renders but does not touch the panel, so
  // without this the slider still shows its pre-drag value after the gesture
  // ends — and the next touch of it would snap the layer back to that number.
  // Snap the proxy back to what the data now actually says (aspect restored,
  // clamps applied) so the selection box and the rendered photo can't drift.
  syncPhotoProxyFromLayer(id, proxy);
  deps.kickRender();
  scheduleToolbarPosition();
}

// Same idempotent add-missing/drop-gone shape as rebuildTextProxies, plus one
// extra case text proxies never hit: a photo layer can exist with no proxy yet
// because its media (image/video) hadn't finished loading when the layer was
// created — buildPhotoProxy no-ops until getPhotoLayerMediaSize resolves, so
// this is also called from the image/video load-complete paths in main.js, not
// just from settings-load call sites. Proxies whose layer's media has since
// been cleared (or whose layer was removed entirely) are dropped so they don't
// linger as invisible, un-rendered hit targets.
export function rebuildPhotoProxies() {
  if (!fabricCanvas || !deps) return;
  const ids = deps.getPhotoLayerIds();
  for (const [id, proxy] of proxyById) {
    if (proxy._layerType !== 'photo') continue; // owned by another rebuild — see rebuildTextProxies
    try {
      if (ids.includes(id) && deps.getPhotoLayerMediaSize(id)) continue;
    } catch (err) {
      console.error(`[fabric-overlay] getPhotoLayerMediaSize failed for "${id}", dropping its proxy`, err);
    }
    fabricCanvas.remove(proxy);
    proxyById.delete(id);
  }
  ids.forEach(id => {
    // Same as rebuildTextProxies: surviving proxies re-sync from current data
    // instead of being skipped, so ratio switches/template loads/slider edits
    // can't leave them stale. Wrapped per-id: one bad layer (odd media state,
    // unexpected imgFit data) throwing here must not abort the whole loop —
    // that would silently leave every id AFTER it in the array with no
    // proxy at all, including the primary 'photo' layer whenever it sits
    // behind a broken secondary layer in photoLayerIds. A real reported bug
    // (images unselectable, primary photo included, whenever other photo-
    // type layers — e.g. template icon decorations — were also present).
    try {
      if (!proxyById.has(id)) buildPhotoProxy(id);
      else syncPhotoProxyFromLayer(id, proxyById.get(id));
    } catch (err) {
      console.error(`[fabric-overlay] Failed to build/sync photo proxy for "${id}"`, err);
    }
  });
  enforceZOrder();
  resolvePendingSelection();
}

// ── Image-overlay layers ────────────────────────────────────────────────
// Mirrors the photo triad, for imageLayers (stickers and any non-background
// image/video/lottie overlay). These had NO proxy at all until now, and the
// legacy native drag handlers that used to serve them were disabled the
// moment this overlay went live (main.js's mousedown/touchstart both return
// early on isFabricOverlayActive()) — so these layers could not be moved on
// canvas by any path.
//
// Geometry, straight out of drawImageOverlayLayer: layer.x/y is the CENTER as
// a fraction of the canvas (unless anchorY is 'top', where y is the top edge),
// layer.scale is a fraction of canvas WIDTH, and height follows from the
// media's own aspect ratio. Unlike a photo layer there is no fit/focus/zoom
// model — one scale, one position, one rotation.
function imageProxyGeometry(layer, media) {
  const ar = media.width / media.height;
  const dw = artW() * layer.scale;
  const dh = dw / ar;
  return {
    dw,
    dh,
    left: layer.x * artW(),
    top: layer.y * artH() + (layer.anchorY === 'top' ? dh / 2 : 0),
  };
}

function buildImageProxy(id) {
  const layer = deps.imageLayerOf(id);
  if (!layer) return;
  const media = deps.getImageLayerMediaSize(id);
  if (!media) return; // media not decoded yet — a load-complete path rebuilds
  const proxy = new fabric.Rect({
    originX: 'center',
    originY: 'center',
    fill: 'transparent',
    // Fabric defaults strokeWidth to 1 and getBoundingRect includes it, which
    // put every bounds-derived snap ~0.5px out. Nothing draws this stroke.
    strokeWidth: 0,
    lockUniScaling: true,
    lockSkewingX: true,
    lockSkewingY: true,
  });
  // Side pills only for shapes — a bitmap has a fixed intrinsic aspect and
  // stretching it is not a thing this app offers elsewhere. lockUniScaling
  // stays true unconditionally: it only governs what a uniform-scaling
  // MODIFIER key does on a CORNER drag, and this canvas is built with
  // uniScaleKey: null (corners are always uniform, canvas-wide, no
  // modifier can change that) — side controls always drive one axis
  // regardless of lockUniScaling, so there is nothing to flip there.
  applyProxyControls(proxy, { sides: !!layer.shape });
  // A line's "height" is its strokeWidth, not a real second dimension —
  // top/bottom pills would let you drag it into something that isn't a
  // line anymore for no legible reason. Left/right (stretch the line's
  // length) still make sense and stay visible.
  if (layer.shape?.kind === 'line') proxy.setControlsVisibility({ mt: false, mb: false });
  proxy.on('modified', () => writeImageProxyBack(id, proxy));
  proxy.on('moving', () => scheduleLiveImageUpdate(id, proxy));
  proxy.on('scaling', () => scheduleLiveImageUpdate(id, proxy));
  proxy.on('rotating', () => scheduleLiveImageUpdate(id, proxy));
  proxy._layerType = 'image';
  fabricCanvas.add(proxy);
  proxyById.set(id, proxy);
  syncImageProxyFromLayer(id, proxy);
}

function syncImageProxyFromLayer(id, proxy) {
  const layer = deps.imageLayerOf(id);
  const media = deps.getImageLayerMediaSize(id);
  if (!layer || !media) return;
  const g = imageProxyGeometry(layer, media);
  proxy.set({
    left: g.left,
    top: g.top,
    width: media.width,
    height: media.height,
    scaleX: g.dw / media.width,
    scaleY: g.dh / media.height,
    angle: layer.rotation || 0,
    ...interactivityFlags(id),
  });
  // Let Fabric itself stop the drag at the slider's floor, rather than
  // letting the box shrink past it and snap back on release — same trick
  // syncPhotoProxyFromLayer uses for cover mode.
  const range = deps.getImageScaleRange(id);
  proxy.minScaleLimit = (range.min * artW()) / media.width;
  proxy._mediaWidth = media.width;
  proxy._mediaHeight = media.height;
  proxy.setCoords();
}

// Inverse of imageProxyGeometry. Two ordering rules that are easy to get
// wrong and both produce slow drift rather than an obvious break:
//   1. Clamp `scale` BEFORE deriving y. Deriving y from the pre-clamp height
//      makes an anchorY:'top' layer creep vertically every time a drag runs
//      into the slider's min/max.
//   2. Use the height implied by the CLAMPED scale, never the last synced
//      one — the same rule proxyTopToWaveY follows for the wave's bottom
//      anchor.
function applyImageProxyGeometry(id, layer, proxy) {
  const media = { width: proxy._mediaWidth, height: proxy._mediaHeight };
  if (!media.width || !media.height) return;
  const range = deps.getImageScaleRange(id);
  const rawWidth = proxy.width * proxy.scaleX;
  const scale = Math.max(range.min, Math.min(range.max, rawWidth / artW()));
  const dw = artW() * scale;
  let dh;
  if (layer.shape) {
    // Side pills (ml/mr/mt/mb, shapes only — see buildImageProxy) drive
    // scaleX/scaleY independently; a bitmap layer never exposes them, so
    // this branch can never fire for one. scaleY is read directly rather
    // than re-derived from the shape's OLD aspect, and the new ratio is
    // persisted back onto shape.aspect — every other reader
    // (drawImageOverlayLayer's ar, imageOverlayNaturalSize's synthetic
    // media size, the thumbnail builders) already treats aspect as "the
    // shape's current proportions," not a fixed constant, so nothing else
    // needs to change for this to stick after reload.
    dh = proxy.height * proxy.scaleY;
    layer.shape.aspect = Math.max(0.02, dh / dw);
  } else {
    dh = dw / (media.width / media.height);
  }
  layer.scale = scale;
  layer.x = proxy.left / artW();
  layer.y = (proxy.top - (layer.anchorY === 'top' ? dh / 2 : 0)) / artH();
  layer.rotation = normalizeAngle(proxy.angle);
}

// Same rationale as scheduleLivePhotoUpdate: without this, dragging only
// moved the invisible box and the real overlay stayed put until mouse-up.
let liveImagePending = false;
function scheduleLiveImageUpdate(id, proxy) {
  if (liveImagePending) return;
  liveImagePending = true;
  requestAnimationFrame(() => {
    liveImagePending = false;
    const layer = deps.imageLayerOf(id);
    if (!layer) return;
    applyImageProxyGeometry(id, layer, proxy);
    deps.updateImageLayerScaleUI?.(id);
    deps.kickRender();
  });
}

function writeImageProxyBack(id, proxy) {
  const layer = deps.imageLayerOf(id);
  if (!layer) return;
  applyImageProxyGeometry(id, layer, proxy);
  // Snap the box back onto what the data now actually says, so a clamped
  // scale can't leave the selection box detached from the rendered overlay.
  syncImageProxyFromLayer(id, proxy);
  deps.updateImageLayerScaleUI?.(id);
  deps.saveSettings();
  deps.kickRender();
  scheduleToolbarPosition();
}

// Same idempotent add-missing/drop-gone shape as rebuildPhotoProxies, and the
// same two guards that matter: the type check on the drop loop (without it
// this deletes text and photo proxies on every call — the exact bug
// rebuildTextProxies once shipped), and per-id try/catch so one layer in a
// bad media state can't abort the loop and leave every id after it proxy-less.
export function rebuildImageProxies() {
  if (!fabricCanvas || !deps?.getImageLayerIds) return;
  const ids = [...deps.getImageLayerIds()];
  for (const [id, proxy] of proxyById) {
    if (proxy._layerType !== 'image') continue; // owned by another rebuild — see rebuildTextProxies
    try {
      if (ids.includes(id) && deps.getImageLayerMediaSize(id)) continue;
    } catch (err) {
      console.error(`[fabric-overlay] getImageLayerMediaSize failed for "${id}", dropping its proxy`, err);
    }
    fabricCanvas.remove(proxy);
    proxyById.delete(id);
  }
  ids.forEach(id => {
    try {
      if (!proxyById.has(id)) buildImageProxy(id);
      else syncImageProxyFromLayer(id, proxyById.get(id));
    } catch (err) {
      console.error(`[fabric-overlay] Failed to build/sync image proxy for "${id}"`, err);
    }
  });
  enforceZOrder();
  resolvePendingSelection();
}

// Mirrors buildTextProxy/buildPhotoProxy above, for the waveform layer. Unlike
// text/photo, there's only ever exactly one wave layer — always present, never
// added/removed/duplicated — so there's no rebuildWaveProxies add-missing/
// drop-gone pass; buildWaveProxy() just needs calling once at init (and
// repositionWaveProxy() below keeps the one proxy in sync afterward).
// No rotation: the waveform has no rotation field, so lockRotation is hard-set
// (not gated on lock state, unlike lockMovement/hasControls) and the rotate
// control (mtr) is hidden outright rather than just disabled.
function buildWaveProxy() {
  const wa = deps?.waveAccessors;
  if (!fabricCanvas || !wa) return;
  const proxy = new fabric.Rect({
    originX: 'center',
    originY: 'center',
    fill: 'transparent',
    // Fabric defaults strokeWidth to 1 and getBoundingRect includes it, which
    // put every bounds-derived snap ~0.5px out. Nothing draws this stroke.
    strokeWidth: 0,
    lockSkewingX: true,
    lockSkewingY: true,
    lockRotation: true,
  });
  applyProxyControls(proxy, { rotatable: false });
  // Corners drive scaleX+scaleY at once, sides drive one axis alone — both
  // land in the same write-back (scheduleLiveWaveUpdate/writeWaveProxyBack),
  // which already reads proxy.scaleX/scaleY independently regardless of
  // which handle moved them, so waveSize and waveHeight (independent values)
  // stay correct either way.
  //
  // What actually gates uniform-vs-independent corner scaling in this Fabric
  // version is NOT a per-object flag — `lockUniScaling` doesn't exist in
  // Fabric 7.4.0 at all (checked the vendored build directly; it was a
  // 5/6-era property). The real gate is the CANVAS-level
  // `fabricCanvas.uniformScaling` (default true), read once when a corner
  // drag starts. Toggled here on select/deselect so ONLY the wave's corners
  // go independent — text/photo/image proxies never touch this and keep
  // Fabric's default (proportional corner scaling), which is what their own
  // now-corrected comments actually rely on.
  proxy.setControlsVisibility({
    tl: true, tr: true, bl: true, br: true,
    ml: true, mr: true, mt: true, mb: true,
  });
  proxy.on('selected', () => { fabricCanvas.uniformScaling = false; });
  proxy.on('deselected', () => { fabricCanvas.uniformScaling = true; });
  proxy.on('modified', () => writeWaveProxyBack(proxy));
  proxy.on('moving', () => scheduleLiveWaveUpdate(proxy));
  proxy.on('scaling', () => scheduleLiveWaveUpdate(proxy));
  proxy._layerType = 'wave';
  fabricCanvas.add(proxy);
  proxyById.set('wave', proxy);
  syncWaveProxyFromData(proxy);
  enforceZOrder();
  resolvePendingSelection();
}

// Re-derive the wave proxy's rect from drawWaveform()'s own sizing formula
// (deps.getWaveRenderSize — see main.js) rather than an arbitrary guess, so
// the clickable/draggable box matches what's actually rendered. Width scales
// with waveSize; height is driven independently by waveHeight (capped per
// waveStyle) — the two aren't linked, so a uniform corner-drag can only
// approximate both moving together (writeWaveProxyBack below), same
// trade-off a lockUniScaling handle always makes against two independent
// underlying values.
function syncWaveProxyFromData(proxy) {
  const wa = deps.waveAccessors;
  const size = deps.getWaveRenderSize();
  const wy = wa.waveY * artH();
  // Most waveform styles treat (wx, wy) as their BOTTOM edge and grow
  // upward (see deps.getWaveRenderSize's comment) — the box's origin is
  // 'center', so its bottom-anchored top has to sit half a height above wy,
  // not centered on it, or the box's bottom half is empty air below the
  // actual bars (a real reported bug).
  const top = size.anchorBottom ? wy - size.height / 2 : wy;
  proxy.set({
    left: wa.waveX * artW(),
    top,
    width: size.width,
    height: size.height,
    scaleX: 1,
    scaleY: 1,
    ...interactivityFlags('wave'),
    // The waveform has no rotation field at all, so this stays hard-set
    // regardless of lock/visibility — interactivityFlags would otherwise
    // hand rotation back the moment the layer is unlocked and visible.
    lockRotation: true,
  });
  // Fixed baseline for the current gesture (mirrors proxy.width/fontSize for
  // photo/text) — scaleX/scaleY from Fabric are cumulative from gesture
  // start, so waveSize/waveHeight must be recomputed from these fixed values
  // each tick, never by repeatedly multiplying the live, already-scaled
  // value (that compounds geometrically: value₀ × scale^n → Infinity within
  // ~a second of drag).
  proxy._waveSizeBaseline = wa.waveSize;
  proxy._waveHeightBaseline = wa.waveHeight;
  proxy.setCoords();
}

function clampWaveSize(size) {
  const range = deps.getWaveSizeRange ? deps.getWaveSizeRange() : { min: 0.05, max: Infinity };
  return Math.max(range.min, Math.min(range.max, size));
}

function clampWaveHeight(height) {
  const range = deps.getWaveHeightRange ? deps.getWaveHeightRange() : { min: 0, max: Infinity };
  return Math.max(range.min, Math.min(range.max, height));
}

// Inverse of syncWaveProxyFromData's top offset — for bottom-anchored
// styles the box's center (proxy.top) sits half a height above the real
// baseline (waveY), so converting back has to add that same half-height,
// using the box's CURRENT (possibly mid-resize) height, not the last
// synced one.
function proxyTopToWaveY(proxy) {
  const size = deps.getWaveRenderSize();
  const liveHeight = proxy.height * proxy.scaleY;
  const wy = size.anchorBottom ? proxy.top + liveHeight / 2 : proxy.top;
  // Generous bound only. object:moving already enforces the MIN_REACH rule
  // during the drag; a tight clamp here would undo it on commit and snap the
  // wave back on release.
  return Math.max(-1, Math.min(2, wy / artH()));
}

let liveWavePending = false;
function scheduleLiveWaveUpdate(proxy) {
  if (liveWavePending) return;
  liveWavePending = true;
  requestAnimationFrame(() => {
    liveWavePending = false;
    const wa = deps.waveAccessors;
    wa.waveX = Math.max(-1, Math.min(2, proxy.left / artW()));
    wa.waveY = proxyTopToWaveY(proxy);
    if (proxy.scaleX !== 1) wa.waveSize = clampWaveSize(proxy._waveSizeBaseline * proxy.scaleX);
    if (proxy.scaleY !== 1) wa.waveHeight = clampWaveHeight(proxy._waveHeightBaseline * proxy.scaleY);
    deps.kickRender();
  });
}

function writeWaveProxyBack(proxy) {
  const wa = deps.waveAccessors;
  wa.waveX = Math.max(-1, Math.min(2, proxy.left / artW()));
  wa.waveY = proxyTopToWaveY(proxy);
  if (proxy.scaleX !== 1) wa.waveSize = clampWaveSize(proxy._waveSizeBaseline * proxy.scaleX);
  if (proxy.scaleY !== 1) wa.waveHeight = clampWaveHeight(proxy._waveHeightBaseline * proxy.scaleY);
  // Snap the proxy back to the real, recomputed render size for the new
  // waveSize — its raw scaleX from the gesture doesn't correspond to any
  // single stored field once folded in (width and height aren't scaled by
  // the same rule, see syncWaveProxyFromData).
  syncWaveProxyFromData(proxy);
  deps.saveSettings();
  deps.kickRender();
}

// Called after any settings load (template apply, cloud pull, localStorage
// load) and on frame-geometry changes (aspect ratio switch resizes
// fabricCanvas, which the proxy's left/top are in pixel-space of) — waveX/
// waveY/waveSize/waveHeight/waveStyle/waveLocked can all change out from
// under the proxy in those cases, same as text/photo layers needing
// rebuildTextProxies/rebuildPhotoProxies. Builds the proxy if it doesn't
// exist yet (e.g. first call before any geometry change has happened),
// otherwise just re-syncs it.
export function repositionWaveProxy() {
  if (!fabricCanvas || !deps) return;
  const proxy = proxyById.get('wave');
  if (!proxy) { buildWaveProxy(); return; }
  syncWaveProxyFromData(proxy);
  enforceZOrder();
  resolvePendingSelection();
}

// Re-derive EVERY proxy from current layer data. The three calls below were
// previously spelled out at five separate call sites in main.js (template
// apply, settings load, two cloud-pull paths, session restore) — a shape this
// module has already been bitten by: rebuildTextProxies once silently deleted
// photo proxies because it lacked the type guard rebuildPhotoProxies had, and
// nothing at the call sites could have caught it. One function means adding a
// proxy type is one edit here, not five edits spread across main.js that a
// future change can partially miss.
//
// Photo before text is load-bearing, not stylistic: it seeds a sensible
// bottom-to-top add order for hit-testing. enforceZOrder() (which each of
// these ends with) is what actually guarantees the final stack, but only for
// ids present in getLayerOrder().
export function rebuildAllProxies() {
  if (!fabricCanvas || !deps) return;
  rebuildPhotoProxies();
  rebuildImageProxies();
  rebuildTextProxies();
  repositionWaveProxy();
}

// ── Floating toolbar — a small pill (lock/duplicate/delete/layers) that
// follows whatever proxy is currently selected. Positioning approach ported from the
// validated prototype in public/test-fabric-in-app.html (positionToolbar/
// scheduleToolbarPosition): getBoundingRect() is always content-space in this
// Fabric version, never viewport-relative, so screen position has to be
// derived manually via fabric.util.transformPoint against
// fabricCanvas.viewportTransform. One thing the prototype didn't need to
// handle: there, the canvas's pixel size and its on-screen CSS size were the
// same (unscaled). Here, #fabricOverlayCanvas's generated canvas is forced to
// width:100%/height:100% of #stageWrap (see styles.css), while fabricCanvas's
// internal pixel dimensions match the real render canvas (deps.realCanvas) —
// those two sizes usually differ, so an extra CSS-scale factor is applied on
// top of the viewport transform (same pattern main.js's canvasCoords() uses
// for pointer math: canvas.getBoundingClientRect().width / canvas.width).
let toolbarEl = null;

function buildToolbar() {
  if (!deps?.realCanvas) return;
  const wrap = deps.realCanvas.parentElement;
  if (!wrap) return;
  toolbarEl = document.createElement('div');
  toolbarEl.className = 'fabric-toolbar';
  toolbarEl.innerHTML = `
    <button type="button" data-tb="revert" title="Revert"><i data-lucide="rotate-ccw" aria-hidden="true"></i></button>
    <button type="button" data-tb="lock" title="Lock" data-tv-icon="lock-open"><i data-lucide="lock-open" aria-hidden="true"></i></button>
    <button type="button" data-tb="duplicate" title="Duplicate"><i data-lucide="copy-plus" aria-hidden="true"></i></button>
    <button type="button" data-tb="delete" title="Delete"><i data-lucide="trash-2" aria-hidden="true"></i></button>
    <button type="button" data-tb="layers" title="Layers"><i data-lucide="layers" aria-hidden="true"></i></button>`;
  toolbarEl.style.display = 'none';
  wrap.appendChild(toolbarEl);
  // lucide replaces each <i> with an <svg>; without this the markup above
  // stays as bare <i> elements and nothing renders. After append, so the
  // icons resolve against a node that is actually in the document.
  refreshIcons(toolbarEl);
  toolbarEl.querySelector('[data-tb="revert"]').addEventListener('click', onRevertClick);
  toolbarEl.querySelector('[data-tb="lock"]').addEventListener('click', onLockClick);
  toolbarEl.querySelector('[data-tb="duplicate"]').addEventListener('click', onDuplicateClick);
  toolbarEl.querySelector('[data-tb="delete"]').addEventListener('click', onDeleteClick);
  // Unlike the other four, this isn't a per-layer-type action — every type
  // gets it for free from this one shared template, no isTextLayer/
  // isPhotoLayer/isImageLayer branch needed. Delegates to the real rail
  // button rather than importing showDrawerPane directly (would-be new
  // cross-module dependency edge) — same "find the real control and click
  // it" pattern ctx-toolbar.js already uses for its own tab mirroring.
  toolbarEl.querySelector('[data-tb="layers"]').addEventListener('click', () => {
    document.getElementById('railLayers')?.click();
  });
}

// Snapshot taken once per selection "session" (when the active object
// changes — selection:created/updated do NOT fire on every drag tick, only
// when the selected object itself changes), so Revert restores the layer to
// how it looked when the user started interacting with it, not to whatever
// the most recent committed drag happened to be.
function captureInitialState() {
  const obj = fabricCanvas.getActiveObject();
  const id = getIdForProxy(obj);
  if (!obj || !id) return;
  if (deps.isTextLayer(id)) {
    const layer = deps.textLayers[id];
    if (layer) obj._initialState = { x: layer.x, y: layer.y, size: layer.size, rotation: layer.rotation || 0 };
  } else if (deps.isPhotoLayer(id)) {
    const layer = deps.photoLayers[id];
    if (layer) {
      // Placement is frame + content now. Snapshotting the retired fields meant
      // Revert restored undefined over a real frame — the button looked live and
      // did nothing. Copied, not referenced, or the "initial" state would track
      // the very edits Revert exists to undo.
      obj._initialState = {
        frame: layer.frame ? { ...layer.frame } : null,
        content: layer.content ? { ...layer.content } : null,
        rotation: layer.rotation,
      };
    }
  } else if (deps.isImageLayer?.(id)) {
    // Never had a branch here at all — Revert was a no-op for every image
    // and shape layer, reported live. Same geometry fields
    // applyImageProxyGeometry writes on drag/scale/rotate.
    const layer = deps.imageLayerOf?.(id);
    if (layer) obj._initialState = { x: layer.x, y: layer.y, scale: layer.scale, rotation: layer.rotation || 0 };
  }
}

function onRevertClick() {
  const proxy = fabricCanvas.getActiveObject();
  const id = getIdForProxy(proxy);
  const state = proxy?._initialState;
  if (!id || !state) return;
  if (deps.isTextLayer(id)) {
    const layer = deps.textLayers[id];
    if (!layer) return;
    Object.assign(layer, state);
    syncTextProxyFromLayer(id, proxy);
  } else if (deps.isPhotoLayer(id)) {
    if (state.frame) deps.writePhotoLayerProp(id, 'frame', { ...state.frame });
    if (state.content) deps.writePhotoLayerProp(id, 'content', { ...state.content });
    deps.writePhotoLayerProp(id, 'rotation', state.rotation);
    syncPhotoProxyFromLayer(id, proxy);
  } else if (deps.isImageLayer?.(id)) {
    const layer = deps.imageLayerOf?.(id);
    if (!layer) return;
    Object.assign(layer, state);
    syncImageProxyFromLayer(id, proxy);
  } else {
    return;
  }
  deps.saveSettings();
  deps.kickRender();
  fabricCanvas.renderAll();
  scheduleToolbarPosition();
}

function hideToolbar() {
  if (toolbarEl) toolbarEl.style.display = 'none';
  // The verb bar goes with it, back to the original rule. A previous attempt
  // kept it up whenever the nav still had a panel to show (see the comment
  // this replaced) specifically so an empty primary layer's Replace verb
  // stayed reachable without an extra click — but a floating bar with
  // nothing selected reads as pointing at nothing, and was reported exactly
  // that way: "leaves a Replace mini menu yet there isn't anything to
  // replace." That case is real, but a floating control was the wrong fix
  // for it — Assets in the rail is the on-ramp for a scene with nothing in
  // it yet, not a bar hovering with no object under it. Nav-driven panels
  // (the drawer/settings pane) are untouched; only the FLOATING bar hides.
  const bar = document.getElementById('ctxToolbar');
  if (bar) bar.hidden = true;
}

// Explicit deselect for call sites that reset state out from under the
// active proxy (e.g. New Scene) without switching to a different layer —
// selection:cleared won't fire on its own since nothing ever calls
// discardActiveObject in that path, leaving the floating toolbar visible
// over content that no longer has anything to edit (a real reported bug:
// the photo layer's toolbar hanging over the guided empty state).
export function deselectProxy() {
  if (!fabricCanvas) return;
  if (fabricCanvas.getActiveObject()) fabricCanvas.discardActiveObject();
  hideToolbar();
  fabricCanvas.renderAll();
}
window.__fabricOverlayDeselect = deselectProxy;

// Preview playback should be look-only — dragging/selecting a layer mid-play
// is disorienting (the proxy's position can visibly fight the live render
// loop) and was explicitly called out as unwanted. skipTargetFind is a
// single global Fabric switch that disables ALL hit-testing/interaction at
// once, cheaper and more robust than toggling selectable/evented on every
// individual proxy (and automatically covers proxies added later, e.g. after
// a rebuild mid-preview). Deselect on lock so nothing stays selected while
// interaction is off, matching "or selected" — not just "not movable".
export function setInteractionLocked(locked) {
  if (!fabricCanvas) return;
  fabricCanvas.skipTargetFind = locked;
  fabricCanvas.selection = !locked;
  if (locked) deselectProxy();
}
window.__fabricOverlaySetInteractionLocked = setInteractionLocked;

// Hide the overlay outright. Needed for export/render, where the progress UI
// (.gen-overlay) lives inside #stageWrap while the overlay is parented to the
// non-scrolling column above it — so selection chrome would otherwise paint
// straight over "Rendering your clip locally". Deselecting alone isn't enough:
// the centre-snap guides and any future always-on chrome live on the same
// canvas, and the user should simply not see editing furniture during a render.
export function setOverlayVisible(visible) {
  if (fabricCanvas?.wrapperEl) {
    fabricCanvas.wrapperEl.style.display = visible ? '' : 'none';
  }
}
window.__fabricOverlaySetVisible = setOverlayVisible;

function getCssScale() {
  const wrap = deps?.realCanvas?.parentElement;
  if (!wrap || !fabricCanvas?.width) return 1;
  return wrap.getBoundingClientRect().width / artW();
}

// Artboard coords -> pixels relative to the ARTBOARD's top-left, which is
// where the toolbar and every CSS measurement are anchored. The viewport
// transform's bleed translate is applied and then removed, so this stays
// correct if the transform ever becomes more than a pure translate.
function toScreen(x, y) {
  const vt = fabricCanvas.viewportTransform;
  const p = fabric.util.transformPoint({ x, y }, vt);
  // The transform maps artboard -> PANE space; the toolbar lives inside
  // #stageWrap, so strip the translate and leave artboard-relative screen px.
  return { x: p.x - vt[4], y: p.y - vt[5] };
}

const TOOLBAR_H = 44;
// How far below the object the rotate handle reaches: the control's own
// offsetY (see bottomRotateControl) plus room for the handle itself. Derived
// from the same number rather than guessed, so retuning the control moves
// the pill with it instead of silently parking it back on the handle.
const ROTATE_HANDLE_OFFSET_Y = 40;
const ROTATE_REACH = ROTATE_HANDLE_OFFSET_Y + 12;

/** The verb bar. Built by ctx-toolbar.js; only placed from here. */
function ctxBar() { return document.getElementById('ctxToolbar'); }

/**
 * The reserved bands around the artboard, read from the element that owns
 * them rather than hardcoded.
 *
 * Same discipline stageFitSize() uses in main.js for the same margin: the
 * CSS value and the code that depends on it must not be able to drift apart,
 * and they already did once (padding vs. the fit calculation).
 */
function stageBands(wrap) {
  const cs = getComputedStyle(wrap);
  return { top: parseFloat(cs.marginTop) || 0, bottom: parseFloat(cs.marginBottom) || 0 };
}

/**
 * How far left and right a bar may extend, in artboard-relative px.
 *
 * Falls back to the artboard's own width if the scroll container cannot be
 * found, which is the safe direction: a bar confined to the artboard is
 * cramped, but one measured against a missing element would be placed off
 * screen entirely.
 */
function stageBounds(wrap, wrapRect) {
  const host = wrap.parentElement;
  if (!host) return { left: 0, right: wrapRect.width };
  const hostRect = host.getBoundingClientRect();
  return { left: hostRect.left - wrapRect.left, right: hostRect.right - wrapRect.left };
}

function positionToolbar() {
  if (!toolbarEl || !fabricCanvas) return;
  const bar = ctxBar();
  const obj = fabricCanvas.getActiveObject();
  // Nothing selected: BOTH bars go. See hideToolbar's comment for why the
  // verb bar is included — it was made nav-owned for one release and that
  // read as a control floating over nothing, reported directly.
  if (!obj) { hideToolbar(); return; }

  const wrap = deps?.realCanvas?.parentElement;
  if (!wrap) return;
  const r = obj.getBoundingRect(); // content-space — see toScreen() note above
  const topLeft = toScreen(r.left, r.top);
  // toScreen already returns screen pixels (the viewport transform carries the
  // artboard scale now), so nothing here multiplies by the CSS scale again.
  const vt = fabricCanvas.viewportTransform;
  const wrapRect = wrap.getBoundingClientRect();

  // The bar has to be measurable to be placed, and it cannot be measured
  // while hidden — so it is revealed first and positioned in the same frame.
  // Its own emptiness is the signal that there is nothing to show: an empty
  // bar with a border and shadow reads as a rendering glitch.
  const hasVerbs = !!bar && bar.childElementCount > 0;
  if (bar) bar.hidden = !hasVerbs;

  const placed = placeFloatingToolbars({
    rect: {
      left: topLeft.x, top: topLeft.y,
      width: r.width * vt[0], height: r.height * vt[3],
    },
    artboard: { width: wrapRect.width, height: wrapRect.height },
    margin: stageBands(wrap),
    // The room either side of a portrait artboard is real estate the verb
    // bar is allowed to use — confined to the artboard it overflow-scrolled
    // and swallowed Fit/Fill, and the bar is required to show every verb.
    // Expressed artboard-relative, matching everything else here.
    bounds: stageBounds(wrap, wrapRect),
    primary: {
      width: hasVerbs ? bar.offsetWidth : 0,
      height: hasVerbs ? bar.offsetHeight : TOOLBAR_H,
    },
    secondary: { width: toolbarEl.offsetWidth, height: toolbarEl.offsetHeight },
    // Only when this object HAS a rotate handle — the wave and anything with
    // rotation locked do not, and reserving room under them would push the
    // pill away from the object for no reason. ROTATE_REACH is the control's
    // own offsetY plus enough for the handle itself, so the two move together
    // if that offset is ever retuned.
    clearance: obj.controls?.mtr ? ROTATE_REACH : 0,
  });

  if (hasVerbs) {
    bar.style.left = placed.primary.left + 'px';
    bar.style.top = placed.primary.top + 'px';
  }
  toolbarEl.style.display = 'flex';
  toolbarEl.style.left = placed.secondary.left + 'px';
  toolbarEl.style.top = placed.secondary.top + 'px';
  syncToolbarButtons(obj);
}

// ctx-toolbar.js rebuilds the verb bar whenever the nav's selection changes,
// which changes its width — and a bar whose width changed is a bar whose
// centre is now wrong. It has no way to place itself (the geometry lives
// here), so it calls this.
window.__fabricOverlayPositionToolbars = () => scheduleToolbarPosition();

// Is anything actually selected on canvas? ctx-toolbar decides what to show
// from the NAV's active panel, which can disagree with the canvas — and when
// it does, the user gets a selection box and no toolbar. It cannot detect
// that on its own without reaching into Fabric, so this is the one fact it
// needs.
window.__fabricOverlayHasSelection = () => !!fabricCanvas?.getActiveObject();

// How many objects are currently selected — ctx-toolbar.js swaps its whole
// bar for an alignment bar once this is 2+, the same "ask Fabric, don't
// duplicate its state" pattern as __fabricOverlayHasSelection above.
window.__fabricOverlayGetSelectionCount = () => fabricCanvas?.getActiveObjects().length || 0;

// Reuses each layer type's own single-proxy commit function so aligning
// behaves exactly like an individual drag ending at the computed position —
// no second persistence path to get out of sync with the first. `action`
// undefined (not 'drag') matches what Fabric itself passes on a plain move,
// per the comment on writePhotoProxyBack: undefined means "leave scale
// alone", which is exactly what a reposition is.
const ALIGN_WRITE_BACK = {
  text: writeTextProxyBack,
  photo: (id, proxy) => writePhotoProxyBack(id, proxy, undefined),
  image: writeImageProxyBack,
  wave: (id, proxy) => writeWaveProxyBack(proxy),
};

// Commits a group drag/scale/rotate: discards the ActiveSelection first
// (Fabric converts each member's left/top from group-relative to
// canvas-absolute on discard, same as __fabricOverlayAlign relies on below),
// writes each member back through its own normal single-proxy commit path,
// then rebuilds the selection so the group survives the gesture instead of
// leaving the user single-selected after every drag.
function commitGroupModified() {
  const members = getMultiSelectionMembers();
  if (!members || !members.length) return;
  fabricCanvas.discardActiveObject();
  members.forEach(m => {
    if (getLayerLockedState(m.id)) return;
    m.proxy.setCoords();
    ALIGN_WRITE_BACK[m.layerType]?.(m.id, m.proxy);
  });
  const selection = new fabric.ActiveSelection(members.map(m => m.proxy), { canvas: fabricCanvas });
  fabricCanvas.setActiveObject(selection);
  fabricCanvas.requestRenderAll();
}

// Aligns/distributes the current multi-selection. Discards the
// ActiveSelection FIRST — Fabric restores each member's left/top to
// canvas-absolute coordinates on deselect — so the alignment math and the
// position write both happen in plain canvas space, never fighting the
// ActiveSelection's own group-relative coordinate transform. The group is
// then rebuilt from the same proxies so the selection survives the click.
window.__fabricOverlayAlign = (op) => {
  const members = getMultiSelectionMembers();
  if (!members || members.length < 2) return;
  const movable = members.filter(m => !getLayerLockedState(m.id));
  if (movable.length < 2) return;

  fabricCanvas.discardActiveObject();

  const rects = movable.map(m => m.proxy.getBoundingRect(true, true));
  const targets = op === 'distribute-h' ? computeDistributedRects(rects, 'h')
    : op === 'distribute-v' ? computeDistributedRects(rects, 'v')
    : computeAlignedRects(rects, op);

  movable.forEach((m, i) => {
    const before = rects[i];
    const target = targets[i];
    m.proxy.left += target.left - before.left;
    m.proxy.top += target.top - before.top;
    m.proxy.setCoords();
    ALIGN_WRITE_BACK[m.layerType]?.(m.id, m.proxy);
  });

  const selection = new fabric.ActiveSelection(members.map(m => m.proxy), { canvas: fabricCanvas });
  fabricCanvas.setActiveObject(selection);
  fabricCanvas.requestRenderAll();
};

// Batches repositioning to one-per-animation-frame during drag/scale/rotate,
// same rationale as the prototype: getBoundingRect() + DOM style writes on
// every raw mousemove is wasted, visible-as-stutter work.
let toolbarPosPending = false;
function scheduleToolbarPosition() {
  if (toolbarPosPending) return;
  toolbarPosPending = true;
  requestAnimationFrame(() => { toolbarPosPending = false; positionToolbar(); });
}

// Called from onFrameGeometryChanged after every proxy rebuild — the active
// object may have just been dropped (its layer was deleted) or may simply
// have moved on screen (aspect-ratio switch); either way the toolbar has to
// react rather than sit stale.
function syncToolbarAfterGeometryChange(previousActiveId) {
  if (!fabricCanvas) return;
  let active = fabricCanvas.getActiveObject();
  // Safety net, not the primary fix: the real cause of a dropped selection
  // was rebuildTextProxies() deleting non-text proxies outright (see its
  // own comment) — fixed at the source. This still covers any other rebuild
  // path that legitimately drops the active proxy for a tick, re-selecting
  // it rather than treating "Fabric says nothing's active" as "the layer
  // is gone."
  if (!active && previousActiveId) {
    const proxy = proxyById.get(previousActiveId);
    if (proxy) {
      fabricCanvas.setActiveObject(proxy);
      active = proxy;
    }
  }
  if (active && [...proxyById.values()].includes(active)) {
    scheduleToolbarPosition();
  } else {
    if (active) fabricCanvas.discardActiveObject();
    hideToolbar();
    fabricCanvas.renderAll();
  }
}

// The wave layer isn't tracked in textLayers/photoLayers (it's a single
// always-present layer with its own accessor bag), and it can't be
// duplicated or deleted — only locked.
function getLayerLockedState(id) {
  if (id === 'wave') return !!deps.waveAccessors?.waveLocked;
  const layer = deps.textLayers[id] || deps.photoLayers[id] || deps.imageLayerOf?.(id);
  return !!layer?.locked;
}

// A hidden layer draws nothing but its proxy is still a full-size invisible
// rectangle sitting on the overlay — so before this it kept winning
// hit-testing against whatever was actually visible underneath it, and the
// user would select "nothing" and get a selection box around empty space
// (confirmed: visible:false with selectable:true, evented:true).
//
// `evented: false` is the load-bearing flag, not `selectable: false`. Fabric
// still runs a non-selectable object through findTarget for hover/cursor
// purposes, so it can still swallow a click meant for the layer beneath;
// evented takes it out of hit-testing entirely.
function getLayerVisibleState(id) {
  if (id === 'wave') return deps.waveAccessors?.waveVisible !== false;
  const layer = deps.textLayers[id] || deps.photoLayers[id] || deps.imageLayerOf?.(id);
  return layer ? layer.visible !== false : true;
}

// The single place lock + visibility become Fabric flags. Every sync*
// function and the live refresh hook below go through this so the two
// concerns can't drift apart the way they already had (lock had a live-patch
// path, visibility had none at all).
function interactivityFlags(id) {
  const locked = getLayerLockedState(id);
  const visible = getLayerVisibleState(id);
  const interactive = !locked && visible;
  // LOCKED layers do not take canvas clicks; HIDDEN layers do not either.
  //
  // Locking used to leave `evented: true`, on the reasoning that you should be
  // able to click a locked layer to find its unlock button. In practice that
  // made lock useless for the thing it is mainly FOR: a locked layer on top
  // still won Fabric's topmost-wins hit test, so it swallowed every click
  // meant for the layer beneath. Reported from production — a duplicated photo
  // was locked so the copy underneath could be moved, and the copy could
  // neither be selected nor dragged, because the locked original kept taking
  // the click.
  //
  // Nothing becomes unreachable: setActiveObject bypasses these flags (see
  // selectProxyForLayer), so the layer list still selects a locked layer, and
  // selecting it still shows the toolbar's unlock button. `selectable` stays
  // tied to visibility so that path keeps working.
  return {
    hasControls: interactive,
    selectable: visible,
    evented: interactive,
    lockMovementX: !interactive,
    lockMovementY: !interactive,
    lockRotation: !interactive,
    lockScalingX: !interactive,
    lockScalingY: !interactive,
  };
}

function syncToolbarButtons(obj) {
  if (!toolbarEl) return;
  const id = getIdForProxy(obj);
  const locked = id ? getLayerLockedState(id) : false;
  const lockBtn = toolbarEl.querySelector('[data-tb="lock"]');
  // setIcon on the BUTTON, not className on the <i>: lucide replaces that <i>
  // with an <svg>, so re-classing it is a no-op against an element that no
  // longer exists — the same defect that froze the play button.
  if (lockBtn) {
    setIcon(lockBtn, locked ? 'lock' : 'lock-open');
    lockBtn.title = locked ? 'Unlock' : 'Lock';
  }
  const isWave = id === 'wave';
  toolbarEl.querySelector('[data-tb="revert"]')?.toggleAttribute('hidden', isWave);
  toolbarEl.querySelector('[data-tb="duplicate"]')?.toggleAttribute('hidden', isWave);
  toolbarEl.querySelector('[data-tb="delete"]')?.toggleAttribute('hidden', isWave);
}

// Repaint the floating toolbar from stored state. Exposed so setLayerLocked can
// call it however the lock was toggled — locking from the nav list used to
// leave this toolbar's padlock showing the old state, since only the toolbar's
// own click handler repainted it.
window.__fabricOverlaySyncToolbar = () => {
  if (fabricCanvas) syncToolbarButtons(fabricCanvas.getActiveObject());
};

function onDuplicateClick() {
  const id = getIdForProxy(fabricCanvas.getActiveObject());
  if (!id || id === 'wave') return;
  // duplicateTextLayer/duplicatePhotoLayer build the new proxy themselves and
  // already select it via selectLayerTab(newId) -> __fabricOverlaySelectProxy.
  // A second onFrameGeometryChanged() used to run here to find-and-reselect
  // that same layer by diffing proxyById — but the new id was already IN
  // proxyById by then, so the diff always came up empty and never fired. It
  // only forced a redundant full rebuild on top of one that just ran,
  // re-triggering selection churn — a likely cause of the settings panel
  // occasionally coming up empty right after a duplicate.
  if (deps.isTextLayer(id)) deps.duplicateTextLayer(id);
  else if (deps.isPhotoLayer(id)) deps.duplicatePhotoLayer(id);
  else if (deps.isImageLayer(id)) deps.duplicateImageLayer(id);
}

function onDeleteClick() {
  const id = getIdForProxy(fabricCanvas.getActiveObject());
  if (!id || id === 'wave') return;
  // Shows the real confirmation modal; proxy cleanup happens when
  // onFrameGeometryChanged() is called after confirm — see the
  // #deleteLayerConfirmBtn handler in main.js.
  deps.showDeleteLayerModal(id);
}

// Live-patches a proxy's interactivity to match its layer's CURRENT locked
// state, without waiting for a full rebuild. Exposed on window so main.js's
// setLayerLocked() can call it for ANY lock-toggle entry point — this used
// to be inlined only in onLockClick below, which meant the toolbar's own
// Lock button worked immediately but the nav list's lock icon (which calls
// setLayerLocked directly, bypassing this file entirely) left the proxy
// fully interactive until some unrelated rebuild happened to run — a real,
// reported bug (a layer locked via the nav icon could still be dragged).
// wave is excluded: setLayerLocked already calls repositionWaveProxy()
// itself for that id, which keeps the wave proxy's always-on lockRotation
// intact — duplicating that here would risk fighting it.
export function refreshProxyLockState(id) {
  if (!fabricCanvas || id === 'wave') return;
  const proxy = proxyById.get(id);
  if (!proxy) return;
  // Locking mid-crop left the ghost and crop border painted over a layer that
  // no longer responds to anything.
  if (cropModeId === id && !interactivityFlags(id).selectable) { exitCropMode(); return; }
  proxy.set(interactivityFlags(id));
  // A layer that just became HIDDEN must not stay selected: its box would wrap
  // empty space. A locked one must — the box and the floating toolbar are how
  // you see what you locked and how you unlock it, and dropping the selection
  // left the nav still showing the layer while the canvas showed nothing, so
  // it read as "selected but no border, and I can't click it". Getting it back
  // meant selecting another layer and returning. Reported.
  if (fabricCanvas.getActiveObject() === proxy && !getLayerVisibleState(id)) {
    fabricCanvas.discardActiveObject();
  }
  proxy.setCoords();
  fabricCanvas.renderAll();
}
window.__fabricOverlayRefreshLock = refreshProxyLockState;

// Opt-in inspection handles: load with ?debug=1.
//
// Kept behind a flag rather than deleted after each investigation, because the
// same bug class keeps coming back — a proxy that outlives its layer stays on
// the canvas as an invisible, still-selectable hit target, and from the outside
// it looks like "a rogue element that isn't selecting itself in the layers".
// Without a way to enumerate proxies against real layer ids, diagnosing that
// means guessing. Off by default so nothing is exposed in normal use.
if (new URLSearchParams(location.search).get('debug') === '1') {
  window.__tvOverlayDebug = {
    canvas: () => fabricCanvas,
    proxies: () => proxyById,
    idFor: proxy => getIdForProxy(proxy),
    // Every proxy, tagged with whether a layer still backs it. An entry with
    // live:false is an orphan and should have been dropped.
    audit() {
      const known = new Set(deps.getVisualLayerIds ? deps.getVisualLayerIds() : []);
      const rows = [];
      for (const [id, p] of proxyById) {
        const br = p.getBoundingRect?.();
        rows.push({
          id,
          type: p._layerType,
          live: known.has(id),
          selectable: p.selectable,
          evented: p.evented,
          onCanvas: fabricCanvas?.getObjects().includes(p) ?? null,
          box: br && { l: Math.round(br.left), t: Math.round(br.top), w: Math.round(br.width), h: Math.round(br.height) },
        });
      }
      return {
        knownLayerIds: [...known],
        proxies: rows,
        orphans: rows.filter(r => !r.live),
        // Canvas objects that are not proxies at all — enforceZOrder's sweep
        // is supposed to remove these.
        strayCanvasObjects: (fabricCanvas?.getObjects() ?? [])
          // vGuide/hGuide are the snap guide lines — deliberately untracked,
          // and deliberately skipped by enforceZOrder's sweep. Excluded here so
          // the audit doesn't report two false positives every time.
          .filter(o => o !== vGuide && o !== hGuide)
          .filter(o => ![...proxyById.values()].includes(o))
          .map(o => ({ type: o.type, w: Math.round(o.width * o.scaleX), h: Math.round(o.height * o.scaleY) })),
        active: (() => {
          const a = fabricCanvas?.getActiveObject();
          return a ? { id: getIdForProxy(a), type: a._layerType, isProxy: [...proxyById.values()].includes(a) } : null;
        })(),
      };
    },
  };
}
// Same live-patch, named for the visibility entry point so main.js's
// setLayerVisible() reads clearly at its call site. Lock already had this
// hook; visibility never did, which is why hiding a layer left its proxy
// fully clickable until an unrelated rebuild happened to run.
window.__fabricOverlayRefreshVisibility = refreshProxyLockState;

// Settings-panel controls (align buttons, size/rotate sliders, inset-scale,
// cover-zoom, etc.) write directly into textLayers/photoLayers without going
// through the Fabric proxy — this leaves the on-canvas selection box stale
// until some unrelated rebuild happens to run (same class of bug as the lock
// state above, just triggered by different controls). Hooked into
// saveSettings() in main.js, the one choke point nearly every settings edit
// already calls, so this self-heals the currently-selected proxy on every
// edit without instrumenting each control individually.
export function resyncActiveProxy() {
  if (!fabricCanvas) return;
  const proxy = fabricCanvas.getActiveObject();
  const id = getIdForProxy(proxy);
  if (!id) return;
  if (deps.isPhotoLayer(id)) syncPhotoProxyFromLayer(id, proxy);
  else if (deps.isImageLayer?.(id)) syncImageProxyFromLayer(id, proxy);
  else if (deps.isTextLayer(id)) syncTextProxyFromLayer(id, proxy);
  // The wave used to fall through the `else return` below, which mattered
  // more than it looks: saveSettings() calls this on EVERY settings-panel
  // edit, so this is the mechanism keeping a selected proxy in step with
  // slider changes. Skipping the wave meant its box silently detached from
  // the rendered waveform (measured: the height slider took the real
  // waveform 110px -> 198px while the proxy stayed at 110), and, worse, its
  // _waveSizeBaseline/_waveHeightBaseline gesture baselines went stale too,
  // so the next drag on a wave handle computed from the old value and
  // jumped. syncWaveProxyFromData refreshes both.
  else if (id === 'wave') syncWaveProxyFromData(proxy);
  else return;
  fabricCanvas.renderAll();
}
window.__fabricOverlayResyncActiveProxy = resyncActiveProxy;

function onLockClick() {
  const proxy = fabricCanvas.getActiveObject();
  const id = getIdForProxy(proxy);
  if (!id) return;
  // setLayerLocked now does all of it — the proxy patch via
  // __fabricOverlayRefreshLock, this toolbar via __fabricOverlaySyncToolbar,
  // the nav icon, and the panel controls. Repeating those here is how the two
  // entry points drifted apart in the first place.
  deps.setLayerLocked(id, !getLayerLockedState(id));
}
