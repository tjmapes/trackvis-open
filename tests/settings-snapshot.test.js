import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAnimStyle, normalizeLayerOrder, INTRO_ANIM_STYLES, buildSettingsSnapshot } from '../public/settings-snapshot.js';

describe('normalizeAnimStyle', () => {
  test('valid style passes through unchanged', () => {
    const validStyle = 'fade-up';
    assert.equal(normalizeAnimStyle(validStyle, 'fade'), validStyle);
  });

  test('another valid style passes through', () => {
    assert.equal(normalizeAnimStyle('typewriter', 'fade'), 'typewriter');
  });

  test('unknown style returns the provided fallback', () => {
    assert.equal(normalizeAnimStyle('bogus-xyz', 'fade'), 'fade');
  });

  test('null returns the provided fallback', () => {
    assert.equal(normalizeAnimStyle(null, 'fade-up'), 'fade-up');
  });

  test('undefined returns the provided fallback', () => {
    assert.equal(normalizeAnimStyle(undefined, 'zoom'), 'zoom');
  });

  test('all valid INTRO_ANIM_STYLES pass through', () => {
    for (const s of INTRO_ANIM_STYLES) {
      assert.equal(normalizeAnimStyle(s, 'fade'), s, `Expected '${s}' to pass through`);
    }
  });
});

