import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Counts newlines, matching `wc -l`, so budgets can be read off the shell.
const lines = f => {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  return src.split('\n').length - (src.endsWith('\n') ? 1 : 0);
};

// A RATCHET, not a style guide.
//
// The failure mode this exists to break: build, build, build, notice main.js has
// grown another 1,500 lines, schedule a refactor. Principles do not survive that
// cycle because nothing checks them until someone remembers to look. A failing
// test checks them on every run.
//
// The rule is simply that these files may not get bigger. Shrinking is always
// allowed and the budget should be lowered to match when it happens — that is
// the ratchet. Growing requires editing this file, which is the point: it turns
// "I'll just add it to main.js" into a deliberate, reviewable decision instead
// of the path of least resistance.
//
// Raising a budget is legitimate sometimes. When it is, say why in the commit
// message. What is not legitimate is raising it silently because the test was in
// the way.
const BUDGET = {
  // The monolith. Everything here predates the module split; the number only
  // goes down. New logic belongs in a module, not appended here.
  // 9672 -> 9690 for text stroke + background, -> 9709 for shape masks. Both
  // put their panel controls and their arithmetic in modules
  // (text-decoration-*.js, mask-*.js); what lands here is only what cannot go
  // elsewhere — the color-picker dispatch branches, the panel mount calls, and
  // the clip branch in drawPhoto, which is where the existing rect/torn-edge
  // choice already lives.
  // Raised 9716 -> 9786 for global undo/redo. The pure stack logic (push/pop,
  // cap, redo-clear-on-commit) lives in undo-stack.js with its own tests; what
  // stayed here is the wiring, which genuinely cannot move out — it closes
  // over main.js-local state (makeSettingsCtx, rebuildAllProxies,
  // onFrameGeometryChanged, kickRender, saveSettingsNow). Passing all of that
  // as injected deps to an external module is the "many injected
  // dependencies" smell the rules above warn against, for a feature with
  // exactly one call site.
  // 9786 -> 9811: undo/redo needed to carry live media handles (photo/image
  // elements) alongside each checkpoint, not just plain-data JSON — static
  // photos (Pexels, local uploads) have no stable URL to re-derive "same
  // media" from on undo, so the caller has to hand the exact element it
  // already had. That's `captureMediaHandles`/`currentUndoEntry` here.
  // 9811 -> 9819: fixed a bug in the undo baseline itself — media was frozen
  // at page-load time, before an async Pexels/IndexedDB image load had
  // necessarily resolved, so undoing all the way back to that first
  // checkpoint always flashed even when nothing else did. Media is now
  // captured fresh at commit time instead of eagerly at first call.
  // 9819 -> 9821: the new Elements picker's two wiring lines (import + init
  // call), same shape as every other picker already in this file.
  // 9821 -> 9825: the Elements swap-button on the photo layer panel (matches
  // the existing Streaming icons swap button, one call site).
  // 9825 -> 9834: fixed a regression from the earlier "no layer selected on
  // load" fix — it correctly stopped a template from opening with the wave
  // selected, but over-applied to plain reloads too, which used to restore
  // the layer you were last on. `_bootAppliedTemplate` distinguishes the two
  // boot paths so only a template load skips restoring the layer.
  // Also Lucide icons on Fit-to-image/Fill-artboard (icon() + refreshIcons()).
  // 9834 -> 9840: duplicated layers were inserting at srcIdx+1 in layerOrder,
  // which is BEHIND the source (index 0 is front) — fixed to srcIdx so a
  // copy lands in front, comments explaining why on both call sites.
  // 9840 -> 9861: undo/redo media identity moved from "capture the elements
  // at time X" to a serialised `mediaToken` + registry (syncMediaTokens).
  // Both timing-based attempts were wrong in opposite directions — see the
  // comment block above UNDO_DEBOUNCE_MS. The token cannot drift from its
  // snapshot because the same pass writes both, which is what makes undoing
  // a media swap actually restore the old media.
  // 9861 -> 9867: media-card poster + video duration. The painting itself is
  // in media-thumb.js; what is left here is the markup and the three call
  // sites that change a layer's media. Net of removing three source buttons.
  // 9867 -> 9879: per-layer `videoStart` (the trim's data model) plus the
  // preview loop honouring it — a looping <video> restarts at 0, which
  // ignores the in-point entirely. The arithmetic is in video-trim-math.js.
  // 9879 -> 9960: the upload->proxy pipeline's app-side half. The transcode
  // itself, the queue and the cancellation are in video-proxy.js; the
  // arithmetic is in video-trim-math.js. What stays here is what genuinely
  // cannot leave: reading the duration off the live element, the session
  // cache keys, the swap through applyLoadedVideo, and the status line on
  // the media card — all of which close over main.js-local state.
  // 9960 -> 9970: the Trim button and its wiring. The panel itself, the
  // drag and the loop preview are in video-trim-panel.js; what is here is
  // the markup, one listener, and hiding it for layers holding a photo.
  // 9970 -> 10070: audio can now come from a video layer. `audioOrigin`,
  // `useLayerAudio`, the ownership helpers and the restore hook all close
  // over main.js-local audio state (audioBuf, audioCtx, clip window,
  // applyLoadedAudio) and cannot be lifted out without passing most of the
  // audio subsystem as deps. The binding arithmetic IS extracted —
  // effectiveVideoStart lives in video-trim-math.js with its own tests.
  // 10070 -> 10098: the ownership lifecycle — the Use-this-audio offer, the
  // auto-adopt-only-when-silent rule, and dropping to silence when the
  // owning layer is deleted or cleared. All of it reads main.js's audio
  // state directly.
  // 10098 -> 10108: transport wiring only — the import, init, clearAudio on
  // the bridge, and the sync calls where audio and playback state change.
  // The transport itself is audio-transport.js, and its scrubber is the
  // pre-existing #clipSection markup MOVED rather than rebuilt.
  // 10108 -> 10110: drawTimeline now repositions the window's edge handles,
  // which are DOM over the canvas. The drag logic is in audio-transport.js.
  // 10110 -> 10116: `playheadSec` on the bridge, derived from the same
  // startedAt the audio graph uses so the transport's playhead cannot drift
  // from what you hear. A second clock in the transport would.
  // 10116 -> 10172: videos now park on a still frame instead of free-running
  // (syncVideosToClipStart / parkVideosAtStart), and playback seeks them to
  // the window start so picture and sound begin together. Both read the
  // audio state and the layer maps directly, so neither can move out.
  // 10172 -> 10180: redraw on `seeked`. A seek decodes asynchronously, so
  // redrawing right after setting currentTime paints the previous frame —
  // invisible while videos always played, fatal once they park on a still.
  // 10180 -> 10197: the audio-from-video lookup reads memory, then cache,
  // then network. Asking IndexedDB alone meant refusing to use the audio of
  // a video that was already playing, because that write is fire-and-forget
  // and lands after the duration probe.
  // 10197 -> 10210: proxy progress as a Bootstrap spinner plus a rule along
  // the media card's edge, replacing a percentage in 11px type that was
  // effectively invisible.
  // 10210 -> 10226: replacing a layer's media now drops the audio it was
  // supplying and the stale bytes behind it. Only clearImage and
  // removePhotoLayer did, so a replaced video kept the previous one's sound.
  // 10226 -> 10261: probing whether a video's audio is actually audible.
  // A measured Pexels clip carries a 253 kb/s stereo AAC track at -91 dB —
  // digital silence — so 'has an audio track' proves nothing and offering
  // it as a soundtrack offers nothing. The threshold arithmetic is in
  // video-trim-math.js (hasAudibleSignal); what is here is the decode, the
  // cache on the layer, and invalidating it when the media changes.
  // 10261 -> 10270: cancelling a layer's transcode when its media goes away.
  // Deleting a video left a 4K decode running and still reporting progress
  // into the emptied card, so it looked like it was uploading forever. The
  // cancellation itself is in video-proxy.js; these nine lines are the three
  // call sites that cannot live anywhere else, because clearImage,
  // removePhotoLayer and setVideoProxyStatus are all here.
  // 10270 -> 10296: content-addressed video proxies. The cache was keyed by
  // layer id, which is not a property of the video — so deleting a layer and
  // re-adding the same file re-encoded bytes that already existed and stranded
  // the old copy (a measured 154MB orphan). Uploads now check for a proxy of
  // that exact file first, audio decodes from the bytes in hand instead of
  // waiting out the transcode, and boot sweeps cache whose layer is gone.
  // 10296 -> 10306: only cache originals small enough that the write actually
  // completes. A measured 851MB .mov never landed while a 154MB proxy for the
  // same video wrote fine — so the "insurance copy" was nothing of the kind,
  // and reloading mid-transcode lost the video with no explanation. Also says
  // "wasn't saved" instead of "could not read the audio", which sent people
  // hunting for a fault in a perfectly good file.
  // 10306 -> 10315: adding text no longer creates a blank layer. An empty
  // layer renders nothing, so "add text" gave you a new row in a list and no
  // visible result — you had to find the field and guess. Placeholder copy
  // plus focus/select is the whole change; it cannot move out because it is
  // three lines inside addTextLayer.
  // 10318 -> 10323: the Media tab is retired. Replace, Fit and Fill became
  // toolbar verbs and the media card moved into the Replace panel, so what
  // was left was a tab clashing with Replace and holding no theme of its own.
  // Opacity and Blend moved into Adjust, which now means one thing: how this
  // layer looks. The +5 is comment explaining why the bg PANE outlives its
  // tab (it still owns the borrowed card and the buttons the toolbar clicks).
  // 10323 -> 10326: applyLayerLockUI repaints a FOURTH lock surface, the
  // contextual toolbar. Its verbs are not card controls, so the `disabled`
  // sweep never reached them and Replace/Duplicate/Remove still fired on a
  // locked layer.
  // 10326 -> 10470: lock enforcement had two holes, both found by sweeping for
  // the borrowed-DOM pattern rather than by a report. (1) The `disabled` sweep
  // was scoped to the layer card, but the drawer BORROWS the mask grid and
  // media card out of it, so locking a layer with the Mask panel open left all
  // 28 shape tiles live. It now also covers the hosts, matched by the layer
  // they stamp on data-layer. (2) applyLayerLockUI ran only on toggle and on
  // duplicate, never on mount, so a scene restored with locked layers came
  // back with lock in the data and 260 controls enabled on screen. Moving the
  // call into the three mount functions covers restore, add, duplicate and
  // ratio rebuild at once, and let two duplicate-time calls be deleted.
  //
  // Raised deliberately, not to make the test pass: this is a correctness fix
  // to code that is already in main.js, and the guard belongs where the sweep
  // is. The real reduction is extracting the lock subsystem into its own
  // module — it needs only a lock-state lookup and an id, so it is a small
  // boundary — but doing that mid-fix, just before a merge to master, trades a
  // known bug for an unknown one. Logged as follow-up in ROADMAP.md.
  // 10470 -> 10049: the three layer-panel builders (text, image, photo) and
  // the font table moved out to public/layer-panel-html.js + public/fonts.js.
  // Pure string builders — id in, HTML out — so tests/layer-panel-html.test.js
  // asserts them under node with no browser, and asserts the thing that could
  // actually break: that every id the markup emits is still one the wiring
  // looks up. A dropped id renders a perfect panel wired to nothing, which is
  // this codebase's most expensive bug shape.
  // 10049 -> 10068 -> 10057: the template apply bridge. It started at 19 lines
  // (settings apply, media get/set, proxy rebuild) to support a bespoke undo,
  // and came back down to 8 when that undo was deleted — applying in place is
  // an ordinary edit, so the existing stack already checkpoints it. Two
  // entries now: applyTemplateFromCatalog and performUndo.
  // 10057 -> 10059: applySettings back on the bridge, for the DURABLE restore
  // point. The in-memory undo stack cannot survive a reload, and a template
  // apply persists immediately — so without this there is no way back once the
  // tab is refreshed. Two lines; the storage rules and validation are in
  // scene-restore.js with tests.
  // 10059 -> 10082: the `?mytpl=` apply body became a named function,
  // applyMyTemplate, so the Templates panel can apply a PERSONAL template in
  // place. It was the last apply that still required a page navigation, which
  // made every My Templates tile in the new panel dead — they were routed to
  // applyTemplateFromCatalog, which knows public templates only, and failed
  // with "Template not found".
  //
  // It stays here rather than moving to a module because it reaches for a
  // dozen main.js locals: myTplGet, getAccessToken, SESSION_IMAGE_KEY,
  // persistSessionImage, applySettingsObject + makeSettingsCtx,
  // restoreSessionImage/Audio, and five UI resyncs. Handing those to an
  // external module is precisely the injected-dependency smell, for one call
  // site. The +23 is the function signature, its doc comment, and the boot
  // path now calling it — the body itself only moved.
  // 10082 -> 10096: applyTemplateFromCatalog reports asset progress. Measured
  // applies at 4-5s, during which the artboard is visibly half-built — assets
  // load one at a time — so the panel needed something honest to show. The
  // count is derived where the assets are actually loaded, which is here; a
  // module could only have guessed at it.
  // 10096 -> 10119: template apply clears the session image cache for every
  // layer the template supplies an asset for, not just the primary photo.
  // Session images are keyed by layer id and templates reuse ids, so a cached
  // image from an earlier scene was restored OVER the template's own asset —
  // the recurring "the Spotify logo is wrong" report. Mostly the comment
  // explaining that, because the next person to see this loop will wonder why
  // it is not simply clearing everything (media for layers the template does
  // not define belongs to the user).
  // 10119 -> 10125: the text library's wiring seam, and only that. All 18
  // presets, the placement maths and their tests live in text-presets.js; what
  // landed here is one import, the optional `preset` spread in addTextLayer's
  // defaults, one call to centeredPlacement, and the comments explaining why
  // the preset is passed IN rather than applied to the layer afterwards (an
  // out-of-band edit would need rebuildTextProxies by hand — the bug
  // setLayerAlign documents). Centring cannot move to the module because it
  // needs measureLayerTextBlock, which needs the canvas.
  // 10125 -> 10068: the guided empty state is gone. It was an OPAQUE overlay
  // that also set html.has-empty-state, which hid the Fabric layer and set it
  // pointer-events: none — so while it was up you could not select a layer, and
  // anything you added that was not photo media (all text, including every
  // preset from the new Text panel) rendered invisibly behind it. Guidance now
  // lives in one place: the quick-start modal, auto-shown once and reachable
  // from the "Getting started" button in the header.
  // 10068 -> 10084: analytics capture calls at existing rejection/upload sites
  // (showToast's new `reason` param, plus the song-upload input's own toasts,
  // which bypass showToast entirely). No new logic — one tvCapture?.() call
  // per site, using data already in scope. Nothing here is DOM-free enough to
  // extract; it is the DOM event handlers themselves that needed the calls.
  // 10084 -> 10096: fixed a real staleness bug (New Scene left the wave color
  // swatch showing the previous scene's color, confirmed via screenshot) by
  // folding updateWaveColorSwatches() into syncWaveUI(), then found the same
  // gap in applyTemplateFromCatalog and applyMyTemplate (both called
  // updateWaveColorSwatches() directly, skipping the visible/animate
  // checkboxes syncWaveUI also owns) and closed those too. Comments explain
  // why the fix lives in the sync function rather than at each call site.
  // 10096 -> 10111: layer delete no longer auto-selects on canvas.
  // removeTextLayer/removeImageLayer/removePhotoLayer each called
  // selectLayerTab(nearest) with default syncFabric:true, reselecting
  // whichever layer slid into the deleted one's slot. Switched all three to
  // syncFabric:false + an explicit deselect, the same pattern New Scene
  // already used. Comment is identical at all three call sites, hence the
  // 3x line cost for one fix.
  // 10111 -> 10116: New scene's trigger moved to the header, so its click
  // wiring became delegated rather than bound to an element this file could
  // no longer assume exists at parse time.
  // 10116 -> 10153: "blank means blank" now applies to first boot, not just
  // New Scene. Extracted stripStarterTextLayers() from the New Scene handler
  // (net zero there) and called it from both New Scene and the boot fallback,
  // plus DEFAULT_LAYOUT's bgColor/waveVisible switched from the starter
  // template's look to genuinely blank. Reported: a fresh visitor's canvas
  // was showing "New release" / "Artist name" / "Song name" placeholder text
  // and a visible wave, which had already been explicitly decided against for
  // both paths but only New Scene had actually been fixed.
  // 10153 -> 9846: the fourteen stateless waveform draw functions (drawBars
  // through drawComb), their WAVE_DRAW table, and the roundRect helper they
  // shared moved to wave-styles.js — parameterized (ctx + explicit params
  // object) instead of reading globals, so a waveform can be drawn into any
  // canvas, not only the one main.js held state for. drawWaveform() now
  // calls the imported WAVE_STYLES table; behavior is unchanged, verified
  // live. Lowered rather than left with headroom, per the ratchet rule.
  // 9846 -> 9867: applyWaveStyle(), the single entry point the new Waveform
  // rail panel calls to apply a pick — same contract as addTextLayer (one
  // call: apply, turn the layer on, select it so the result and its
  // controls are both visible at once). Wiring only; the panel's own
  // rendering logic lives in waveform-library-panel.js, reusing
  // wave-styles.js/wave-extra.js rather than duplicating any draw code.
  // 9867 -> 9874: syncWaveUI() now re-syncs the Waveform rail panel's
  // selected-card highlight (window.__tvSyncWaveformPanel bridge, matching
  // the existing __tvDesktopEditor bridges in the same function), and the
  // native waveStyleSelect <select> now calls syncWaveUI() at all — it never
  // had, the same gap class as the color-swatch bug this function's own
  // comment already documents.
  // 9874 -> 9875: waveStyle getter on window.__tvApp — the panel's highlight
  // sync read tv()?.waveStyle but that getter only existed on
  // makeSettingsCtx's ctx object, a different bridge entirely; without it
  // every card compared against undefined and nothing ever highlighted.
  // 9875 -> 9903: applyRatioLayout's first-visit branch now auto-scales text
  // size by the height ratio between the ratio just left and the one being
  // entered (all three share the same 1080px width; only height differs),
  // instead of silently leaving oversized/undersized text raw. Direct
  // report: fonts read "HUGE" switching 9:16 -> 1:1 the first time. Images
  // and the logo were checked and don't share this bug — their scale is
  // already canvas.width-relative (main.js:5217/5322/3879), and width is the
  // one dimension that never changes across ratios.
  // 9903 -> 9918: clicking a colour-swatch button while its native <input
  // type=color> picker is already open now closes it, instead of just
  // re-showing/no-opping — direct report: "clicking the color should enable
  // and disable it, right now disable doesn't work." Tracks the anchor the
  // picker is currently open for; blur/change clear it for every other way
  // the native picker can close (Escape, clicking elsewhere, committing).
  // 9918 -> 9954: flushPendingSave() + pagehide/visibilitychange listeners.
  // Direct report: reloading lost the last template applied. Both
  // saveSettings (150ms) and scheduleCloudSync (800ms) are trailing-edge
  // debounces with nothing that ever flushed them on exit — a reload inside
  // that window simply ate the pending save. localStorage is what actually
  // fixes the report (reload's boot is local-first); the cloud push is
  // flushed too, best effort.
  // 9954 -> 9973: restoreSessionImage/restoreSessionVideo/restoreSessionUploads
  // now handle every photo-layer slot, not just the primary. A paying
  // customer's exported video silently missing a layer traced to exactly
  // this gap: cacheLayerVideo/persistSessionImage already cache each
  // secondary layer under its own vid-${id}/img-${id} key, but the restore
  // side only ever read the primary key back. See the comment on
  // restoreSessionUploads for the full trace.
  // 9973 -> 9975: preview_toggled analytics event (play/pause), one call
  // site since every play/pause trigger already funnels through
  // togglePreview().
  // 9975 -> 9978: layer_added analytics event ({type: text/image/photo}) at
  // each of the three add*Layer() entry points, same "correlate engagement
  // with export/subscribe" ask as preview_toggled.
  // 9978 -> 9992: Firefox export froze on frame 1 (audio kept playing) because
  // requestFrame() lives on the MediaStream in Firefox but on the video track
  // in Chromium; recordVideoTrack?.requestFrame silently no-op'd there. Added
  // requestExportVideoFrame() to try both, plus the recordCaptureStream global
  // and its app() accessor to hold the stream reference alongside the track.
  // 9992 -> 10024: two saveSettings/cloud-sync bugs found live while testing
  // with the account owner. (1) saveSettingsNow()'s try/catch was a bare
  // `catch (_) {}` around localStorage write + cloud-sync scheduling — one
  // exception anywhere in that chain silently killed BOTH local and cloud
  // persistence with zero signal; reproduced live (a real scene never
  // reached Supabase, reload reverted to a much older save, nothing thrown
  // to console). Now logs, reports via tvCaptureError, and toasts once per
  // failure streak. (2) pushSettingsToCloud()'s own Supabase error was
  // console.warn-only, same silent-failure shape, given the same treatment.
  // 10024 -> 10032: applyLoadedAudio() reused the PREVIOUS track's clipDuration
  // for every new load, including a genuinely new file — reported live: a 5s
  // upload clamped the trim window to 5s, and a longer file loaded right after
  // it stayed stuck there. New resetDuration option, set true from the direct
  // upload handler and useLayerAudio's switch; restore/preview paths unchanged
  // (still honor a saved trim, only clamping if the restored audio is shorter).
  // 10032 -> 10044: setClipDuration() only rounded its INPUT, not the result
  // after clamping to maxAllowed — which comes straight from audioBuf.duration,
  // a real float. A short upload clamped clipDuration to that raw fractional
  // value and every label downstream printed it verbatim (reported live:
  // "0:00 → 0:05 (5.077333333333334s)"). Now clamps an integer, floor-safe so
  // it can round down but never overflow the true source length.
  // 10044 -> 10067: restoreSessionImage() trusted a cached IndexedDB blob
  // unconditionally, no check that it was actually the right image. Confirmed
  // live: a wrong blob under one layer's cache key (root cause never fully
  // traced — the fix targets the blind-trust symptom, not that write path)
  // rendered wrong on every load, surviving reload and a full browser
  // restart, until the whole cache was manually wiped. For template-sourced
  // layers, now checks the cached record's sourceUrl against the layer's own
  // _templateAsset before trusting it; a mismatch refetches the real one.
  // 10067 -> 10075: updateWaveColorSwatches()/updateLayerColorSwatches() used
  // querySelector (singular) to paint a color swatch, but ctx-toolbar.js's
  // floating "mini menu" builds its own second swatch with the same
  // data-open-color-picker attribute — two live elements, one ever updated.
  // Reported live: panel and floating-toolbar swatches visibly disagreeing
  // after a real color pick. Now querySelectorAll for both.
  // Merge note (design/rail-reorg -> master, 2026-08-20): master's own
  // clearAudio()-fires-an-analytics-event fix landed independently while
  // this branch was in flight and is IDENTICAL to the one already counted
  // below at "10175 -> 10179" — git deduped the code itself (one line, one
  // call site), so no separate budget entry for it here.
  // 10075 -> 10088: applyLoadedImage now records a remote image's http(s)
  // source on the layer (_imgSourceUrl), so it survives cloud sync the way
  // bgVideoUrl and _templateAsset already do. One line of logic; the rest is
  // the reason, which is worth keeping at the site — the same URL is ALSO
  // cached in IndexedDB right below it, and that near-duplication is exactly
  // what makes the device-local/synced distinction easy to lose again.
  // Deliberately not extracted: it is a single assignment inside the media
  // path it belongs to, and a module for it would be indirection, not
  // separation. The matching restore fallback is in settings-snapshot.js.
  // 10088 -> 10099: measureLayerTextBlock's box width is now always the ink,
  // never layer.wrapWidth. Net logic is one line SHORTER; the growth is the
  // note explaining why the previous decision (box = wrapWidth) was reversed,
  // which matters because reversing it naively is what caused the earlier
  // "text breaks outside the box when rotated" bug.
  // 10099 -> 10134: Shapes (Stage F, first slice). The geometry (Path2D
  // building), the panel controls, and the picker all moved to their own
  // modules (shape-render.js, shape-panel.js, shapes-picker.js) — what's
  // left here is the two lines of glue every layer type needs
  // (IMAGE_LAYER_DEFAULTS.shape, imageOverlayNaturalSize's synthetic-size
  // branch, the mountShapeControls call site) plus the shapeFill/shapeStroke
  // branches in the color-picker delegate and applyGlobalColor. Those two
  // can't be extracted without breaking the pattern every other color kind
  // (bg/wave/layer/textDeco/icon/logoBg) already uses in this same file.
  // 10134 -> 10144: addImageLayer's insertion point was wrong — it grouped
  // new image layers relative to 'photo' on the assumption that reverse()
  // alone put them above the background, which missed every SECONDARY photo
  // layer (Pexels overlays etc.) sitting between 'photo' and the array
  // front. A placed shape was 100% invisible, pixel-verified, until this
  // changed to insert at the front instead. Shapes is the first UI path
  // that ever called addImageLayer, so this bug was real but dormant.
  // 10144 -> 10154: hand-testing fixes for Shapes. addDeleteButtonToImageSection
  // restyled to the shared Lucide icon-btn (was a leftover bi-trash text
  // link from before imageLayers had real UI); shapeFill/shapeStroke's
  // applyGlobalColor branch now repaints every matching swatch
  // (querySelectorAll, not just the first) since a shape can show two at
  // once (panel + floating-pill quick swatch).
  // 10154 -> 10162: addImageLayer's insertion point was still wrong after
  // the earlier fix — grouping a new image layer after the LAST existing
  // one (the addTextLayer pattern it was copied from) puts each
  // successively-placed shape BEHIND the ones before it, confirmed live
  // with two shapes. Fixed to insert before the FIRST existing one instead.
  // 10162 -> 10175: duplicateImageLayer() — shapes/image layers had no
  // duplicate path at all (onDuplicateClick only branched text/photo), a
  // dead button on the one floating-pill action every other layer type had.
  // 10175 -> 10179: clearAudio() fires an analytics event now — it silently
  // nulled audioBuf before, with no PostHog trail, which made a real silent-
  // export bug indistinguishable from "the user never loaded a track."
  // 10179 -> 10195: shape motion options drop Drift/Wobble (hand-tested,
  // "these aren't too impressive anyways"), and the image/shape blend pass's
  // base opacity now fades with Amount instead of always painting fully
  // opaque — that always-opaque base was blocking every blend mode from
  // ever mixing against the artboard beneath the layer, only ever against
  // itself. Reported as "blend doesn't work" and "would be nice to blend
  // shapes over other elements."
  // 10195 -> 10229: two follow-ups from hand-testing the above. (1)
  // buildAllMotionCardGrids rebuilds every layer's motion grid on its own
  // unconditional pass (ratio change, undo/redo, scene load) and was still
  // handing shapes the unfiltered option list on that pass, silently undoing
  // the Drift/Wobble removal the moment anything else refreshed the panel —
  // reported live, the cards were back after nothing but scrolling. Now
  // shares one motionOptionsForImageLayer(id) helper with the mount path so
  // there's a single source of truth instead of two copies to keep in sync.
  // (2) intro animation was reported missing entirely from the shape/image
  // Motion tab — the DATA MODEL (introAnimate/introAnimStyle) and the
  // render path (drawImageOverlayLayer) already supported it, the panel
  // template just never got the toggle+grid. Added, wired id-for-id off
  // mountPhotoLayerPanel's existing pattern for the same controls.
  // 10229 -> 10244: fixed the blend+FX interaction ROADMAP flagged as a
  // known gap when Shapes shipped. _fxSuppressBlend was gated on
  // isPhotoLayer(id) only, so an image/shape layer with both a blend mode
  // and a GLFX effect blended inside the isolated offscreen FX buffer
  // (against nothing) instead of against the frame beneath at composite
  // time — photo layers already got this right, image/shape layers never
  // did. Extended blendMode capture to isImageLayer(id), carrying
  // blendOpacity through as composite-time alpha since image layers (unlike
  // photo layers) have a partial-blend Amount slider; drawImageOverlayLayer
  // now skips its own blend pass while _fxSuppressBlend is set, matching the
  // photo-layer pattern of "draw opaque in the buffer, blend once at
  // composite."
  // 10244 -> 10253: wired the animation timing lane's per-layer
  // startSec/durationMs/exitSec into the actual render path
  // (getLayerIntroProgress, drawTextLayer, new getLayerExitAlpha). This has
  // to live here rather than in automation-lane-math.js because it reads
  // getAnimClockMs/easeOutCubic/textLayers/introDurationMs/introStaggerMs —
  // main.js's own render-loop closures — directly; extracting it would mean
  // passing all of those in just to move nine lines out.
  // 10253 -> 10258: added animatableTextOrder, the one ordered-id list both
  // the lane and the layers panel now derive node/row colour position from —
  // without it the two were filtering introOrder slightly differently and
  // could disagree about which colour belonged to which layer.
  // 10258 -> 10273: char-anim intro styles (Split, Typewriter, Scramble, ...)
  // bypass the standard progress/transform computation entirely, which meant
  // they also bypassed the exit-fade multiply added there — a layer using
  // Split never faded out even with a real exit node, reported live. Re-
  // applied as a plain globalAlpha multiply wrapping that whole draw path.
  // 10273 -> 10279: the char-anim fix above still didn't fade, because
  // drawTextLayerPerChar's per-character draw ASSIGNED globalAlpha for its
  // own entrance stagger, silently discarding the caller's exit-fade value.
  // Changed assignment to multiply, confirmed against the actual render
  // (not just the data) that a Split-styled layer now visibly fades.
  // 10279 -> 10301: deep audit found the actual root cause of "none of these
  // are respecting the timeline" — drawTextLayerPerChar (char-anim styles:
  // Split, Rise, Typewriter, ...) never read layer.startSec at all, always
  // timing itself off the old global stagger-index formula. Two of the three
  // layers on the reported scene use char-anim styles, so dragging their
  // entrance node moved and saved data that playback never once looked at.
  // Also fixed both exit-fade sites (char-anim and non-char-anim) to gate on
  // isPlaying/isGenerating the same way the entrance progress already did —
  // without it, a stale non-null introAnimStart left over from a previous
  // play session rendered an exited layer as permanently gone even at rest.
  // 10301 -> 10328: added the lane's scrub preview (setIntroScrubSec /
  // endIntroScrub / scrubbingIntro), letting the scene be previewed at an
  // arbitrary point in its intro/exit timing without starting real
  // playback. Gated into the same three isPlaying/isGenerating checks the
  // previous audit already touched.
  // 10328 -> 10338: Play now resumes from wherever the lane's scrubber was
  // pinned, matching how a scrubber usually pairs with a play button. Reuses
  // scrubbingIntro/introAnimStart rather than adding a second position.
  // 10338 -> 10354: a pinned lane scrub reconstructed its frozen instant via
  // getAnimClockMs() - introAnimStart, which drifted by real time elapsed
  // since the scrub (introAnimStart was set once, never refreshed while
  // idle) — pressing Play seconds later resumed from wherever the scene had
  // silently drifted to. getAnimClockMs() now has a genuine freeze
  // (scrubFrozenClockMs), so a pin is exact regardless of how long it sits.
  // 10354 -> 10364: getAnimClockMs checked a lingering lane scrub BEFORE
  // isGenerating — scrubbing, then exporting without pressing Play/Stop or
  // closing the lane first, froze every exported frame's clock at the same
  // instant. isGenerating now wins unconditionally; scrub freeze only
  // applies to editor preview.
  // 10364 -> 10372: hasAnyIntroAnim() never checked secondary photo/video
  // layers or generic image layers (stickers/shapes) — a scene whose only
  // animated thing was one of these never got introAnimStart set, so it
  // popped in instantly instead of running its intro.
  // 10372 -> 10374: animatableTextOrder never checked the layer's own
  // "Intro animation" toggle, so an animate-off text layer still showed a
  // lane node/coloured border for an animation it wasn't running.
  // 10374 -> 10386: getIntroSequence() never added generic image layers
  // (stickers, shapes) to the stagger list, so getIntroStaggerIndex always
  // fell through to -1 -> clamped to 0 -> every one started at t=0 with no
  // stagger delay, unlike a staggered photo/video layer a few slots later.
  // 10386 -> 10402: anyPhotoMedia()/updateHint()/the Download tooltip all
  // gated on "is there a background image/video" — a relic of when a scene
  // was background+text only. A scene is closer to a blank canvas now (any
  // mix of text/shapes/images), so a text-only or shape-only scene with a
  // song loaded couldn't export and got a stale "Add a background image or
  // video" message that didn't apply to what was actually missing.
  // 10402 -> 10415: setLayerOrder/setIntroOrder reassigned layerOrder but
  // never told the Fabric overlay — kickRender() repaints the visible
  // canvas in the new order, but click hit-testing is a separate proxy
  // stack that only re-syncs via rebuild*Proxies()'s own enforceZOrder().
  // A drag-reorder left the drawn and clickable z-orders permanently
  // disagreeing until an unrelated add/remove happened to trigger a rebuild.
  // 10415 -> 10428: drawTextLayerPerChar() (used by any per-char intro
  // style: Rise, Typewriter, Split, ...) forced bgEnabled:false and never
  // called paintTextBackground at all, so a layer using one of those
  // styles could never show its Background setting, at any point in its
  // lifetime, not just mid-animation.
  // 10428 -> 10435: paintTextBackground left ctx.fillStyle set to the
  // background color; the per-char draw path's plain-fillText branch never
  // restores it, so every character painted in the background's own
  // color — text invisible against its own background box.
  // 10435 -> 10449: the per-char background box painted at full opacity
  // from frame one while characters were still individually flying in —
  // read as a solid plate sitting there first, letters fading into it.
  // Now fades in over the same span the first characters take, only while
  // actually animating.
  // 10449 -> 10461: Torn Edges only ever clipped against an INSET frame —
  // a full-bleed photo has no boundary to tear against, so picking it there
  // just applied the underlying "Worn" grain texture with no visible tear
  // at all. Now auto-insets by a fixed margin the first time it's picked on
  // a full-frame layer, so there's something to tear against.
  // 10469 -> 10481: Torn Edges was a fully static clip shape (seeded purely
  // off width/height) — reported live that it should animate/flutter like
  // it does on video layers elsewhere in the scene. Now reseeds a few times
  // a second while actually playing/exporting/scrubbing.
  // 10481 -> 10509: Torn Edges' flutter had no speed control at all —
  // reported live right after the flutter shipped. Added a per-layer
  // tornEdgeSpeed field, a PHOTO_SETTERS entry so it reaches the primary
  // photo (same reason every other primary-photo field needs one), and a
  // Speed slider in the FX panel (Torn Edges isn't a GL fx, so it never had
  // the normal effect-params slider host populated for it).
  // 10509 -> 10532: measureLayerTextBlock now measures the box relative to
  // the 'top' baseline the renderer draws at (ink-hugging) and exposes
  // topInsetFrac, so the selection border / rotation pivot hug the glyphs the
  // same way the text background already does. Threaded through getLayerTextRect
  // and the three rotation-pivot sites.
  // 10532 -> 10546: template apply loaded a video layer's webp POSTER as its
  // image, clobbering the video applySettingsObject had just loaded — the
  // recurring "video renders as the wrong still image" template bleed. The
  // photo-asset loop now skips the poster for a layer the template declares
  // as a video.
  // 10546 -> 10551: logo delete branch (clearLogo) — the logo could not be
  // deleted at all (fell through to a no-op removeTextLayer('logo')).
  // 10577 -> 10575: clearLogo() retired; logo delete now goes through the
  // generic removeImageLayer() with a singleton guard.
  // 10575 -> 10609: the generic image-layer panel had no background-color
  // control at all — only the logo's bespoke panel did, so every other image
  // layer could not reach a bgColor its draw path has always honoured. This is
  // panel wiring (a delegated-picker branch, a per-card clear handler, and one
  // swatch painter) that has to sit beside the sibling controls in
  // mountImageLayerPanel; extracting one control's listeners into a module
  // while its nine neighbours stay here would obscure it, not decouple it.
  // 10609 -> 10689: mountImageLayerPanel split into buildImageLayerPanelDOM
  // (listeners, once) + syncImageLayerPanel (values, repeatable). Calling
  // applySettings() twice used to re-sync NOTHING on an already-mounted card —
  // opacity and blend both read stale — because the whole function early-
  // returned. The split is what makes a re-populate possible at all, and it
  // costs lines: each control now appears in both halves, plus two extracted
  // helpers (imageLayerSliderSpecs, buildImageBlendCards) that keep the wiring
  // and the value-read reading off ONE table. Not extractable to a module —
  // it touches imageLayers, saveSettings, kickRender, the FX/motion grids and
  // the lock UI; passing ~20 functions across a boundary is rule 4's smell.
  // 10689 -> 10566: the logo's settings panel is now GENERATED from the same
  // buildImageLayerPanelDOM/syncImageLayerPanel pair every image overlay uses,
  // instead of hand-written markup in index.html with a parallel syncLogoUI()
  // (50 lines), initLogoExtendedPanel() (48) and a bespoke top-level listener
  // block (~120). Net -123 here plus -113 in index.html. Ratchet it down.
  // 10566 -> 10569: three lines for the logo→image-layer migration, all of them
  // main.js-local by necessity. One exposes cacheImageForSession to the restore
  // path (it closes over EMBED_MODE and the session keys), and two guard the
  // legacy logo loaders — persistLogoFromUrl and loadLogoFromDataUrl write
  // through the `logo` alias and push 'logo' into layerOrder, which after the
  // migration would resurrect a layer that no longer exists. All three go away
  // with the rest of the logo machinery in the next step, which lowers this
  // budget by far more than it raised it.
  // 10569 -> 10574: five more for the same migration's data-loss review. The
  // cloud pull wrote the logo bitmap to localStorage AFTER applying the
  // settings, so on a new device the migration converted the logo before its
  // only copy existed and produced a permanently blank layer; the write moves
  // ahead of the apply, with a comment saying why the order is load-bearing.
  // 10211 -> 10219: image-overlay layers never had a media thumbnail — the
  // upload card's "current media" preview showed only a generic icon no
  // matter what was on the layer, reading as a second empty upload box next
  // to the real one below it. Wired the same media-thumb.js photo layers
  // already use, at the panel's one central resync point plus the direct
  // write sites that update the card without going through it.
  // 10219 -> 10227: clearImage and the image-overlay clear handler both
  // updated the layer's own card in place but never told the drawer's
  // borrowed "current media" container to re-check whether it should still
  // be visible — clearing left it showing the card's now-empty state
  // instead of hiding, stacking a second "Upload image or video" prompt
  // above the drawer's own. hostMediaCard already re-derives that from
  // current layer state; it just wasn't reachable from here.
  // 10234 -> 10205: seededRand + buildTornEdgePoints and their two tuning
  // constants moved to torn-edge-math.js (pure, seeded RNG + geometry) with
  // their own tests. Only getTornEdgePoints stayed — it reads the render-loop
  // clock and the module-local tornEdgeCache.
  // 10205 -> 10191: the intro/exit animation ARITHMETIC moved to
  // intro-timing-math.js (the "focus-fraction drift" bug class — a 0..1 that
  // must arrive at 1 exactly once). The eased progress formula, the three
  // timing-source branches, the exit-alpha curve and introAnimTransform are
  // now pure and tested; getLayerIntroProgress / getImageIntroProgress /
  // getLayerExitAlpha / introAnimTransform stay here as thin wrappers that
  // read scene + clock state and delegate. Dead easeOutBack deleted.
  // 10191 -> 10203: pushSettingsToCloud now distinguishes a transient network
  // miss (`Failed to fetch` / offline) from a real error — the former warns +
  // toasts + retries once instead of firing a Sentry Error that is pure noise
  // (TRACKVIS-N: one such event, 0 users, already caught).
  // 10204 -> 10224: `_introStartMs` (a performance.now() stamp for a video that
  // buffered in mid-intro) leaked. It was only ever cleared on media-clear, so a
  // value stamped during a template apply survived every later Play and every
  // export. getLayerIntroProgress now ignores it during export; startIntroAnimAt
  // clears every layer's on each epoch (re)start; and applyLoadedVideo only
  // stamps it during a live play session after the slot has opened. Editor
  // playback and export now run the same stagger cascade (videos "faded in at
  // 7 seconds" into the export; reported live on the DJ template).
  // +2: APP_BUILD is injected by vite.config.js at build time (timestamp + short
  // SHA) instead of a hand-edited string that went stale for months.
  // 10226 -> 10227: one line in checkSuperAdmin() to hand the verified user id
  // to window.tvIdentify. analytics.js can't authenticate /auth/me itself (no
  // access token), so without this every production session stayed anonymous
  // in PostHog and session replays were stranded under an anon id. This is the
  // app's only authenticated /auth/me, so the hand-off has to live here.
  // 10227 -> 10229: two calls to rehydrateIconLayers() (template load + scene
  // restore). Icon/mark layers are fully described by iconFile + iconColor but
  // their rasterised bytes only lived in the session-image cache, so they came
  // back broken on another device or after a cache clear. Regenerating from
  // the SVG needs no storage; the call belongs at the load sites in main.js.
  // 10229 -> 10250: rejectOversizeVideo() — an upload size gate for source
  // video (a 150 MB upload strained the editor; the verdict bands and limits
  // are the pure part, in video-trim-math.js). The gate has to sit in the two
  // file-input change handlers, and it shows a hint / toast + fires a
  // warning_shown event, so it is DOM-bound and stays here.
  // 10250 -> 10238: showToast() moved out to public/toast.js (severity-aware
  // now — error toasts wrap and don't auto-dismiss), leaving only the call
  // sites here.
  // 10238 -> 10246: dev (localhost) no longer reads or writes the shared
  // user_settings cloud row at all (pushSettingsToCloud/scheduleCloudSync
  // no-op, pullSettingsFromCloud falls to loadSettings()). Reported live: a
  // template applied on localhost days ago silently became whatever prod
  // had most recently saved, because dev and prod are the same Supabase
  // account with one scene between them.
  // 10246 -> 10260: the template-publish loop now skips (and reports) a
  // photo layer whose _imgEl doesn't match its own _imgSourceUrl, mirroring
  // the mismatch guard restoreSessionImage already has on the read side.
  // Confirmed live: the public "Beyond" template's photo_1788522751015
  // published pointing at a Pexels URL but the uploaded file was a leftover
  // astronaut image from earlier in the session — every future load
  // faithfully reproduced the wrong picture, forever, with nothing to catch
  // it before publish.
  // 10260 -> 10274: capturePosterDataUrl() downscales the publish poster to
  // 480px (matching scaleImageToDataUrl's maxDim elsewhere in this file)
  // instead of shipping it at full 1080x1920 artboard resolution for a
  // picker-grid thumbnail a few hundred px wide.
  // 10274 -> 10276: pullSettingsFromCloud's cloud-restore branch (a signed-in
  // user on a fresh/empty device — no local cache to be local-first about)
  // was missing the rehydrateIconLayers() call that the template-load and
  // local loadSettings() paths already got. Confirmed live: a Firefox
  // session on prod, signed in, restored a saved scene with a stale icon
  // instead of the current template's, because this was the one restore
  // path still skipping it.
  // 10276 -> 10345: setPrimaryBackground(), the single owner of bgImage/
  // bgVideo. It has to live here — those globals are module-level in this
  // file and are getter-only on applySettingsObject's ctx by design — but it
  // REPLACES the scattered primary-background handling that was spread across
  // settings-snapshot.js's video-restore block, applyTemplateFromCatalog's
  // legacy albumArt/video branch and the per-layer asset loop. The decision
  // itself is pure and lives in public/layer-media-source.js with its own
  // tests; what is here is only the DOM/global mutation it cannot do.
  // +6: maskShape/maskFit/tornEdgeSpeed declared in PHOTO_LAYER_DEFAULTS.
  // That object doubles as an allow-list (applyDefaultLayout filters on
  // `k in PHOTO_LAYER_DEFAULTS`), so their absence silently dropped a mask a
  // template declared. `?? DEFAULT` readers are unaffected by the null.
  // +10: the publish guard's mismatch check compares against BOTH recorded
  // sources with the `?v=` buster stripped. Its first version did an exact
  // !== against _imgSourceUrl alone, which flags the normal case (a
  // template-loaded layer whose _imgEl.src is its _templateAsset while
  // _imgSourceUrl is the Pexels breadcrumb) as a mismatch and would have
  // silently skipped legitimate layers on republish.
  // +20: applyMyTemplate re-points a personal template's `_templateAsset` at
  // the user's own asset_urls entry and carries the blob's provenance into the
  // session cache. Without both, "start from a public template, customise,
  // save as mine" reloaded with the ORIGINAL template's picture, because the
  // inherited `_templateAsset` is authoritative to resolveLayerMedia and an
  // unprovenanced blob cannot out-argue it.
  // +17: restoreSessionImage refuses to apply a cached still to a layer that
  // holds or declares a video. The cache is keyed by layer id alone and ids
  // are shared across templates, so another template's still was replacing a
  // video layer's content on reload — reproduced by seeding the cache key.
  // 10398 -> 9720: the hosted-service layer (accounts, cloud sync, quotas,
  // template publishing) was removed; the editor is local-only.
  'public/main.js': 9720,
  // Cohesive subsystem with an explicit deps boundary, but large enough to
  // watch. If it needs to grow, consider whether the new part is really overlay
  // concern or is leaking in from elsewhere.
  // Raised from 2330 for two hit-testing fixes that belong here and nowhere
  // else: locked layers leaving Fabric's hit-test (they were swallowing clicks
  // meant for layers beneath), and leaving crop mode when a layer is locked
  // mid-crop.
  // 2352 -> 2356: notifySelection falls back to getActiveObject(). `opt.selected`
  // is not populated on every selection event Fabric emits, and the early
  // return left the artboard showing a selection box with no matching row in
  // the Layers list. Four lines, all of them the note explaining why.
  // 2356 -> 2364: a LOCKED layer is selectable again (hidden still is not).
  // Locking means "do not let me change this by accident", not "hide it from
  // me" — you have to be able to click one to see which layer it is and reach
  // its unlock. Every transform is locked instead and the controls hidden.
  // 2364 -> 2374: the lock is enforced where the DATA is written, not only
  // where the pointer is handled. Locking the transforms stops Fabric moving
  // the proxy, but the writeback runs on object:modified regardless and
  // re-derived the frame from the proxy — measurably moving a locked layer.
  // 2374 -> 2380: the floating selection toolbar was the last Bootstrap Icons
  // holdout — revert/lock/duplicate/delete, plus a lock toggle using the
  // `className = 'bi bi-...'` pattern that silently froze the play button once
  // lucide replaced the <i> with an <svg>. Now lucide + setIcon, matching the
  // panel's own copy-plus / trash-2 so one action does not have two icons.
  // 2380 -> 2457: hover border. Every proxy is transparent, so nothing showed
  // what you were about to click until you clicked it — Canva and Polotno both
  // outline on hover. Drawn in after:render via _renderControls rather than as
  // a fabric object, because enforceZOrder deletes anything not in proxyById.
  // Also resolves the selection colour from --tv-accent: it was hardcoded
  // #693bff in three places and had silently drifted two accents behind the
  // rest of the app.
  // 2457 -> 2479: the hover outline now hugs a text layer's glyphs instead of
  // its wrap frame. Raised rather than extracted because this is hover
  // RENDERING against a live Fabric object mid-after:render — it reads the
  // proxy's transform and hands the drawing back to Fabric. The pure part
  // (measuring ink width) went where the measuring already lived, in
  // measureLayerTextBlock, which is why main.js came out unchanged in size.
  // 2479 -> 2482: three comment lines recording why on-canvas selection reads
  // --tv-overlay-accent rather than --tv-accent. That distinction has already
  // been lost twice (hardcoded #693bff, then chased to a near-black UI token
  // that is invisible on dark artwork), so the note is worth the lines.
  // 2482 -> 2487: five comment lines recording why a LOCKED layer stops taking
  // canvas clicks. The previous behaviour was deliberate and documented, so
  // reversing it without saying why would read as someone undoing a decision
  // they had not understood.
  // 2487 -> 2502: selecting a text layer now opens its edit settings
  // directly, from both canvas click (notifySelection) and double-click
  // (mouse:dblclick, which also focuses+selects the text field). Reported as
  // unintuitive that selecting text still required a separate click on
  // "Edit" to see anything editable. This is interaction wiring against a
  // live Fabric selection event, not a decision with inputs and an output —
  // there is nothing here to extract into a pure module.
  // 2502 -> 2544: the verb bar floats against the selection now, so this
  // file places TWO toolbars instead of one. The arithmetic did not land
  // here — it went to floating-toolbar-math.js with its own tests, per the
  // decouple-first rule — so what grew is the wiring that reads the live
  // geometry (bounding rect, viewport transform, the stage's real margins)
  // and hands it over. That has to touch Fabric and the DOM by definition.
  // 2564 -> 2571: a hasSelection() getter so ctx-toolbar can tell the
  // difference between "nothing is selected" and "something is selected and
  // I have nothing to show for it" — the second is a bug, and a silent one.
  // 2571 -> 2583: the pill now clears the rotate handle instead of landing
  // on top of it. The arithmetic went to floating-toolbar-math as a
  // `clearance` input with its own tests; what is here is the constant the
  // rotate control itself is now defined from, so the two cannot drift apart
  // and re-park the pill on the handle.
  // 2583 -> 2616: tried making the verb bar's visibility nav-owned instead of
  // selection-owned (positionPrimaryOnly()), to fix Replace being briefly
  // unreachable when New Scene lands on an empty layer's panel with nothing
  // selected on canvas ON PURPOSE. Reverted in fdb0f8a — direct feedback was
  // a "Replace" bar floating with nothing selected read as more broken than
  // the one extra click it was meant to save. Current, correct behavior:
  // nothing selected hides BOTH the bar and the pill, full stop (see
  // positionToolbar's `if (!obj)` branch). Budget left at the high-water mark
  // from the abandoned attempt rather than pared back down, since the file
  // sits comfortably under it (2595 as of the wave corner-handle change) —
  // nothing to gain from chasing it tighter only to raise it again next time.
  // 2616 -> 2617: ensureTextFontsLoaded() now includes weight/style in its
  // font-load spec (was size+family only, silently checking weight 400 even
  // for bold layers) and added a second document.fonts.ready-based rebuild
  // pass after the targeted load() calls, as a safety net for whatever the
  // per-font spec misses. Reported live: a 3-line Abril Fatface (bold) text
  // layer's selection box stayed ~150px short of the actual rendered text —
  // confirmed via direct measurement, correct at the moment measured, but
  // never re-applied to the proxy after the real font became available.
  // 2617 -> 2634: the hover outline now shifts the proxy's centre as well as
  // narrowing its width when it redraws at ink width. Narrowing alone moved
  // the outline off the text, because proxies are originX:'center' while the
  // text hugs an aligned edge — measured ~11px right on a left-aligned layer,
  // the same the other way on a right-aligned one, and only correct for
  // centred text. Geometry lives in text-box-math.js (inkCenterOffset, unit
  // tested); this is the wiring plus restoring `left` alongside `width`.
  // 2634 -> 2651: floating-toolbar quick fill swatch for shape layers,
  // reported as a must-have during hand testing (Stage F, first slice).
  // Reuses the existing shared data-open-color-picker/#globalColorPicker
  // mechanism (main.js) — the only new code here is the button markup and
  // showing/hiding + painting it from deps.imageLayerOf(id)?.shape.
  // 2651 -> 2657: wire the new duplicateImageLayer branch into
  // onDuplicateClick, and auto-open the settings drawer on canvas-click for
  // shape layers (they have no empty state, unlike photo, so there's always
  // something to show).
  // 2657 -> 2640: the floating pill's fill-color swatch removed — it was a
  // second copy of the same control ctx-toolbar.js's action bar already
  // gives text and wave, reported as a design-system mismatch. Lowered per
  // the ratchet rule (shrinking always lowers the budget).
  // 2640 -> 2651: Revert (captureInitialState/onRevertClick) never had an
  // image/shape branch at all — the button was a silent no-op for every
  // image and shape layer, reported live against a shape specifically.
  // 2651 -> 2679: non-uniform resize for shapes, deferred when Stage F
  // first shipped ("buildImageProxy untouched, shapes resize uniformly
  // like every other image-overlay layer" — ROADMAP). Side pills
  // (ml/mr/mt/mb) now show only for shapes (buildImageProxy), hidden
  // top/bottom for kind:'line' specifically since its "height" is
  // strokeWidth not a real second dimension. applyImageProxyGeometry
  // gained a shape branch that reads scaleY independently instead of
  // always re-deriving height from the original aspect, persisting the
  // new ratio onto shape.aspect. lockUniScaling left untouched per the
  // design note already in this file — it doesn't gate side handles in
  // this Fabric setup, only what a modifier key does on a corner drag.
  // 2679 -> 2689: floating pill gained a fifth button, Layers — delegates
  // to the real #railLayers button rather than a new deps edge, and needs
  // no per-type branch (unlike revert/duplicate/delete): opening the
  // Layers panel is the same action for every layer type, so the one
  // shared toolbar template covers all of them for free.
  // 2689 -> 2804: multi-select alignment + object-to-object drag snap. The
  // math itself lives in alignment-math.js/snap-math.js with its own tests;
  // what's here is the Fabric-specific glue that cannot move out —
  // getMultiSelectionMembers/__fabricOverlayAlign close over proxyById and
  // reuse each layer type's own write*ProxyBack so a click-to-align commits
  // exactly like an individual drag would, and the object:moving handler's
  // extension closes over the existing artboard-snap state (vGuide/hGuide,
  // screenPxFactor) it has to coordinate with so the two snaps never both
  // claim the same axis in one frame. notifySelection also gained an
  // early multi-select check: opt.selected[0] on a group-selection event is
  // an individual MEMBER proxy (not the ActiveSelection), which resolves to
  // a real single id and, left unguarded, fires the deferred
  // selectLayerTab(id) -> setActiveObject(singleProxy) that silently
  // collapsed every multi-selection back down to one object — caught live
  // via a forced-selection debug harness, not a passing test, because it
  // only showed up ~50ms after the selection formed.
  // 2804 -> 2819: shift-drag axis lock (Figma/Illustrator convention) — hold
  // shift while dragging to keep an object moving in a straight horizontal
  // or vertical line from the gesture's start. The dominant-axis arithmetic
  // is constrainToAxis() in snap-math.js, tested there; this is just reading
  // opt.e.shiftKey and opt.transform.original (Fabric's own drag-start
  // record, already tracked for its undo/redo use) and applying the result
  // last, after both existing snap passes, so it overrides a snap on the
  // axis being locked without touching a legitimate snap on the free axis.
  // 2819 -> 2870: two real bugs reported live. (1) notifySelection's panel
  // swap ran on a fixed setTimeout(0) regardless of whether the selecting
  // click turned into a drag — reflowing the layout (and shifting the
  // canvas under the cursor) mid-gesture. Now deferred to that gesture's own
  // mouse:up via deferredPanelOpen, which a plain click reaches in the same
  // tick or two (imperceptible) and a drag only reaches on release.
  // (2) dragging/scaling/rotating a multi-selection fired 'object:modified'
  // on the ActiveSelection itself, never the per-proxy commit handlers bound
  // at each member's own creation — so a group drag visibly moved the
  // selection outline but persisted nothing. commitGroupModified() reuses
  // the discard/write-back/reselect pattern __fabricOverlayAlign already
  // established, bound to the canvas-level object:modified event.
  // 2870 -> 2925: live text/image/wave preview during a multi-selection
  // drag. A group drag is pure translation — no member is individually
  // scaled or rotated — so every member can be moved by the SAME delta the
  // group itself moved since the gesture started, with no per-member matrix
  // math. Without this, dragging a group visibly moved only its outline
  // (Fabric's own group transform); every real element stayed frozen until
  // release, because each proxy's own live-update hook
  // (scheduleLiveTextUpdate etc.) is bound on the individual member object,
  // and Fabric only fires object:moving on the ActiveSelection during a
  // group drag, never on its members. Photo layers excluded — frame/content
  // rects, not a simple x/y — they still commit correctly on release via
  // commitGroupModified, just without a live mid-drag preview yet.
  // 2925 -> 3014: two more reported live. (1) group RESIZE had the same
  // ghost-outline gap as group drag — text's own live-update hook is bound
  // per-proxy and Fabric never fires object:scaling on a group's members,
  // only the group itself, so nothing lived-previewed. Reads each member's
  // LIVE absolute box via getBoundingRect() (which correctly composes the
  // group's in-progress transform, unlike the member's own untouched
  // scaleX/scaleY) to derive a per-member scale factor and re-derive
  // x/y/size/wrapWidth from it — text only for now, image/wave/photo have
  // their own scale semantics needing their own conversion and still commit
  // correctly on release via commitGroupModified, just without a live
  // preview yet. (2) object-to-object edge snap existed for drag
  // (object:moving) but not resize — object:scaling's side-handle path now
  // also checks other objects' edges via the same nearestSnap it already
  // used for the artboard, picking whichever candidate is nearer and
  // showing the pink object-guide instead of the purple artboard one when
  // it wins.
  // 3014 -> 3022: the text center<->anchor binders now thread topInsetFrac so
  // the proxy box hugs the ink like the renderer does, staying an exact
  // round-trip inverse.
  // 3022 -> 3033: proxy the logo so it can be selected/moved on canvas — it
  // was kept out of imageLayerIds (many id!=='logo' guards depend on that) and
  // so never got a proxy; included in rebuildImageProxies only.
  'public/fabric-overlay.js': 3040,
  // 1589 -> 1603: export video seeking now carries each layer's own
  // in-point. getActiveExportVideoEntries reads it from the layer rather
  // than mirroring it onto the element — a mirrored copy is the pattern
  // that let the primary photo's globals disagree with its layer.
  // 1603 -> 1610: video seek offsets now resolve through
  // effectiveVideoStart, so a layer supplying the scene's audio plays from
  // clipStart rather than its own in-point.
  // 1610 -> 1618: a failed /export/commit was indistinguishable from a failed
  // WebCodecs encode, so the pipeline "recovered" by re-running the entire
  // export through MediaRecorder — the reported double render. Only 402/429
  // were surfaced; every other status fell through, including the 404 that
  // /export returned in dev because Vite never proxied it.
  // 1618 -> 1657: waitForExportVideosReady() — export's per-frame seek
  // silently no-ops when video.duration isn't finite yet, correct for a
  // mid-export stall but wrong for a video that was JUST attached (e.g.
  // reconnected from IndexedDB by restoreSessionUploads on this boot).
  // Confirmed directly by reproducing it: a fresh <video src=blob> sits at
  // readyState 0 for a real stretch of wall-clock time, and every frame
  // captured in that window was blank. Real customer report: video correct
  // in preview, missing for the first several seconds of the export.
  // 1657 -> 1660: store the raw MediaStream (recordCaptureStream) alongside
  // recordVideoTrack at both capture-start and cleanup sites, needed by
  // requestExportVideoFrame()'s Firefox fallback in main.js.
  // 1660 -> 1686: real customer report (Pexels bg video blank throughout a
  // Firefox export, confirmed via direct readyState inspection — stuck at 1,
  // HAVE_METADATA, never HAVE_CURRENT_DATA). waitForExportVideosReady() only
  // checked duration, not readyState, so export started before any frame had
  // actually decoded; seekVideoElToTime() trusted the 'seeked' event alone,
  // which can fire before readyState reaches 2 too. Both now wait on the real
  // readyState >= 2 condition, not just a proxy event for it.
  // 1686 -> 1688: fireConfetti() import + call on the download-confirm click.
  // 1688 -> 1701: THE actual root cause of the original customer report and
  // today's live repro — the WebCodecs decoder path (recordClipWebCodecs's
  // onBeforeFrame) decoded raw frameIndex/EXPORT_FPS with zero adjustment for
  // a layer's own start offset, always beginning at the source file's own
  // frame 0 regardless of clipStart/videoStart. The <video>-seeking path
  // already handled this correctly (getActiveExportVideoEntries +
  // sourceTimeFor) — Firefox (no WebCodecs) was never affected, which is why
  // earlier same-day testing there looked fine. Chrome/Safari 26+ use
  // WebCodecs and hit this every time. Now shifts by effectiveVideoStart()
  // before decoding, matching the seek path's math.
  // 1701 -> 1718: detect a WebCodecs export that rendered a silent audio
  // track with no thrown error anywhere (real reported bug — a downloaded
  // video with no audio despite a track being loaded) and throw, which
  // routes into the existing WebCodecs->MediaRecorder fallback. Also close a
  // real gate bug: the MediaRecorder path attached an audio track whenever
  // audioCtx existed (true for the whole session) rather than when a track
  // was actually loaded.
  // 1718 -> 1728: both export entry points now clear a lingering lane scrub
  // before setting isPlaying/isGenerating — a defensive no-op once
  // getAnimClockMs's own priority fix landed, but a stuck scrub has no
  // business surviving into an export regardless.
  // 1728 -> 1734: recordAndDownload() had its own inline "background image
  // or video" visual check, duplicating and drifting from anyPhotoMedia() —
  // the Download button lit up for a text/shape-only scene once
  // anyPhotoMedia() was widened, but this separate check still silently
  // no-opped the actual export. Now shares the one check.
  // 1734 -> 1773: export outcome telemetry. export_started had no matching
  // terminal event for any non-success path (quota/sign-in/browser blocks,
  // record/convert failures, cancels), and the server's export_completed
  // skips anonymous users entirely — so "someone tried to export and it
  // didn't finish" was unanswerable. Every exit now emits a client-side
  // export_blocked / export_failed / export_cancelled / export_succeeded,
  // and real failures also go to Sentry.
  // 1792 -> 1825: server-side export-outcome beacon. reportExport() only reaches
  // PostHog from the client, which a content blocker or dead network drops
  // silently — the exact case we needed browser+OS+path data for (the recurring
  // "video in preview, gone from the download" reports, root-caused to the
  // WebCodecs muxer falling back to MediaRecorder). The send + payload live in
  // the new export-telemetry.js; what stayed here is the four exit-point calls
  // plus the WebCodecs-fallback-reason plumbing that lets one export be one row.
  // +8 more: TRACKVIS-K fix — resolve hardwareAcceleration 'prefer-software'
  // (OpenH264, keeps muxer DTS monotonic) in the gate, with a 'no-preference'
  // fallback for browsers whose only AVC encoder is hardware (Safari).
  // +20 more: recordClipWebCodecs now pre-warms videos before the capture loop
  // (waitForExportVideosReady + pre-seek to 0 + decoder first-frame prime) — the
  // MediaRecorder path has done this since b4ce358 but WebCodecs never did, so
  // template Pexels videos rendered black for ~7s and never showed on a clip
  // shorter than their load time.
  // 1853 -> 1768: quota/sign-in gates removed with the hosted-service layer.
  'public/export-pipeline.js': 1768,
  'public/mobile-editor.js': 978,
};

