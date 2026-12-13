import {
  normalizeStroke, normalizeTextBg, strokeWidthPx, strokeStampOffsets,
  bgPadding, bgCornerRadius, textBgRects, hexToRgba,
} from './text-decoration-math.js';

const TEXT_LOOP = new Set(['off', 'blink', 'glow', 'marquee', 'shake', 'breathe']);
  const IMG_TEXTURE = new Set([
    'off', 'grain', 'grainVignette', 'noise', 'grunge',
    'lightLeak', 'vhs', 'posterize', 'pixel', 'halftone', 'duotone', 'xerox', 'chromatic',
  ]);
  const IMG_MOTION = new Set(['off', 'pulse', 'drift', 'bounce', 'tilt', 'wobble']);

  const TEXT_LOOP_OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'blink', label: 'Blink' },
    { value: 'glow', label: 'Glow pulse' },
    { value: 'marquee', label: 'Marquee' },
    { value: 'shake', label: 'Shake' },
    { value: 'breathe', label: 'Breathe' },
  ];

  const IMG_TEXTURE_OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'grain', label: 'Grain' },
    { value: 'grainVignette', label: 'Film' },
    { value: 'noise', label: 'Noise' },
    { value: 'grunge', label: 'Worn' },
    { value: 'lightLeak', label: 'Light leak' },
    { value: 'vhs', label: 'VHS' },
    { value: 'posterize', label: 'Posterize' },
    { value: 'pixel', label: 'Pixel' },
    { value: 'halftone', label: 'Halftone' },
    { value: 'duotone', label: 'Duotone' },
    { value: 'xerox', label: 'Xerox' },
    { value: 'chromatic', label: 'Chromatic' },
  ];

  const IMG_MOTION_OPTIONS = [
    { value: 'off', label: 'Off' },
    { value: 'pulse', label: 'Pulse' },
    { value: 'drift', label: 'Drift' },
    { value: 'bounce', label: 'Bounce' },
    { value: 'tilt', label: '3D tilt' },
    { value: 'wobble', label: 'Wobble' },
  ];

  function normalizeLoopEffect(v, fallback = 'off') {
    if (v === 'outline') return 'off';
    return TEXT_LOOP.has(v) ? v : fallback;
  }

  function normalizeMarqueeSpeed(v, fallback = 100) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(10, Math.min(400, Math.round(n)));
  }

  function marqueeTextLeft(block, textAlignMode) {
    if (textAlignMode === 'center') return -block.w / 2;
    if (textAlignMode === 'right') return -block.w;
    return 0;
  }

  function normalizeImgTexture(v, fallback = 'off') {
    return IMG_TEXTURE.has(v) ? v : fallback;
  }

  function normalizeImgMotion(v, fallback = 'off') {
    if (v === 'kenburns') return 'bounce';
    return IMG_MOTION.has(v) ? v : fallback;
  }

  let grainTile = null;
  let grainCtx = null;
  let grungePattern = null;
  let photoFxCache = { key: '', canvas: null };

  function invalidatePhotoFxCache() {
    photoFxCache = { key: '', canvas: null };
  }

  function ensureGrainTile() {
    if (!grainTile) {
      grainTile = document.createElement('canvas');
      grainTile.width = grainTile.height = 256;
      grainCtx = grainTile.getContext('2d');
    }
    const size = grainTile.width;
    const id = grainCtx.createImageData(size, size);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = ((Math.random() + Math.random() + Math.random()) / 3) * 255;
      d[i] = d[i + 1] = d[i + 2] = n;
      d[i + 3] = 255;
    }
    grainCtx.putImageData(id, 0, 0);
  }

  function ensureGrungePattern() {
    if (grungePattern) return grungePattern;
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    const paper = g.createImageData(512, 512);
    for (let i = 0; i < paper.data.length; i += 4) {
      const v = 118 + Math.random() * 42;
      paper.data[i] = v + 8;
      paper.data[i + 1] = v;
      paper.data[i + 2] = v - 10;
      paper.data[i + 3] = 255;
    }
    g.putImageData(paper, 0, 0);
    g.globalAlpha = 0.14;
    for (let i = 0; i < 18; i++) {
      const rx = Math.random() * 512;
      const ry = Math.random() * 512;
      const rr = 20 + Math.random() * 70;
      const grad = g.createRadialGradient(rx, ry, 0, rx, ry, rr);
      grad.addColorStop(0, 'rgba(40,24,8,0.35)');
      grad.addColorStop(1, 'rgba(40,24,8,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(rx, ry, rr, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 0.28;
    g.strokeStyle = '#1a1008';
    g.lineWidth = 1;
    for (let i = 0; i < 70; i++) {
      g.beginPath();
      g.moveTo(Math.random() * 512, Math.random() * 512);
      g.lineTo(Math.random() * 512, Math.random() * 512);
      g.stroke();
    }
    grungePattern = c;
    return grungePattern;
  }

  function tileGrain(targetCtx, x, y, w, h, tileSize, ox, oy, alpha, blend) {
    targetCtx.globalCompositeOperation = blend;
    targetCtx.globalAlpha = alpha;
    const src = grainTile.width;
    for (let ty = -tileSize; ty < h + tileSize; ty += tileSize) {
      for (let tx = -tileSize; tx < w + tileSize; tx += tileSize) {
        targetCtx.drawImage(grainTile, 0, 0, src, src, x + tx - ox, y + ty - oy, tileSize, tileSize);
      }
    }
  }

  function drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity = 0.5, coarse = false } = {}) {
    ensureGrainTile();
    const base = coarse ? 240 : 150;
    const fineSize = Math.max(90, Math.round(base * scaleRef()));
    const ox = Math.random() * fineSize;
    const oy = Math.random() * fineSize;
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(x, y, w, h);
    targetCtx.clip();
    tileGrain(targetCtx, x, y, w, h, fineSize, ox, oy, intensity, 'overlay');
    tileGrain(targetCtx, x, y, w, h, fineSize, ox + 41, oy + 29, intensity * 0.5, 'soft-light');
    if (coarse) {
      tileGrain(targetCtx, x, y, w, h, Math.round(fineSize * 1.7), ox * 0.3, oy * 0.3, intensity * 0.35, 'overlay');
    }
    targetCtx.restore();
  }

  function drawVignette(targetCtx, x, y, w, h, alpha = 1) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const r = Math.max(w, h) * 0.72;
    const g = targetCtx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.38)');
    targetCtx.save();
    targetCtx.globalAlpha = alpha;
    targetCtx.fillStyle = g;
    targetCtx.fillRect(x, y, w, h);
    targetCtx.restore();
  }

  function drawFilmDamage(targetCtx, x, y, w, h, scaleRef, { dust = 18, scratches = 3, alpha = 0.5 } = {}) {
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(x, y, w, h);
    targetCtx.clip();
    targetCtx.globalCompositeOperation = 'screen';
    targetCtx.globalAlpha = alpha * 0.45;
    targetCtx.fillStyle = '#f5f0df';
    const scale = scaleRef();
    for (let i = 0; i < dust; i++) {
      const r = (0.8 + Math.random() * 2.4) * scale;
      targetCtx.beginPath();
      targetCtx.arc(x + Math.random() * w, y + Math.random() * h, r, 0, Math.PI * 2);
      targetCtx.fill();
    }
    targetCtx.globalCompositeOperation = 'overlay';
    targetCtx.globalAlpha = alpha * 0.5;
    targetCtx.strokeStyle = '#ffffff';
    targetCtx.lineWidth = Math.max(0.8, 1.1 * scale);
    for (let i = 0; i < scratches; i++) {
      const sx = x + Math.random() * w;
      const sy = y + Math.random() * h;
      const len = h * (0.28 + Math.random() * 0.45);
      targetCtx.beginPath();
      targetCtx.moveTo(sx, sy);
      targetCtx.lineTo(sx + (Math.random() - 0.5) * 16 * scale, sy + len);
      targetCtx.stroke();
    }
    targetCtx.globalCompositeOperation = 'multiply';
    targetCtx.globalAlpha = alpha * 0.16;
    targetCtx.fillStyle = '#f0c36a';
    targetCtx.fillRect(x, y, w, h);
    targetCtx.restore();
  }

  function hexToRgb(hex) {
    const h = (hex || '#888888').replace('#', '');
    const full = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
    const n = parseInt(full, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  const FX_PROCESS_MAX_DIM = 1536;

  function sampleLum(d, sw, sh, px, py) {
    const x = Math.min(sw - 1, Math.max(0, Math.round(px)));
    const y = Math.min(sh - 1, Math.max(0, Math.round(py)));
    const i = (y * sw + x) * 4;
    return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  }

  function applyHalftone(g, d, sw, sh) {
    const cell = Math.max(8, Math.round(Math.min(sw, sh) / 52));
    const cols = Math.ceil(sw / cell);
    const rows = Math.ceil(sh / cell);
    g.fillStyle = '#e8e2d4';
    g.fillRect(0, 0, sw, sh);
    g.fillStyle = '#121212';
    for (let row = 0; row < rows; row++) {
      const cy = row * cell + cell / 2;
      const y0 = row * cell;
      for (let col = 0; col < cols; col++) {
        const cx = col * cell + cell / 2;
        const x0 = col * cell;
        const lum = (
          sampleLum(d, sw, sh, cx, cy)
          + sampleLum(d, sw, sh, x0, y0)
          + sampleLum(d, sw, sh, x0 + cell - 1, y0)
          + sampleLum(d, sw, sh, x0, y0 + cell - 1)
        ) * 0.25;
        const dotR = cell * 0.47 * (1 - lum);
        if (dotR < 0.55) continue;
        g.beginPath();
        g.arc(cx, cy, dotR, 0, Math.PI * 2);
        g.fill();
      }
    }
  }

  function applyXerox(g, img, d, sw, sh) {
    for (let i = 0; i < d.length; i += 4) {
      let lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      lum = Math.max(0, Math.min(255, ((lum / 255 - 0.5) * 1.75 + 0.5) * 255));
      if (lum > 188 && Math.random() < 0.06) lum = 20 + Math.random() * 40;
      else if (lum > 145 && Math.random() < 0.028) lum = 12;
      let v;
      if (lum < 62) v = 0;
      else if (lum < 98) v = 42;
      else if (lum < 142) v = 118;
      else if (lum < 188) v = 198;
      else v = 248;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = Math.min(255, v + 6);
    }
    g.putImageData(img, 0, 0);
  }

  function processPhotoSource(src, { imgTexture, imgPixelBlock, waveColor, bgColor }) {
    if (!src || !IMG_TEXTURE.has(imgTexture)) return src;
    const needsCache = ['posterize', 'pixel', 'duotone', 'halftone', 'xerox'].includes(imgTexture);
    if (!needsCache) return src;
    // Pixel-capture effects snapshot a single frame — skip for animated GIFs
    // (dataset.tvAnimated marks animated media loaded via extension-less blob: URLs)
    if (src instanceof HTMLImageElement && (src.dataset?.tvAnimated === '1' || /\.(gif|webp)(\?|$)/i.test(src.src))) return src;

    const srcW = src.naturalWidth || src.width;
    const srcH = src.naturalHeight || src.height;
    const key = `${imgTexture}_${imgPixelBlock}_${waveColor}_${bgColor}_${srcW}x${srcH}`;
    if (photoFxCache.key === key && photoFxCache.canvas) return photoFxCache.canvas;

    const fitScale = Math.min(1, FX_PROCESS_MAX_DIM / Math.max(srcW, srcH));
    const sw = Math.max(1, Math.round(srcW * fitScale));
    const sh = Math.max(1, Math.round(srcH * fitScale));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const g = c.getContext('2d');
    g.drawImage(src, 0, 0, sw, sh);

    let img;
    try {
      img = g.getImageData(0, 0, sw, sh);
    } catch (_) {
      return src;
    }
    const d = img.data;

    if (imgTexture === 'posterize') {
      const levels = 5;
      const step = 255 / (levels - 1);
      for (let i = 0; i < d.length; i += 4) {
        d[i] = Math.round(d[i] / step) * step;
        d[i + 1] = Math.round(d[i + 1] / step) * step;
        d[i + 2] = Math.round(d[i + 2] / step) * step;
      }
      g.putImageData(img, 0, 0);
    } else if (imgTexture === 'pixel') {
      const block = Math.max(4, Math.min(32, imgPixelBlock || 12));
      const pw = Math.max(1, Math.ceil(sw / block));
      const ph = Math.max(1, Math.ceil(sh / block));
      const small = document.createElement('canvas');
      small.width = pw;
      small.height = ph;
      const sg = small.getContext('2d');
      sg.imageSmoothingEnabled = false;
      sg.drawImage(c, 0, 0, pw, ph);
      g.imageSmoothingEnabled = false;
      g.clearRect(0, 0, sw, sh);
      g.drawImage(small, 0, 0, sw, sh);
      g.imageSmoothingEnabled = true;
    } else if (imgTexture === 'duotone') {
      const a = hexToRgb(waveColor);
      const b = hexToRgb(bgColor);
      for (let i = 0; i < d.length; i += 4) {
        const lum = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
        d[i] = a.r + (b.r - a.r) * lum;
        d[i + 1] = a.g + (b.g - a.g) * lum;
        d[i + 2] = a.b + (b.b - a.b) * lum;
      }
      g.putImageData(img, 0, 0);
    } else if (imgTexture === 'halftone') {
      applyHalftone(g, d, sw, sh);
    } else if (imgTexture === 'xerox') {
      applyXerox(g, img, d, sw, sh);
    }

    photoFxCache = { key, canvas: c };
    return c;
  }

  function drawLightLeak(targetCtx, x, y, w, h, animT, introAlpha = 1) {
    const phase = animT * Math.PI * 2;
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(x, y, w, h);
    targetCtx.clip();
    targetCtx.globalCompositeOperation = 'screen';
    const cx = x + w * (0.2 + Math.sin(phase) * 0.15);
    const cy = y + h * (0.15 + Math.cos(phase * 0.7) * 0.1);
    const r = Math.max(w, h) * 0.55;
    const g = targetCtx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,180,80,0.45)');
    g.addColorStop(0.45, 'rgba(255,90,120,0.18)');
    g.addColorStop(1, 'rgba(255,90,120,0)');
    targetCtx.globalAlpha = 0.85 * introAlpha;
    targetCtx.fillStyle = g;
    targetCtx.fillRect(x, y, w, h);
    targetCtx.restore();
  }

  function drawVhsScanlines(targetCtx, x, y, w, h, animT, introAlpha = 1) {
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(x, y, w, h);
    targetCtx.clip();
    targetCtx.globalAlpha = 0.12 * introAlpha;
    targetCtx.fillStyle = '#000';
    const line = Math.max(2, Math.round(3 * (h / 800)));
    const offset = Math.round((animT * 40) % (line * 2));
    for (let ly = y - line + offset; ly < y + h; ly += line * 2) {
      targetCtx.fillRect(x, ly, w, line);
    }
    targetCtx.globalCompositeOperation = 'screen';
    targetCtx.globalAlpha = 0.06 * introAlpha;
    targetCtx.fillStyle = 'rgba(255,0,80,0.5)';
    targetCtx.fillRect(x + 2, y, w, h);
    targetCtx.globalCompositeOperation = 'multiply';
    targetCtx.globalAlpha = 0.05 * introAlpha;
    targetCtx.fillStyle = 'rgba(0,80,255,0.5)';
    targetCtx.fillRect(x - 2, y, w, h);
    targetCtx.restore();
  }

  function drawPhotoTextures(targetCtx, x, y, w, h, inset, state, helpers) {
    const { imgTexture } = state;
    if (imgTexture === 'off') return;
    const scaleRef = helpers.scaleRef;
    const clipTorn = helpers.clipTornPath;
    const strokeTorn = helpers.strokeTornEdge;
    // Every helper below sets an ABSOLUTE globalAlpha for its own draws,
    // discarding whatever alpha the caller had in effect — drawPhoto() scopes
    // its alpha to the layer's intro-fade progress, but that progress was
    // silently thrown away the instant any texture drew anything, so Torn
    // Edges (and every other texture) rendered at full strength before the
    // photo itself had faded in (a real reported bug). Capture the caller's
    // alpha once here and multiply it through every absolute value below.
    const introAlpha = targetCtx.globalAlpha;

    if (imgTexture === 'grain') {
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.4 * introAlpha });
      return;
    }
    if (imgTexture === 'grainVignette') {
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.55 * introAlpha });
      drawFilmDamage(targetCtx, x, y, w, h, scaleRef, { dust: 22, scratches: 3, alpha: 0.62 * introAlpha });
      drawVignette(targetCtx, x, y, w, h, introAlpha);
      return;
    }
    if (imgTexture === 'noise') {
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.9 * introAlpha, coarse: true });
      return;
    }
    if (imgTexture === 'grunge') {
      const pattern = ensureGrungePattern();
      targetCtx.save();
      if (inset && clipTorn) clipTorn(targetCtx, x, y, w, h);
      else {
        targetCtx.beginPath();
        targetCtx.rect(x, y, w, h);
        targetCtx.clip();
      }
      targetCtx.globalCompositeOperation = 'multiply';
      targetCtx.globalAlpha = 0.38 * introAlpha;
      targetCtx.drawImage(pattern, x, y, w, h);
      targetCtx.globalCompositeOperation = 'soft-light';
      targetCtx.globalAlpha = 0.18 * introAlpha;
      targetCtx.drawImage(pattern, x + 12, y + 8, w, h);
      targetCtx.restore();
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.5 * introAlpha });
      drawFilmDamage(targetCtx, x, y, w, h, scaleRef, { dust: 34, scratches: 5, alpha: 0.72 * introAlpha });
      drawVignette(targetCtx, x, y, w, h, introAlpha);
      if (inset && strokeTorn) strokeTorn(targetCtx, x, y, w, h);
      return;
    }
    if (imgTexture === 'lightLeak') {
      drawLightLeak(targetCtx, x, y, w, h, state.animT, introAlpha);
      return;
    }
    if (imgTexture === 'vhs') {
      drawVhsScanlines(targetCtx, x, y, w, h, state.animT, introAlpha);
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.25 * introAlpha });
      return;
    }
    if (imgTexture === 'xerox') {
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.4 * introAlpha, coarse: true });
      targetCtx.save();
      targetCtx.beginPath();
      targetCtx.rect(x, y, w, h);
      targetCtx.clip();
      targetCtx.globalCompositeOperation = 'multiply';
      targetCtx.globalAlpha = 0.14 * introAlpha;
      targetCtx.fillStyle = '#ccc8be';
      targetCtx.fillRect(x, y, w, h);
      targetCtx.restore();
      return;
    }
    if (imgTexture === 'chromatic') return;
    if (['halftone', 'duotone', 'posterize', 'pixel', 'xerox'].includes(imgTexture)) {
      drawFilmGrain(targetCtx, x, y, w, h, scaleRef, { intensity: 0.12 });
    }
  }

  function drawChromaticOverlay(targetCtx, photo, dx, dy, dw, dh, clip, amount) {
    if (!photo) return;
    const off = amount || 3;
    targetCtx.save();
    targetCtx.beginPath();
    targetCtx.rect(clip.x, clip.y, clip.w, clip.h);
    targetCtx.clip();
    targetCtx.globalCompositeOperation = 'screen';
    targetCtx.globalAlpha = 0.55;
    targetCtx.drawImage(photo, dx - off, dy, dw, dh);
    targetCtx.globalCompositeOperation = 'multiply';
    targetCtx.drawImage(photo, dx + off, dy, dw, dh);
    targetCtx.restore();
  }

  function panBudget(maxPan, photoDim, scale) {
    const zoomHeadroom = Math.max(0, photoDim * (scale - 1) * 0.5);
    return (maxPan > 0 ? maxPan * 0.92 : 0) + zoomHeadroom;
  }

  function computePhotoMotion(motion, {
    animT, loopTimeSec, driftSpeed = 1, react, bass, canvasW, canvasH,
    maxPanX = 0, maxPanY = 0, photoW = 0, photoH = 0,
  }) {
    let scale = 1;
    let panX = 0;
    let panY = 0;
    let rotate = 0;
    let skewX = 0;
    const refW = photoW || canvasW;
    const refH = photoH || canvasH;

    if (motion === 'pulse') {
      if (react > 0) scale = 1 + bass * 0.1;
      else scale = 1 + Math.sin(animT * Math.PI * 4) * 0.035;
    } else if (motion === 'drift') {
      // Use raw continuous seconds so drift never resets at clip boundaries
      const t = (loopTimeSec ?? animT * 10) * 0.5 * driftSpeed;
      const driftX = Math.sin(t) * 0.55 + Math.sin(t * 0.41 + 1.2) * 0.35;
      const driftY = Math.cos(t * 0.73 + 0.5) * 0.55 + Math.cos(t * 0.29) * 0.35;
      scale = 1 + Math.sin(t * 0.5) * 0.03 + (react > 0 ? bass * 0.03 : 0);
      panX = Math.max(-maxPanX, Math.min(maxPanX, driftX * maxPanX * 0.42));
      panY = Math.max(-maxPanY, Math.min(maxPanY, driftY * maxPanY * 0.42));
    } else if (motion === 'bounce') {
      if (react > 0) {
        const punch = Math.pow(Math.max(0, bass - 0.06) / 0.94, 1.8);
        scale = 1 + punch * 0.14;
      } else {
        const bob = Math.abs(Math.sin(animT * Math.PI * 3.5));
        scale = 1 + bob * bob * 0.07;
      }
    } else if (motion === 'tilt') {
      const t = animT * Math.PI * 2;
      const tiltReact = react > 0 ? 1 + bass * 1.8 : 1;
      rotate = Math.sin(t) * 0.055 * tiltReact;
      skewX = Math.sin(t + 0.5) * 0.14 * tiltReact;
      panY = Math.sin(t * 0.8) * maxPanY * 0.35;
      scale = 1 + (react > 0 ? bass * 0.07 : Math.abs(Math.sin(t)) * 0.018);
    } else if (motion === 'wobble') {
      rotate = Math.sin(animT * Math.PI * 6) * 0.025;
    }

    return { scale, panX, panY, rotate, skewX, bass };
  }

  // Paint one run of text with its stroke underneath it.
  //
  // The stroke is stamped filled copies of the glyphs, not ctx.strokeText —
  // see strokeStampOffsets for why. Any shadow stays off during the stamps:
  // shadowing each of ~90 copies is both slow and a muddy smear, and the
  // shadow belongs to the letterform, which is the final fill.
  function paintTextRun(ctx, text, x, y, { stamps, strokeColor, fillStyle }) {
    if (stamps && stamps.length) {
      const shadow = ctx.shadowBlur;
      ctx.shadowBlur = 0;
      ctx.fillStyle = strokeColor;
      for (const o of stamps) ctx.fillText(text, x + o.x, y + o.y);
      ctx.shadowBlur = shadow;
    }
    ctx.fillStyle = fillStyle;
    ctx.fillText(text, x, y);
  }

  // The stroke stamps and per-line background rects for a layer, or nulls when
  // both are off. Measured once per draw rather than per line copy, since the
  // marquee path repeats the same lines across the canvas.
  function textDecorationFor(ctx, layer, block, textAlignMode, fontSize) {
    // Flat fields on the layer rather than nested objects: LAYER_DEFAULTS is
    // spread shallowly into every new text layer, so a nested object would be
    // shared by reference between layers and editing one would edit them all.
    const stroke = normalizeStroke({ width: layer.strokeWidth, color: layer.strokeColor });
    const bg = normalizeTextBg({
      enabled: layer.bgEnabled, color: layer.bgColor, roundness: layer.bgRoundness,
      spread: layer.bgSpread, opacity: layer.bgOpacity,
    });
    const radius = strokeWidthPx(stroke.width, fontSize);
    const stamps = strokeStampOffsets(radius);
    let bgRects = null;
    if (bg.enabled && bg.opacity > 0) {
      const pad = bgPadding(bg.spread, fontSize);
      // Measure the ink RELATIVE TO the 'top' baseline the renderer draws
      // each line at (y = i*lineH, textBaseline='top'). Canvas metrics are
      // baseline-relative, so measuring against any other baseline puts the
      // box in the wrong place — see textBgRects. Max across lines keeps every
      // line's bar the same height (a line with a descender doesn't get a
      // taller box than an all-caps one). The measure runs mid-draw where
      // ctx.font is already the layer's font and textBaseline is already
      // 'top', but save/restore the baseline anyway so this can't depend on
      // ambient state that a future caller might change.
      const prevBaseline = ctx.textBaseline;
      ctx.textBaseline = 'top';
      let ascentTop = 0;
      let descentTop = 0;
      const lineWidths = block.lines.map((l) => {
        const m = ctx.measureText(l);
        if (l) {
          ascentTop = Math.max(ascentTop, m.actualBoundingBoxAscent || 0);
          descentTop = Math.max(descentTop, m.actualBoundingBoxDescent || 0);
        }
        return m.width;
      });
      ctx.textBaseline = prevBaseline;
      // Fallback for the (rare) case where no line reported ink metrics —
      // roughly the old cap-height/descender split so a box still appears.
      if (ascentTop === 0 && descentTop === 0) {
        ascentTop = fontSize * 0.72;
        descentTop = fontSize * 0.2;
      }
      bgRects = textBgRects({
        lineWidths,
        lineH: block.lineH,
        ascentTop,
        descentTop,
        align: textAlignMode, padX: pad.x, padY: pad.y,
      });
    }
    return { stamps, strokeColor: stroke.color, bgRects, bgFill: hexToRgba(bg.color, bg.opacity), bgRoundness: bg.roundness };
  }

  function paintTextBackground(ctx, deco, offsetX = 0) {
    if (!deco.bgRects) return;
    const shadow = ctx.shadowBlur;
    ctx.shadowBlur = 0;
    ctx.fillStyle = deco.bgFill;
    for (const r of deco.bgRects) {
      const radius = bgCornerRadius(deco.bgRoundness, r.h);
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(r.x + offsetX, r.y, r.w, r.h, radius);
      else ctx.rect(r.x + offsetX, r.y, r.w, r.h);
      ctx.fill();
    }
    ctx.shadowBlur = shadow;
  }

  function drawTextLayer(ctx, params) {
    const {
      block, bounds, transform, progress, layer, textAlignMode, textShadowEnabled,
      canvasW, layerFontCss, animT, loopTimeSec, bass, degToRad, fontSize,
    } = params;

    const loop = normalizeLoopEffect(layer.loopEffect, 'off');
    const t = loopTimeSec ?? animT;
    let alpha = progress;
    let dx = transform.dx;
    let dy = transform.dy;
    let scale = transform.scale;

    if (loop === 'blink') {
      alpha *= Math.floor(t * 2.2) % 2 === 0 ? 1 : 0;
    } else if (loop === 'shake') {
      if (bass > 0.55) {
        const shakeAmt = (layer.shakeIntensity ?? 50) / 50;
        dx += (Math.random() - 0.5) * canvasW * 0.012 * shakeAmt;
        dy += (Math.random() - 0.5) * canvasW * 0.004 * shakeAmt;
      }
    } else if (loop === 'breathe') {
      const breatheRate = 1.85 * (layer.breatheSpeed ?? 50) / 50;
      scale *= 1 + Math.sin(t * breatheRate) * 0.12;
    }

    const beat = bass > 0.08 ? bass : (Math.sin(t * 2.4) * 0.5 + 0.5);
    const glowMul = loop === 'glow' ? (layer.glowIntensity ?? 50) / 50 : 0;
    const glowAmt = loop === 'glow' ? (0.18 + beat * 0.72) * glowMul : 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = textAlignMode;
    ctx.textBaseline = 'top';
    ctx.font = layerFontCss(layer);
    ctx.fillStyle = layer.color;

    // textShadowEnabled may be a legacy boolean or the new 0-100 integer
    const shadowIntensity = typeof textShadowEnabled === 'number'
      ? textShadowEnabled
      : (textShadowEnabled ? 50 : 0);
    if (shadowIntensity > 0 || loop === 'glow') {
      ctx.shadowColor = loop === 'glow' ? layer.color : 'rgba(0,0,0,0.8)';
      ctx.shadowBlur = canvasW * (loop === 'glow' ? 0.006 + glowAmt * 0.034 : (shadowIntensity / 100) * 0.025);
      ctx.shadowOffsetY = canvasW * 0.002 * (shadowIntensity / 50);
    }

    // Rotate around the text block's own geometric CENTER, not the raw anchor
    // point (bounds.ax/ay, which is always the block's TOP edge and is only
    // ever the horizontal center for align:'center' text) -- matches the
    // photo layer's rotation pivot (always its rect center) and the Fabric
    // overlay's proxy math, which assumes center-pivot for every layer type.
    // Standard "rotate around an arbitrary point" recipe: translate to that
    // point, rotate, translate back -- so every draw call below this stays
    // completely unchanged, still drawing relative to the anchor at (0,0).
    const centerOffsetX = textAlignMode === 'center' ? 0 : textAlignMode === 'right' ? -block.w / 2 : block.w / 2;
    // Box centre is topInsetFrac*h ABOVE the anchor's usual h/2 — the box now
    // hugs the ink, whose top sits above the draw origin. (No-op for
    // unrotated text; only shifts where a rotated block pivots, matching the
    // Fabric proxy which reads the same offset.)
    const centerOffsetY = block.h * (0.5 + (block.topInsetFrac || 0));
    ctx.translate(bounds.ax + dx, bounds.ay + dy);
    ctx.translate(centerOffsetX, centerOffsetY);
    ctx.rotate(degToRad(layer.rotation || 0));
    ctx.translate(-centerOffsetX, -centerOffsetY);
    ctx.scale(scale, scale);

    const deco = textDecorationFor(ctx, layer, block, textAlignMode, fontSize ?? block.lineH);

    if (loop === 'marquee') {
      const gap = canvasW * 0.12;
      const totalW = block.w + gap;
      const speed = normalizeMarqueeSpeed(layer.marqueeSpeed, 100) / 100;
      const pxPerSec = canvasW * 0.16 * speed;
      const scroll = (t * pxPerSec) % totalW;
      const textLeft = marqueeTextLeft(block, textAlignMode);
      ctx.textAlign = 'left';
      ctx.beginPath();
      ctx.rect(-canvasW, -block.lineH, canvasW * 2, block.h + block.lineH * 2);
      ctx.clip();
      const copies = Math.ceil((canvasW * 2) / Math.max(totalW, 1)) + 2;
      for (let c = -1; c < copies; c++) {
        const ox = textLeft + c * totalW - scroll;
        // textAlign is forced to 'left' for the marquee, so the rects — which
        // were built for the layer's own alignment — are shifted rather than
        // rebuilt.
        paintTextBackground(ctx, deco, ox - marqueeTextLeft(block, textAlignMode));
        block.lines.forEach((line, i) => {
          paintTextRun(ctx, line, ox, i * block.lineH, { ...deco, fillStyle: layer.color });
        });
      }
    } else {
      paintTextBackground(ctx, deco);
      block.lines.forEach((line, i) => {
        if (loop === 'glow') {
          ctx.shadowBlur = canvasW * (0.014 + glowAmt * 0.038);
          paintTextRun(ctx, line, 0, i * block.lineH, { ...deco, fillStyle: layer.color });
          ctx.shadowBlur = canvasW * (0.007 + glowAmt * 0.018);
          ctx.globalAlpha = alpha * 0.55;
          ctx.fillText(line, 0, i * block.lineH);
          ctx.globalAlpha = alpha;
        } else {
          paintTextRun(ctx, line, 0, i * block.lineH, { ...deco, fillStyle: layer.color });
        }
      });
    }

    ctx.restore();
  }

  function drawSceneBeatFlash(ctx, canvasW, canvasH, { enabled, bass, intensity = 50 }) {
    if (!enabled || bass < 0.45) return;
    const scale = intensity / 50; // 1.0 at default 50, 0 at 0, 2.0 at 100
    const flash = (bass - 0.45) * 1.8 * scale;
    if (flash <= 0.02) return;
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(0.55, flash * 0.6);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvasW, canvasH);
    ctx.restore();
  }

  function populateSelect(selectEl, options, value) {
    if (!selectEl) return;
    selectEl.innerHTML = options.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
    selectEl.value = value;
  }

export {
  TEXT_LOOP_OPTIONS,
  IMG_TEXTURE_OPTIONS,
  IMG_MOTION_OPTIONS,
  normalizeLoopEffect,
  normalizeMarqueeSpeed,
  normalizeImgTexture,
  normalizeImgMotion,
  invalidatePhotoFxCache,
  processPhotoSource,
  drawPhotoTextures,
  drawChromaticOverlay,
  computePhotoMotion,
  drawTextLayer,
  paintTextRun,
  textDecorationFor,
  paintTextBackground,
  drawSceneBeatFlash,
  populateSelect,
};

export const TrackVisEffects = {
  TEXT_LOOP_OPTIONS, IMG_TEXTURE_OPTIONS, IMG_MOTION_OPTIONS,
  normalizeLoopEffect, normalizeMarqueeSpeed, normalizeImgTexture, normalizeImgMotion,
  invalidatePhotoFxCache, processPhotoSource, drawPhotoTextures, drawChromaticOverlay,
  computePhotoMotion, drawTextLayer, paintTextRun, textDecorationFor, paintTextBackground,
  drawSceneBeatFlash, populateSelect,
};

// Bridge shim for classic consumers. Remove in Phase C.
window.TrackVisEffects = TrackVisEffects;