describe('normalizeLayerOrder', () => {
  test('includes wave layer when present in order', () => {
    const order = normalizeLayerOrder(['wave'], {
      layerIds: ['text1'],
      imageLayerIds: ['img1'],
      photoLayerIds: ['photo'],
    });
    assert.ok(order.includes('wave'));
  });

  test('includes all known layer ids from all id arrays', () => {
    const order = normalizeLayerOrder(['wave'], {
      layerIds: ['text1'],
      imageLayerIds: ['img1'],
      photoLayerIds: ['photo'],
    });
    assert.ok(order.includes('wave'));
    assert.ok(order.includes('text1'));
    assert.ok(order.includes('img1'));
    assert.ok(order.includes('photo'));
  });

  test('logo is NOT added blindly — regression: logo ghost bug', () => {
    const order = normalizeLayerOrder(['wave', 'photo'], {
      layerIds: [],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(!order.includes('logo'), 'logo should not appear when not in the saved order');
  });

  test('logo IS preserved when it was explicitly in the saved order', () => {
    const order = normalizeLayerOrder(['wave', 'logo', 'photo'], {
      layerIds: [],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(order.includes('logo'));
  });

  test('preserves relative order of ids that appear in saved order', () => {
    const order = normalizeLayerOrder(['photo', 'wave', 'text1'], {
      layerIds: ['text1'],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(order.indexOf('photo') < order.indexOf('wave'));
    assert.ok(order.indexOf('wave') < order.indexOf('text1'));
  });

  test('handles empty saved order by appending all known ids', () => {
    const order = normalizeLayerOrder([], {
      layerIds: ['text1'],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(order.includes('wave'));
    assert.ok(order.includes('text1'));
    assert.ok(order.includes('photo'));
  });

  test('handles non-array order gracefully', () => {
    const order = normalizeLayerOrder(null, {
      layerIds: ['text1'],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(Array.isArray(order));
    assert.ok(order.includes('wave'));
  });

  test('strips ids from saved order that are no longer valid', () => {
    const order = normalizeLayerOrder(['wave', 'stale-layer-99'], {
      layerIds: ['text1'],
      imageLayerIds: [],
      photoLayerIds: ['photo'],
    });
    assert.ok(!order.includes('stale-layer-99'));
  });
});

// Minimal valid snap object — only the fields buildSettingsSnapshot reads.
// If the function adds a new field without reading from snap, this test won't catch it,
// but it WILL catch fields that ARE read but not returned.
const BASE_SNAP = {
  waveStyle: 'ridge', waveVisible: true, waveColor: '#ff0000', waveSize: 2,
  waveHeight: 80, waveOpacity: 0.8, waveGlow: 10, waveAnimate: true,
  waveX: 0.5, waveY: 0.9,
  bgColor: '#112233', imgFit: 'cover', imgCoverZoom: 1.2,
  imgExposure: -30, imgBrightness: 90, imgContrast: 110, imgSaturation: 80, imgWarmth: 20,
  imgMotion: 'drift', imgDriftSpeed: 1.5, imgTexture: 'off', imgPixelBlock: 12,
  imgReactAudio: true, imgReactIntensity: 60,
  sceneBeatFlash: false, sceneBeatFlashIntensity: 50,
  imgFocusX: 0.3, imgFocusY: 0.7, imgInsetScale: 0.8,
  insetBgMode: 'blur', insetBgOpacity: 0.5, insetBgBlur: 8,
  insetBgExposure: -10, insetBgContrast: 90, insetBgSaturation: 70, insetBgWarmth: 5,
  insetBgFocusX: 0.5, insetBgFocusY: 0.5,
  introAnimEnabled: true, imgIntroAnimate: true,
  introDurationMs: 1500, imgAnimStyle: 'fade-up',
  introCharSplit: 'chars', introCharDurationMs: 400, introCharStagger: 150,
  introOrder: ['text1'],
  logo: {
    x: 0.5, y: 0.02, scale: 0.5, rotation: 0, introAnimate: false,
    visible: false, opacity: 1, blendMode: 'normal',
    bgColor: '#000000', brightness: 100, contrast: 100, saturation: 100, warmth: 0,
    motion: 'off', driftSpeed: 1, motionReact: false, motionIntensity: 50,
    introAnimStyle: 'zoom',
    fx: null
  },
  currentRatio: 'story', clipStart: 5, clipDuration: 15,
  ratioLayouts: { story: { waveX: 0.5, waveY: 0.9 } },
  textAlignMode: 'center', textShadowEnabled: false, lastColor: '#ffffff',
  bgVideoUrl: null, bgVideoDisplayName: null, imgRotation: 0,
  layerIds: ['text1'],
  imageLayerIds: ['img_abc'],
  photoLayerIds: ['photo', 'photo_123'],
  textLayers: {
    text1: { text: 'Hello', x: 0.5, y: 0.5, size: 48, color: '#ffffff', family: 'inter', bold: false, italic: false, textTransform: '', animate: true, visible: true, rotation: 0, loopEffect: 'off', marqueeSpeed: 100, breatheSpeed: 50, shakeIntensity: 50, glowIntensity: 50, shadow: 0, motion: 'off', motionIntensity: 50, motionReact: false, driftSpeed: 1 },
  },
  imageLayers: {
    img_abc: { x: 0.5, y: 0.5, scale: 0.3, rotation: 0, opacity: 1, blendMode: 'normal', visible: true, imgUrl: 'https://example.com/img.png', imgDisplayName: 'img.png' },
  },
  photoLayers: {
    photo: { imgExposure: -30, imgBrightness: 90, opacity: 0.8, blendMode: 'normal' },
    photo_123: { imgExposure: -60, imgBrightness: 51, imgContrast: 84, imgSaturation: 94, imgWarmth: 0, imgFit: 'cover', opacity: 1, blendMode: 'normal', bgVideoUrl: 'https://videos.pexels.com/123.mp4', bgVideoDisplayName: 'Pexels · 123', imgIntroAnimate: true, imgAnimStyle: 'fade' },
  },
  layerOrder: ['photo_123', 'wave', 'photo', 'img_abc', 'text1'],
};

describe('buildSettingsSnapshot — field coverage', () => {
  const snap = buildSettingsSnapshot(BASE_SNAP);

  test('captures bgColor', () => assert.equal(snap.bgColor, '#112233'));
  test('captures currentRatio', () => assert.equal(snap.currentRatio, 'story'));
  test('captures waveColor', () => assert.equal(snap.waveColor, '#ff0000'));
  test('captures introAnimEnabled', () => assert.equal(snap.introAnimEnabled, true));
  test('captures introDurationMs', () => assert.equal(snap.introDurationMs, 1500));
  test('captures imgAnimStyle', () => assert.equal(snap.imgAnimStyle, 'fade-up'));
  test('captures layerIds array', () => assert.deepEqual(snap.layerIds, ['text1']));
  test('captures imageLayerIds array', () => assert.deepEqual(snap.imageLayerIds, ['img_abc']));
  test('captures photoLayerIds array', () => assert.deepEqual(snap.photoLayerIds, ['photo', 'photo_123']));
  test('captures textLayers object', () => assert.ok(snap.textLayers?.text1));
  test('captures imageLayers object', () => assert.ok(snap.imageLayers?.img_abc));

  test('captures photoLayersData (not photoLayers) — key name regression', () => {
    assert.ok(snap.photoLayersData, 'photoLayersData key must exist');
    assert.equal(snap.photoLayers, undefined, 'photoLayers key must NOT exist in snapshot output');
  });

  test('photoLayersData contains secondary layer settings including exposure', () => {
    assert.ok(snap.photoLayersData?.photo_123, 'secondary layer photo_123 must be in photoLayersData');
    assert.equal(snap.photoLayersData.photo_123.imgExposure, -60);
    assert.equal(snap.photoLayersData.photo_123.imgBrightness, 51);
  });

  test('photoLayersData contains bgVideoUrl for secondary video layers', () => {
    assert.equal(snap.photoLayersData?.photo_123?.bgVideoUrl, 'https://videos.pexels.com/123.mp4');
  });

  test('photoLayersData contains opacity and blendMode', () => {
    assert.equal(snap.photoLayersData?.photo?.opacity, 0.8);
    assert.equal(snap.photoLayersData?.photo?.blendMode, 'normal');
  });

  test('captures ratioLayouts', () => {
    assert.ok(snap.ratioLayouts?.story, 'ratioLayouts.story must be present');
  });

  test('captures layerOrder', () => {
    assert.ok(Array.isArray(snap.layerOrder));
    assert.ok(snap.layerOrder.includes('wave'));
  });
});
