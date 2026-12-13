// Layer settings-panel markup.
//
// Three pure functions: id in, HTML string out. No module state, no DOM, no
// timing — which is the whole point of them living here. They were 366 lines of
// main.js that could be verified only by opening a browser; as a module they can
// be asserted directly, and the assertion that matters is that every id the
// wiring binds to is actually present in the markup (see the tests).
//
// The panels are BUILT here and WIRED in main.js. Keep it that way: the moment
// this file needs a layer's live state, it has stopped being a template and the
// split is no longer worth having.

import { icon } from './icons.js';
import { FONT_FAMILIES } from './fonts.js';

// Alignment glyphs, inline rather than lucide: these are three-bar diagrams
// whose bar lengths encode left/centre/right, which an icon font cannot express
// at 16px. Data, so they live with the markup that uses them.
const ALIGN_SVG_LEFT   = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="2" y1="3.5" x2="9" y2="3.5"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="2" y1="12.5" x2="7" y2="12.5"/></svg>`;
const ALIGN_SVG_CENTER = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="4" y1="3.5" x2="12" y2="3.5"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="5" y1="12.5" x2="11" y2="12.5"/></svg>`;
const ALIGN_SVG_RIGHT  = `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><line x1="7" y1="3.5" x2="14" y2="3.5"/><line x1="2" y1="8" x2="14" y2="8"/><line x1="9" y1="12.5" x2="14" y2="12.5"/></svg>`;

