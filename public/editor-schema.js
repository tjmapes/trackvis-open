const ACTION_ICON_FILES = {
  audioLines: 'audio-lines.svg',
  blend: 'blend.svg',
  expand: 'expand.svg',
  flame: 'flame.svg',
  palette: 'palette.svg',
  pencil: 'pencil.svg',
  ruler: 'ruler-dimension-line.svg',
  trash: 'trash.svg',
  wand: 'wand-sparkles.svg',
};

function icon(name) {
  const file = ACTION_ICON_FILES[name] || `action-${name}.svg`;
  return `<img src="/icons/${file}" alt="" aria-hidden="true">`;
}

const ACTIONS = {
  text: [
    { id: 'edit', label: 'Edit', icon: icon('pencil') },
    { id: 'font', label: 'Font', icon: icon('font') },
    { id: 'color', label: 'Color', icon: icon('palette') },
    { id: 'rotate', label: 'Rotate', icon: icon('rotate') },
    { id: 'animate', label: 'Animate', icon: icon('motion') },
    { id: 'delete', label: 'Clear', icon: icon('trash'), danger: true },
  ],
  photo: [
    { id: 'media', label: 'Media', icon: icon('media') },
    { id: 'frame', label: 'Frame', icon: icon('expand') },
    { id: 'adjust', label: 'Adjust', icon: icon('adjust') },
    { id: 'motion', label: 'Motion', icon: icon('motion') },
    { id: 'effects', label: 'Effects', icon: icon('wand') },
  ],
  wave: [
    { id: 'style', label: 'Style', icon: icon('audioLines') },
    { id: 'show', label: 'Show', icon: icon('blend') },
    { id: 'color', label: 'Color', icon: icon('palette') },
    { id: 'size', label: 'Size', icon: icon('ruler') },
    { id: 'opacity', label: 'Opacity', icon: icon('blend') },
    { id: 'glow', label: 'Glow', icon: icon('flame') },
  ],
  scene: [
    { id: 'media', label: 'Media', icon: icon('media') },
    { id: 'canvas', label: 'Canvas', icon: icon('canvas') },
    { id: 'layout', label: 'Layout', icon: icon('layout') },
    { id: 'reset', label: 'Reset', icon: icon('reset') },
  ],
};

const DESKTOP_GROUPS = {
  photo: ['frame', 'motion', 'effects', 'adjust'],
  wave: ['style', 'color', 'size', 'opacity', 'glow'],
};

const PANELS = {
  text: {
    edit: {
      title: 'Text',
      fields: [
        { type: 'textInput', target: 'textInput' },
        { type: 'range', target: 'textSize', label: 'Size' },
      ],
    },
    font: {
      title: 'Font',
      fields: [
        { type: 'select', target: 'textFont', label: 'Font' },
        { type: 'toggleRow', toggles: [
          { label: 'B', target: 'textBold' },
          { label: 'I', target: 'textItalic', italic: true },
        ] },
      ],
    },
    color: { title: 'Color', fields: [{ type: 'swatches', target: 'textColor' }] },
    rotate: { title: 'Rotate', fields: [{ type: 'stepper', target: 'text' }] },
    animate: {
      title: 'Animate',
      fields: [
        { type: 'switch', target: 'textAnimate', label: 'Animate this text' },
        { type: 'select', target: 'textAnimStyle', label: 'Style' },
        { type: 'select', target: 'textLoop', label: 'Effect' },
        { type: 'range', target: 'textMarqueeSpeed', label: 'Marquee speed', format: 'pct' },
      ],
    },
  },
  photo: {
    media: {
      title: 'Media',
      fields: [{ type: 'mediaButton', target: 'image', title: 'Choose new image', sub: 'JPG · PNG · max 15MB' }],
    },
    frame: {
      title: 'Frame',
      fields: [
        { type: 'label', label: 'Fit' },
        { type: 'photoScale' },
        { type: 'label', label: 'Rotate' },
        { type: 'stepper', target: 'img' },
      ],
    },
    adjust: {
      title: 'Adjust',
      fields: [
        { type: 'range', target: 'imgExposure', label: 'Exposure', format: 'signed' },
        { type: 'range', target: 'imgContrast', label: 'Contrast', format: 'pct' },
        { type: 'range', target: 'imgSaturation', label: 'Saturation', format: 'pct' },
        { type: 'range', target: 'imgWarmth', label: 'Warmth', format: 'signed' },
      ],
    },
    motion: {
      title: 'Motion',
      fields: [
        { type: 'select', target: 'imgMotion', label: 'Motion' },
        { type: 'switch', target: 'imgReact', label: 'React to audio' },
        { type: 'range', target: 'imgReactIntensity', label: 'Intensity' },
      ],
    },
    effects: {
      title: 'Effects',
      fields: [
        { type: 'select', target: 'imgTexture', label: 'Effect' },
        { type: 'range', target: 'imgPixelBlock', label: 'Pixel size' },
      ],
    },
  },
  wave: {
    style: { title: 'Style', fields: [{ type: 'select', target: 'waveStyle', label: 'Wave style' }] },
    show: { title: 'Show', fields: [{ type: 'switch', target: 'waveVisible', label: 'Show waveform' }] },
    color: { title: 'Color', fields: [{ type: 'swatches', target: 'waveColor' }] },
    size: {
      title: 'Size',
      fields: [
        { type: 'range', target: 'waveWidth', label: 'Width', format: 'scalePct' },
        { type: 'range', target: 'waveHeight', label: 'Height' },
      ],
    },
    opacity: { title: 'Opacity', fields: [{ type: 'range', target: 'waveOpacity', format: 'unitPct' }] },
    glow: { title: 'Glow', fields: [{ type: 'range', target: 'waveGlow' }] },
  },
  scene: {
    media: { title: 'Media', fields: [{ type: 'mediaStack' }] },
    canvas: { title: 'Canvas', fields: [
      { type: 'switch', target: 'textShadow', label: 'Text shadow' },
      { type: 'switch', target: 'sceneBeatFlash', label: 'Beat flash' },
      { type: 'swatches', target: 'bgColor' },
    ] },
    layout: { title: 'Layout', fields: [{ type: 'alignGrid' }, { type: 'actionButton', target: 'stackText', label: 'Stack text vertically' }] },
    reset: { title: 'Reset', fields: [{ type: 'actionButton', target: 'resetLayout', label: 'Reset layout to defaults' }] },
  },
};

const ALIASES = {
  photo: { replace: 'media', fit: 'frame', size: 'frame', rotate: 'frame', look: 'adjust', texture: 'effects', audio: 'motion', react: 'motion' },
  scene: { background: 'canvas', align: 'layout', stack: 'layout' },
};

export { ACTIONS, PANELS, ALIASES, DESKTOP_GROUPS, icon };
export const TVEditorSchema = { ACTIONS, PANELS, ALIASES, DESKTOP_GROUPS, icon };

// Bridge shim: mobile-editor.js and future classic consumers read this.
// Remove in Phase C when all consumers import directly.
window.TVEditorSchema = TVEditorSchema;