for (const [file, budget] of Object.entries(BUDGET)) {
  test(`${file} stays within its line budget`, () => {
    const actual = lines(file);
    assert.ok(
      actual <= budget,
      `${file} is ${actual} lines, budget is ${budget} (+${actual - budget}).\n` +
      `  Put the new logic in a module instead — see the pure-module rule in CLAUDE.md.\n` +
      `  If growing this file is genuinely right, raise the budget here and say why in the commit.`,
    );
    // Nudge the ratchet down when a file shrinks, so reclaimed space cannot be
    // silently refilled later.
    assert.ok(
      actual > budget - 400,
      `${file} shrank to ${actual} (budget ${budget}). Lower the budget to lock the win in.`,
    );
  });
}

// The other half of the rule: logic that does not touch the DOM belongs in a
// module that cannot touch the DOM. That is what makes it testable in
// `node --test` with no browser, which is the only verification that has been
// reliable in this codebase.
const PURE_MODULES = [
  'public/frame-content-math.js',
  'public/photo-rect-math.js',
  'public/torn-edge-math.js',
  'public/intro-timing-math.js',
  'public/text-box-math.js',
  'public/photo-field-migration.js',
  'public/animated-media.js',
  'public/icon-catalog.js',
  'public/text-decoration-math.js',
  'public/mask-math.js',
  'public/layer-order-math.js',
  'public/template-layers.js',
  'public/motion-grid-sync.js',
  'public/legacy-layer-ids.js',
  'public/wave-density.js',
  'public/template-publish-check.js',
  'public/undo-stack.js',
  'public/elements-catalog.js',
  'public/emoji-catalog.js',
  'public/video-trim-math.js',
  'public/pexels-url.js',
  // Scene defect detection. Runs in three places — a test, a server sweep over
  // every stored template, and the browser as a save-time gate — and they only
  // agree because there is one implementation and it needs no environment.
  'public/scene-lint.js',
  // Whose bug is this, and is it worth reporting? Both answer a filtering
  // question whose failure mode is silently dropping real errors, which is
  // exactly the kind that hides itself without tests.
  'public/foreign-stack.js',
  // Which media a template must carry for each layer. Asks resolveLayerMedia —
  // the same decision restore makes — instead of re-walking the fields, which
  // is what let save and restore disagree three separate times.
  'public/template-bundle.js',
  // Decides what the templates panel shows. List in, list out.
  'public/template-filter.js',
  // Restore-point rules: validation, size cap, failure reporting. Storage is
  // injected, so none of this needs a browser to verify — which matters
  // because a backup that silently fails to write looks exactly like one that
  // was never needed, until someone reloads and needs it.
  'public/scene-restore.js',
  // The text preset library and where a preset lands. Placement needs the
  // measured text block height, which is passed in rather than measured, so
  // the whole thing stays verifiable without a canvas.
  'public/text-presets.js',
  // Puts a ceiling on a promise so a hung template apply cannot latch the
  // panel's `applying` guard forever. Timers are injected, so the whole thing
  // is verifiable in milliseconds without a browser or a real deadline.
  'public/with-deadline.js',
  // How much of a template survives to export. Two settings-snapshot objects
  // in, a category-level summary out — never touches the canvas or DOM that
  // produced either snapshot.
  'public/settings-diff.js',
  // Where the two floating toolbars land for a given selection. Rects and
  // margins in, coordinates out. The clamping and band rules are the part
  // most likely to be wrong (a bar off the stage, a pill under the artboard
  // edge), and all of it is arithmetic — so none of it should need a browser
  // and a live scene to check.
  'public/floating-toolbar-math.js',
  // The fourteen stateless waveform styles, split out of main.js so a
  // waveform can be drawn into any canvas — the live scene's or a style
  // picker's thumbnail — rather than only the one main.js happened to hold
  // a global ctx/color/height for. Every input (ctx aside) is a parameter;
  // geometry is wave-density.js, imported rather than duplicated.
  'public/wave-styles.js',
  // One peak-amplitude scan: is a rendered channel effectively silent. Plain
  // Float32Array in, boolean out — no AudioBuffer, no DOM.
  'public/audio-silence-check.js',
  // Multi-select alignment/distribution. Rects in (already-resolved AABBs,
  // from Fabric's own getBoundingRect()), target positions out — no Fabric,
  // no angle math, so "does align-left actually line up" is answerable by
  // node --test, not a screenshot.
  'public/alignment-math.js',
  // One max-abs peak per bucket over a time window of raw channel samples —
  // parameterized so a lane zoomed into a short clip can get real per-pixel
  // resolution instead of a slice of the whole-song 200-bucket overview.
  // Float32Array in, array out — no AudioBuffer, no DOM.
  'public/waveform-peaks-math.js',
  // The bar-drawing loop itself, extracted from drawTimelineCanvas so the
  // transport strip and the automation lane render peaks through one
  // function instead of two copies that could drift apart.
  'public/waveform-bars-draw.js',
  // Object-to-object drag-snap detection, same reasoning as alignment-math.js
  // — additive to the existing artboard-relative snap in fabric-overlay.js's
  // object:moving handler, which only ever compares against the artboard.
  'public/snap-math.js',
  // Animation-timing lane geometry: time<->x, duration<->y (inverted), tail
  // clamping, node hit-testing, and the same easeOutCubic entrance curve the
  // real renderer uses. Currently consumed only by the throwaway prototype at
  // public/test-automation-lane.html; the module and these tests are the part
  // that survives once a design is chosen, which is why the math went here
  // rather than inline in the prototype.
  'public/automation-lane-math.js',
  // Gives every text layer its own startSec/durationMs, replacing the single
  // global introDurationMs + introOrder-position scheme every existing scene
  // and template was saved under. Runs silently inside applySettingsObject's
  // migrateLayer on every load, so it has to be provably exact against the
  // runtime's own formula (main.js:3534-3536, :3933-3944) without a browser —
  // the property that matters is that nothing visibly shifts on open.
  'public/intro-timing-migration.js',
];