export function buildTextLayerPanelHTML(id) {
  const fontOpts = Object.entries(FONT_FAMILIES)
    .map(([key, v]) => `<option value="${key}">${v.label}</option>`)
    .join('');
  return `
<div class="layer-card" data-layer="${id}" data-settings-panel="${id}">
  <input type="checkbox" id="${id}Visible" checked style="display:none">
  <div class="tv-tabs">
    <button class="tab-btn active" data-settings-tab="style">Adjust</button>
    <button class="tab-btn" data-settings-tab="motion">Motion</button>
  </div>
  <div class="settings-tab-pane" data-tab="style">
    <div class="settings-group">
      <div class="settings-section-label">Size</div>
      <div class="slider-row" style="grid-template-columns:1fr auto">
        <input type="range" class="form-range" id="${id}Size" min="12" max="400" step="1" value="40">
        <input type="number" class="slider-value" id="${id}SizeVal" min="6" max="2000" step="1" value="40" style="width:52px;border:none;background:transparent;text-align:right;padding:0">
      </div>
    </div>
    <div class="settings-group">
      <textarea class="form-control" id="${id}Input" placeholder="Add text…" rows="3" autocomplete="off" spellcheck="false"></textarea>
    </div>
    <div class="settings-group">
      <select class="form-select form-select-sm" id="${id}Font">${fontOpts}</select>
    </div>
    <div class="settings-group">
      <div class="d-flex align-items-center align-items-stretch gap-2">
        <div class="tv-segment flex-shrink-0">
          <button type="button" class="seg-btn fw-bold" id="${id}Bold" title="Bold" aria-pressed="false">B</button>
          <button type="button" class="seg-btn fst-italic" id="${id}Italic" title="Italic" aria-pressed="false">I</button>
          <button type="button" class="seg-btn" id="${id}Upper" title="Uppercase" aria-pressed="false" style="font-size:.7rem;letter-spacing:.04em">AA</button>
          <button type="button" class="seg-btn" id="${id}Lower" title="Lowercase" aria-pressed="false" style="font-size:.7rem;letter-spacing:.04em">aa</button>
        </div>
        <div class="tv-segment flex-grow-1">
          <button type="button" class="seg-btn seg-icon" data-layer-align="${id}" data-align-val="left" title="Align left" aria-label="Align left">${ALIGN_SVG_LEFT}</button>
          <button type="button" class="seg-btn seg-icon" data-layer-align="${id}" data-align-val="center" title="Align center" aria-label="Align center">${ALIGN_SVG_CENTER}</button>
          <button type="button" class="seg-btn seg-icon" data-layer-align="${id}" data-align-val="right" title="Align right" aria-label="Align right">${ALIGN_SVG_RIGHT}</button>
        </div>
      </div>
    </div>
    <div class="settings-group" data-layer-colors="${id}">
      <div class="settings-section-label">Color</div>
      <button type="button" class="color-picker-btn color-picker-btn--lg" data-open-color-picker="layer:${id}" title="Pick color"></button>
    </div>
    <div class="settings-group">
      <div class="slider-row">
        <span class="text-muted small">Line height</span>
        <input type="range" class="form-range" id="${id}LineHeight" min="0.1" max="3" step="0.05" value="1.15">
        <span class="slider-value"></span>
      </div>
    </div>
    <div class="settings-group" hidden>
      <div class="settings-section-label">Shadow</div>
      <div class="slider-row" style="grid-template-columns:1fr auto">
        <input type="range" class="form-range" id="${id}Shadow" min="0" max="100" step="5" value="0">
        <span class="slider-value"></span>
      </div>
    </div>
    <div class="settings-group">
      <div class="slider-row">
        <span class="settings-section-label">Rotate</span>
        <input type="range" class="form-range" id="${id}RotateSlider" min="-180" max="180" step="1" value="0">
        <span class="slider-value" id="${id}RotateLabel" style="cursor:pointer" title="Rotation">0°</span>
      </div>
    </div>
  </div>
  <div class="settings-tab-pane" data-tab="motion" hidden>
    <div class="settings-group">
      <div class="d-flex align-items-center justify-content-between mb-3">
        <label class="small mb-0 settings-section-label" for="${id}Animate">Intro animation</label>
        <div class="form-check form-switch mb-0"><input type="checkbox" class="form-check-input" role="switch" id="${id}Animate" checked></div>
      </div>
      <div id="${id}IntroCardGrid" class="motion-card-grid mb-2"></div>
      <select id="${id}IntroAnimStyle" hidden aria-hidden="true"></select>
      <div id="${id}CharAnimControls" hidden>
        <div id="${id}SplitRow" class="mb-2 mt-1">
          <div class="tv-segment w-100" role="group" aria-label="Split by">
            <button class="seg-btn active" data-char-split="words" data-layer="${id}">Words</button>
            <button class="seg-btn" data-char-split="chars" data-layer="${id}">Chars</button>
          </div>
        </div>
        <div class="slider-row mb-1"><span class="text-muted small">Speed</span><input type="range" class="form-range" id="${id}CharSpeed" min="100" max="1200" step="50" value="400"><span class="slider-value"></span></div>
        <div class="slider-row"><span class="text-muted small">Stagger</span><input type="range" class="form-range" id="${id}CharStagger" min="0" max="200" step="5" value="40"><span class="slider-value"></span></div>
      </div>
    </div>
    <div class="settings-group">
      <div class="settings-section-label">Text FX</div>
      <select id="${id}Loop" hidden></select>
      <div id="${id}FxCardGrid" class="motion-card-grid"></div>
      <div class="slider-row mt-2" id="${id}MarqueeRow" hidden><span class="text-muted small">Speed</span><input type="range" class="form-range" id="${id}MarqueeSpeed" min="10" max="400" step="5" value="100"><span class="slider-value"></span></div>
      <div class="slider-row mt-2" id="${id}BreatheRow" hidden><span class="text-muted small">Speed</span><input type="range" class="form-range" id="${id}BreatheSpeed" min="10" max="200" step="5" value="50"><span class="slider-value"></span></div>
      <div class="slider-row mt-2" id="${id}ShakeRow" hidden><span class="text-muted small">Intensity</span><input type="range" class="form-range" id="${id}ShakeIntensity" min="0" max="100" step="5" value="50"><span class="slider-value"></span></div>
      <div class="slider-row mt-2" id="${id}GlowRow" hidden><span class="text-muted small">Intensity</span><input type="range" class="form-range" id="${id}GlowIntensity" min="10" max="200" step="5" value="50"><span class="slider-value"></span></div>
    </div>
    <div class="settings-group">
      <div class="settings-section-label">Effects</div>
      <select id="${id}GlFxSelect" hidden></select>
      <div id="${id}GlFxCardGrid" class="motion-card-grid" data-motion-target="${id}GlFxSelect" style="grid-template-columns: repeat(3,1fr)"></div>
      <div id="${id}FxSettings" class="motion-settings-panel"></div>
    </div>
  </div>
</div>`;
}

