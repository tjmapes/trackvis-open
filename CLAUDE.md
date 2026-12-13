# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # start Express (port 3000) + Vite dev server (port 5173) concurrently — use port 5173 in browser
npm run dev:api   # Express only (no Vite)
npm run dev:fe    # Vite dev server only (no Express)
npm run build     # production Vite build → dist/
npm start         # production start (no watch)
```

In development, Vite proxies API calls from port 5173 to Express on port 3000. In production, Express serves the Vite build output from `dist/` (falling back to `public/` if `dist/index.html` does not exist). Editing files in `lib/` takes effect immediately on next page load (server restarts automatically via `--watch`).

**Requirements:** Node 20+, FFmpeg on PATH (`brew install ffmpeg`). No `.env` is needed; `.env.example` lists the optional local settings.

**Health check:** `GET /health` reports FFmpeg availability.

## Architecture

This is a single-file Express server (`server.js`) + vanilla JS single-page app (`public/index.html`). No framework, no bundler, no build pipeline.

```
server.js               Express server (API + static serving)
lib/
  convert-store.js      In-memory MP4 convert job store
  sentry.js             Optional server error reporting (SENTRY_DSN)
  export-validation.js  isRecordingTooSmall() — sanity-check WebM size before FFmpeg
public/
  index.html            Single-page app shell
  styles.css            All styles
  desktop-editor.js     Desktop sidebar nav, panel placement, responsive layout switching
  mobile-editor.js      Mobile action bar (Tier 1) and focused panels (Tier 2)
  editor-schema.js      Shared ACTIONS/PANELS schema consumed by both editors
  visual-effects.js     Canvas rendering: photo textures, text loop effects, image motion
  template-loader.js    Fetches /templates/index.json and individual template JSON files
  icons.js              SVG icon loader
  help-guide.js         Help overlay
  templates/            JSON preset files; catalog.json holds metadata overrides
```

**Global app state:** `window.__tvApp` is the main app object set by `index.html`. Both `desktop-editor.js` and `mobile-editor.js` access it via `const tv = () => window.__tvApp`.

**Responsive split:** Desktop (>920px) uses `desktop-editor.js` sidebar. Mobile (≤920px) uses `mobile-editor.js` action bar + slide-up panels. `editor-schema.js` defines `ACTIONS` and `PANELS` shared by both. Format controls (aspect ratio selector) and the status badge are physically moved between DOM hosts depending on viewport via `placeFormatControls()` / `placeStatusElements()`.

## Code structure rules (read before adding code)

These are enforced by `tests/module-budget.test.js`, not by good intentions. Run
`node --test tests/*.test.js` before committing.

**1. New logic goes in a module, not in `main.js`.**
`main.js` is a 10k-line monolith and is under a line budget that only goes down.
If a change wants to add to it, that is the signal to ask where the logic really
belongs — not to raise the budget. Raising a budget is occasionally right; doing
it silently to make the test pass is not. Say why in the commit message.

**2. Anything that can be DOM-free must be DOM-free.**
Geometry, migrations, format conversion, validation — these go in a pure module
with no `document`, `window`, `localStorage`, or `requestAnimationFrame`. The
test enforces this for the existing pure modules; add new ones to that list.

The reason is not neatness. Pure modules are the only thing in this codebase that
can be verified quickly and reliably: `node --test` runs them with no browser, no
dev server, and no live scene to corrupt. Every hard bug this project has had —
focus-fraction drift, the inset reach blowup, forward/inverse mismatches — was
either caught by a unit test or would have been if the code had been extractable.

**3. Write the pure module and its tests BEFORE wiring it up.**
Precedent: `photo-rect-math.js` + `tests/photo-rect-conversion.test.js`, and
`frame-content-math.js` + `tests/frame-content-math.test.js`. Both caught real
inversion bugs before any UI existed. Wiring first means the only way to test is
by hand in a browser, against a real working scene — which has corrupted one
more than once.

**4. When a subsystem needs many injected dependencies, that is a smell.**
`initFabricOverlay` takes ~25. A boundary that everything crosses is not a
boundary. Prefer passing data over passing functions.

**5. Verify with a unit test, not a browser, whenever the question allows it.**
Browser checks are for interaction and rendering. Arithmetic, persistence and
conversion questions should never need a browser to answer.

## FFmpeg Export Pipeline

The client records the canvas as WebM using the MediaRecorder API, then POSTs it to the server for conversion to MP4 (H.264). The full flow:

1. **Client uploads** — POST `/convert` (multipart, field `video`, optional `duration`)
2. **Server validates** — `isRecordingTooSmall()` rejects obviously-empty captures; the clip duration is capped at `MAX_EXPORT_DURATION_SEC`
3. **Job created** — added to the in-memory job store (`lib/convert-store.js`) with status `queued`; server responds `202 { jobId, pollToken }`
4. **Concurrency gate** — `acquireConvertSlot()` limits to `FFMPEG_MAX_CONCURRENT` (default 2) simultaneous FFmpeg processes; excess jobs queue
5. **FFmpeg runs** (`convertToMp4()`):
   - Input: `-fflags +genpts` (fix PTS gaps in WebM)
   - Video stream only (`-map 0:v:0`), scale to max 1080px wide (lanczos, `yuv420p`), 24fps CFR
   - H.264: `libx264`, preset `fast`, CRF 20, maxrate 12M, profile high, level 4.1, bt709 colorspace, `+faststart`
   - Audio: optional (`-map 0:a:0?`), AAC 128k, 48kHz, stereo, `-shortest`
   - Strips metadata (`-map_metadata -1`)
   - Timeout: `max(FFMPEG_TIMEOUT_MIN_MS, duration × FFMPEG_TIMEOUT_MS_PER_SEC)` — kills with SIGKILL
6. **Client polls** — `GET /convert/status/:jobId` (requires the job's `X-Convert-Token` header)
7. **Client downloads** — `GET /convert/download/:jobId`; file deleted and job removed immediately after download
8. **Cleanup** — input file deleted in `finally` block; stale jobs (30 min TTL) purged at start of next `/convert` request

**Important:** the job store is in-memory only. A server restart drops all pending/completed jobs.

## Templates

Templates are JSON files in `public/templates/`. The server dynamically builds `/templates/index.json` by reading all `.json` files in that directory (excluding `catalog.json`). `catalog.json` can provide metadata overrides (ordering, descriptions) merged into the index. Adding a new template = drop a `.json` file in the directory.