for (const file of PURE_MODULES) {
  test(`${file} has no DOM dependency`, () => {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8')
      // Strip comments first: prose legitimately mentions "window" and
      // "document", and a false failure here would train people to ignore it.
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const banned of ['document.', 'window.', 'localStorage', 'requestAnimationFrame']) {
      assert.ok(
        !src.includes(banned),
        `${file} references ${banned}. Pure modules must stay runnable under node --test.`,
      );
    }
  });
}

// Retired fields must stay retired.
//
// Three of the four regressions in the Full/Inset removal were references to
// deleted identifiers. They are the worst kind of bug to leave uncovered,
// because JS resolves a missing property to `undefined` instead of throwing —
// so the unit suite stayed green while Revert silently restored nothing, the
// mobile zoom read NaN, and `undefined !== 'inset'` pinned every photo layer to
// the artboard. Nothing here would have failed; the app just quietly misbehaved.
//
// The exemptions are the migration boundary, and only there: reading these
// fields is how a saved scene gets converted, so those files are allowed to.
const RETIRED_FIELDS = [
  'imgFit', 'imgInsetScale', 'imgCoverZoom', 'imgFocusX', 'imgFocusY',
  'insetBgMode', 'insetBgOpacity', 'insetBgBlur', 'insetBgExposure',
  'insetBgContrast', 'insetBgSaturation', 'insetBgWarmth',
  'setImgFitMode', 'setImgCoverZoom', 'clampPhotoFocus', 'insetScaleMax',
];