export function buildImageLayerPanelHTML(id) {
  return `
<div class="layer-card" data-layer="${id}" data-settings-panel="${id}">
  <input type="checkbox" id="${id}Visible" checked style="display:none">
  <!-- The "media" tab-btn stays in the DOM (mountShapeControls in
       shape-panel.js repurposes it, relabelled "Adjust", to hold a shape's
       fill/stroke controls alongside this pane's Scale/Opacity/Background/
       Blend) but starts hidden: for a plain (non-shape) image layer it
       duplicated ctx-toolbar.js's own dedicated Replace button one-for-one,
       both doing different halves of the same job (this tab's inline
       upload card vs. the toolbar's drawer/picker flow). Reported as "two
       Replace buttons" / "two upload areas". mountShapeControls unhides it
       when layer.shape is set — see its mediaTabBtn.hidden toggle. -->
  <div class="tv-tabs">
    <button class="tab-btn active" data-settings-tab="media" hidden>Replace</button>
    <button class="tab-btn" data-settings-tab="adjust">Adjust</button>
    <button class="tab-btn" data-settings-tab="motion">Motion</button>
    <button class="tab-btn" data-settings-tab="fx">FX</button>
  </div>
  <!-- Media tab -->
  <div class="settings-tab-pane" data-tab="media">
    <label class="header-upload mb-2" id="${id}UploadBtn" style="cursor:pointer">
      <input type="file" id="${id}FileInput" accept="image/*,video/mp4,video/webm,video/quicktime,video/x-m4v" style="display:none">
      <!-- Same thumbnail buildPhotoLayerPanelHTML's card has, painted by the
           same media-thumb.js — this card never had one, so an overlay
           layer's "current media" preview (borrowed by ctx-toolbar's Replace
           panel) showed only the generic upload icon regardless of what was
           actually on the layer, reading as a second, redundant "upload"
           box next to the real one below it. Reported. -->
      <canvas class="upload-thumb" id="${id}Thumb" width="96" height="96" hidden></canvas>
      <span class="upload-label d-flex align-items-center gap-2 fw-medium">
        <i class="bi bi-image text-muted" aria-hidden="true" id="${id}UploadIcon"></i>
        <span id="${id}UploadLabel" class="upload-label-text">Upload image or video</span>
      </span>
      <button type="button" class="upload-clear-btn" id="${id}ClearBtn" hidden aria-label="Remove media"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
    </label>
    <div class="d-flex gap-2 mb-3">
      <button type="button" class="btn tv-btn-ghost flex-fill img-layer-pexels-btn" id="${id}PexelsBtn" hidden>
        <i class="bi bi-search me-1" aria-hidden="true"></i>Stock
      </button>
      <button type="button" class="btn tv-btn-ghost flex-fill img-layer-sticker-btn" id="${id}StickerBtn" hidden>
        <i class="bi bi-emoji-smile me-1" aria-hidden="true"></i>Stickers
      </button>
    </div>
    <div class="settings-group">
      <div class="slider-row">
        <span class="text-muted small">Scale</span>
        <input type="range" class="form-range" id="${id}Scale" min="0.05" max="1.5" step="0.01" value="0.7">
        <span class="slider-value"></span>
      </div>
      <div class="slider-row">
        <span class="text-muted small">Opacity</span>
        <input type="range" class="form-range" id="${id}Opacity" min="0.05" max="1" step="0.01" value="1">
        <span class="slider-value"></span>
      </div>
      <!-- Background fill painted behind the media. Every image layer's draw
           path has always honoured layer.bgColor; only the logo's bespoke panel
           ever had a control for it. The checkerboard is the "no background"
           state, so it reads as transparent rather than as white. -->
      <div class="d-flex align-items-center justify-content-between mt-2" id="${id}BgColorRow">
        <span class="text-muted small">Background</span>
        <div class="d-flex align-items-center gap-2">
          <button type="button" id="${id}BgColorSwatch" class="color-swatch" data-open-color-picker="imageBg:${id}" style="width:22px;height:22px;border-radius:4px;border:1.5px solid var(--tv-line);background:transparent;background-image:linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%),linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%);background-size:8px 8px;background-position:0 0,4px 4px" aria-label="Layer background color"></button>
          <button type="button" id="${id}BgColorClear" class="btn btn-link btn-sm p-0 text-muted" style="font-size:0.75rem;line-height:1" title="Clear background">None</button>
        </div>
      </div>
    </div>
    <div class="settings-group">
      <div class="settings-section-label">Blend</div>
      <div id="${id}BlendGrid" class="motion-card-grid" style="grid-template-columns:repeat(3,1fr)"></div>
      <select id="${id}BlendMode" hidden></select>
      <div class="slider-row mt-2" id="${id}BlendAmountRow" hidden>
        <span class="text-muted small">Amount</span>
        <input type="range" class="form-range" id="${id}BlendOpacity" min="0" max="1" step="0.01" value="1">
        <span class="slider-value"></span>
      </div>
    </div>
  </div>
  <!-- Adjust tab -->
  <div class="settings-tab-pane" data-tab="adjust" hidden>
    <div class="slider-row">
      <span class="text-muted small">Brightness</span>
      <input type="range" class="form-range" id="${id}Brightness" min="50" max="150" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Contrast</span>
      <input type="range" class="form-range" id="${id}Contrast" min="50" max="150" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Saturate</span>
      <input type="range" class="form-range" id="${id}Saturation" min="0" max="200" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Warmth</span>
      <input type="range" class="form-range" id="${id}Warmth" min="-50" max="50" step="1" value="0">
      <span class="slider-value"></span>
    </div>
  </div>
  <!-- Motion tab -->
  <div class="settings-tab-pane" data-tab="motion" hidden>
    <div class="settings-group">
      <div class="d-flex align-items-center justify-content-between mb-3">
        <label class="small mb-0 settings-section-label" for="${id}AnimateCheckMotion">Intro animation</label>
        <div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" role="switch" id="${id}AnimateCheckMotion"></div>
      </div>
      <div id="${id}IntroAnimCardGrid" class="motion-card-grid"></div>
      <select id="${id}AnimStyle" style="display:none"></select>
    </div>
    <div class="settings-group">
      <div class="settings-section-label">Loop motion</div>
      <div id="${id}MotionCardGrid" class="motion-card-grid" data-motion-target="${id}Motion"></div>
      <div id="${id}MotionSettings" class="motion-settings-panel"></div>
      <select class="form-select form-select-sm" id="${id}Motion" hidden></select>
      <div class="slider-row mt-2" id="${id}DriftRow" hidden>
        <span class="text-muted small">Speed</span>
        <input type="range" class="form-range" id="${id}DriftSpeed" min="0.2" max="3" step="0.05" value="1">
        <span class="slider-value"></span>
      </div>
      <div class="d-flex align-items-center justify-content-between mt-3">
        <label class="small mb-0 settings-section-label" for="${id}ReactCheck">React to audio</label>
        <div class="form-check form-switch mb-0"><input type="checkbox" class="form-check-input" role="switch" id="${id}ReactCheck" checked></div>
      </div>
      <div class="slider-row mt-2">
        <span class="text-muted small">React</span>
        <input type="range" class="form-range" id="${id}ReactIntensity" min="0" max="100" step="1" value="50">
        <span class="slider-value"></span>
      </div>
    </div>
  </div>
  <!-- FX tab -->
  <div class="settings-tab-pane" data-tab="fx" hidden>
    <select id="${id}GlFxSelect" hidden></select>
    <div id="${id}GlFxCardGrid" class="motion-card-grid" data-motion-target="${id}GlFxSelect" style="grid-template-columns:repeat(3,1fr)"></div>
    <div id="${id}FxSettings" class="motion-settings-panel"></div>
  </div>
</div>`;
}

export function buildPhotoLayerPanelHTML(id) {
  const motTarget = `${id}MotionSelect`;
  const texTarget = `${id}TextureSelect`;
  const animStyleSel = `${id}AnimStyle`;
  return `
<div class="layer-card" data-layer="${id}" data-settings-panel="${id}">
  <input type="checkbox" id="${id}Visible" checked style="display:none">
  <!-- No "Media" tab. Replace, Fit and Fill are toolbar verbs now, and the
       media card itself moves into the Replace panel — what was left was a
       tab that clashed with Replace and had no theme of its own. The bg PANE
       stays (it still owns the card and the hidden fit/fill buttons the
       toolbar clicks); it simply has no tab to select it. -->
  <div class="tv-tabs">
    <button class="tab-btn active" data-settings-tab="adjust">Adjust</button>
    <button class="tab-btn" data-settings-tab="motion">Motion</button>
    <button class="tab-btn" data-settings-tab="fx">FX</button>
  </div>

  <!-- BG pane: no longer a tab. Holds the media card (borrowed by the Replace
       panel) and the fit/fill buttons the toolbar drives. -->
  <div class="settings-tab-pane" data-tab="bg" hidden>
    <label class="header-upload mb-2" id="${id}ImgBtn">
      <input type="file" id="${id}ImgInput" accept="image/*,video/mp4,video/webm,video/quicktime,video/x-m4v">
      <!-- The thumbnail is the fastest way to answer "what is on this layer",
           which a filename alone does not — and for video it is the only
           thing that distinguishes it from a photo at a glance. Painted from
           the real media by syncMediaThumb(); hidden until there is one. -->
      <canvas class="upload-thumb" id="${id}Thumb" width="96" height="96" hidden></canvas>
      <span class="upload-label d-flex align-items-center gap-2 fw-medium">
        <i class="bi bi-image text-muted" aria-hidden="true" id="${id}UploadIcon"></i>
        <span class="upload-label-text">Upload image or video</span>
      </span>
      <span class="upload-sub text-muted small">JPG · PNG · MP4 · max 15MB</span>
      <!-- The ONLY progress indicator: a rule along the card's own edge. It
           replaced a percentage in 11px type, and then a spinner beside the
           label — which sat in the middle of the text and said nothing the
           rule was not already saying more precisely. -->
      <span class="upload-progress" id="${id}Progress" hidden></span>
      <button type="button" class="upload-clear-btn" id="${id}ClearBtn" hidden aria-label="Remove background">
        <i class="bi bi-x-lg" aria-hidden="true"></i>
      </button>
    </label>
    <div class="d-flex gap-2 mb-3">
      <button type="button" class="btn btn-sm tv-btn-ghost flex-fill d-flex align-items-center justify-content-center gap-1" id="${id}ReplaceBtn">
        ${icon('image-plus')}Replace media
      </button>
      <!-- Video only: hidden until the layer holds one, because a "Trim"
           control on a photo is a dead end you have to click to discover. -->
      <button type="button" class="btn btn-sm tv-btn-ghost flex-fill d-flex align-items-center justify-content-center gap-1" id="${id}TrimBtn" hidden>
        ${icon('scissors')}Trim
      </button>
      <!-- Offered, never taken automatically while a track is already loaded:
           that track was a deliberate choice. Hidden when this layer already
           supplies the audio, or when there is nothing to swap. -->
      <button type="button" class="btn btn-sm tv-btn-ghost flex-fill d-flex align-items-center justify-content-center gap-1" id="${id}UseAudioBtn" hidden>
        ${icon('volume-2')}Use this audio
      </button>
      <button type="button" class="btn tv-btn-ghost flex-fill img-layer-sticker-btn" id="${id}StickerBtn" hidden>
        <i class="bi bi-emoji-smile me-1" aria-hidden="true"></i>Stickers
      </button>
    </div>
    <input type="checkbox" id="${id}AnimateCheck" checked style="display:none">
    <select id="${id}AnimStyle" style="display:none">
      <option value="fade">Fade</option>
      <option value="fade-up">Fade up</option>
      <option value="fade-down">Fade down</option>
      <option value="slide-left">Slide left</option>
      <option value="slide-right">Slide right</option>
      <option value="zoom">Zoom</option>
    </select>
    <!-- Full/Inset are gone: they were two names for one thing, a frame equal
         to the artboard vs a smaller one. Sizing is the crop handles now, so
         all that survives is the one action a gesture cannot express: snap the
         mask back to filling the artboard. -->
    <div class="d-flex gap-2 mb-3" data-frame-fit hidden>
      <button type="button" class="btn btn-sm tv-btn-ghost flex-fill d-flex align-items-center justify-content-center gap-1" id="${id}FitFrameBtn" title="Reshape the frame to the image and clear the crop">${icon('minimize')}Fit to image</button>
      <button type="button" class="btn btn-sm tv-btn-ghost flex-fill d-flex align-items-center justify-content-center gap-1" id="${id}FillFrameBtn">${icon('expand')}Fill artboard</button>
    </div>
  </div>

  <!-- Adjust tab -->
  <div class="settings-tab-pane" data-tab="adjust" hidden>
    <div class="slider-row">
      <span class="text-muted small">Exposure</span>
      <input type="range" class="form-range grade-exposure" id="${id}ExposureSlider" min="-60" max="60" step="1" value="0">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Brightness</span>
      <input type="range" class="form-range grade-brightness" id="${id}BrightnessSlider" min="50" max="150" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Contrast</span>
      <input type="range" class="form-range grade-contrast" id="${id}ContrastSlider" min="50" max="150" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Saturate</span>
      <input type="range" class="form-range grade-saturation" id="${id}SaturationSlider" min="0" max="200" step="1" value="100">
      <span class="slider-value"></span>
    </div>
    <div class="slider-row">
      <span class="text-muted small">Warmth</span>
      <input type="range" class="form-range grade-warmth" id="${id}WarmthSlider" min="-50" max="50" step="1" value="0">
      <span class="slider-value"></span>
    </div>
    <div class="settings-group mt-3">
      <div class="slider-row">
        <span class="text-muted small">Opacity</span>
        <input type="range" class="form-range" id="${id}OpacitySlider" min="0.05" max="1" step="0.01" value="1">
        <span class="slider-value"></span>
      </div>
      <div class="settings-section-label mt-3">Blend</div>
      <div id="${id}BlendGrid" class="motion-card-grid" style="grid-template-columns:repeat(3,1fr)"></div>
    </div>
  </div>

  <!-- Motion tab -->
  <div class="settings-tab-pane" data-tab="motion" hidden>
    <div class="settings-group">
      <div class="d-flex align-items-center justify-content-between mb-3">
        <label class="small mb-0 settings-section-label" for="${id}AnimateCheck">Intro animation</label>
        <div class="form-check form-switch mb-0"><input class="form-check-input" type="checkbox" role="switch" id="${id}AnimateCheckMotion" checked></div>
      </div>
      <div id="${id}IntroAnimCardGrid" class="motion-card-grid"></div>
    </div>
    <div class="settings-group">
      <div class="settings-section-label">Loop motion</div>
      <div id="${id}MotionCardGrid" class="motion-card-grid" data-motion-target="${motTarget}"></div>
      <div id="${id}MotionSettings" class="motion-settings-panel"></div>
      <select class="form-select form-select-sm" id="${motTarget}" hidden title="Photo motion"></select>
      <div class="slider-row mt-2" id="${id}DriftSpeedRow" style="display:none">
        <span class="text-muted small">Speed</span>
        <input type="range" class="form-range" id="${id}DriftSpeedSlider" min="0.2" max="3" step="0.05" value="1">
        <span class="slider-value"></span>
      </div>
      <div class="d-flex align-items-center justify-content-between mt-3">
        <label class="small mb-0 settings-section-label" for="${id}ReactCheck">React to audio</label>
        <div class="form-check form-switch mb-0"><input type="checkbox" class="form-check-input" role="switch" id="${id}ReactCheck"></div>
      </div>
      <div class="slider-row mt-2">
        <span class="text-muted small">React</span>
        <input type="range" class="form-range" id="${id}ReactSlider" min="0" max="100" step="1" value="50">
        <span class="slider-value"></span>
      </div>
    </div>
  </div>

  <!-- FX tab -->
  <div class="settings-tab-pane" data-tab="fx" hidden>
    <div id="${id}FxCardGrid" class="motion-card-grid" data-motion-target="${texTarget}" style="grid-template-columns: repeat(3,1fr)"></div>
    <div id="${id}FxSettings" class="motion-settings-panel"></div>
    <select class="form-select form-select-sm" id="${texTarget}" hidden title="Photo effect"></select>
    <div class="slider-row" id="${id}PixelBlockRow" style="display:none">
      <span class="text-muted small">Pixel size</span>
      <input type="range" class="form-range" id="${id}PixelBlockSlider" min="4" max="32" step="1" value="12">
      <span class="slider-value"></span>
    </div>
  </div>
</div>`;
}