// Nothing outstanding. imgFocusX/imgFocusY used to live on here while the legacy
// drag handlers survived; those handlers are gone and so is the debt.
const KNOWN_REMAINING = {};
const MIGRATION_FILES = new Set([
  'frame-content-math.js',   // migrateToFrameContent reads them by definition
  'photo-rect-math.js',      // legacyRectFromPhotoLayer is the pre-migration path
  'photo-field-migration.js',
  'settings-snapshot.js',    // feeds an old flat save into the migration
  // Re-runs that same migration once a template's own image has loaded. Ten
  // templates describe their layout only in these fields, so reading them IS
  // the conversion — the deferral is the point, not a new dependency.
  'legacy-frame.js',
]);

test('no live code references a field retired with Full/Inset', () => {
  const dir = path.join(ROOT, 'public');
  const offenders = [];
  for (const file of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) {
    if (MIGRATION_FILES.has(file)) continue;
    const src = fs.readFileSync(path.join(dir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    for (const field of RETIRED_FIELDS) {
      if (KNOWN_REMAINING[file]?.includes(field)) continue;
      if (new RegExp(`\\b${field}\\b`).test(src)) offenders.push(`${file} -> ${field}`);
    }
  }
  assert.deepEqual(offenders, [], `retired fields still referenced:\n  ${offenders.join('\n  ')}`);
});

test('every deps.X the overlay uses is supplied by main.js', () => {
  // fabric-overlay reaches into main.js through one injected object. A name that
  // does not exist there resolves to undefined and, with optional-chaining,
  // fails silently — which is how a gesture can stop committing without a
  // single error in the console.
  const overlay = fs.readFileSync(path.join(ROOT, 'public/fabric-overlay.js'), 'utf8');
  const main = fs.readFileSync(path.join(ROOT, 'public/main.js'), 'utf8');
  const block = main.slice(main.indexOf('initFabricOverlay({'));
  const provided = new Set([...block.slice(0, block.indexOf('\n});')).matchAll(/^\s*([A-Za-z_$][\w$]*)\s*[:,(]/gm)].map(m => m[1]));
  const used = new Set([...overlay.matchAll(/deps\.([A-Za-z_$][\w$]*)/g)].map(m => m[1]));
  const missing = [...used].filter(n => !provided.has(n));
  assert.deepEqual(missing, [], `overlay expects deps main.js does not provide: ${missing.join(', ')}`);
});
