import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  LOGO_FIELD_MAP, LOGO_LAYER_ID,
  logoLayerFromFlatSave, flatSaveFromLogoLayer, migrateLogoToImageLayer,
  logoHasOwnArt, decideLogoMigration, remapRatioLayoutsToLogoLayer,
} from '../public/logo-layer-migration.js';

// Stage C step 5. The logo becomes an ordinary image layer, which means its 21
// hand-written persistence fields collapse into the generic spread every other
// image layer already uses.

const IMAGE_LAYER_DEFAULTS = {
  x: 0.5, y: 0.5, scale: 0.7, opacity: 1.0, motion: 'off', motionReact: true,
  motionIntensity: 50, driftSpeed: 1, brightness: 100, contrast: 100,
  saturation: 100, warmth: 0, visible: true, imgUrl: null, blendMode: 'normal',
  blendOpacity: 1.0, isVideo: false, rotation: 0, introAnimate: false,
  introAnimStyle: 'fade', anchorY: 'center', locked: false, bgColor: null,
};

test('every mapped target is a real image-layer field', () => {
  // Pins the mapping against the actual model. A typo'd target would otherwise
  // create a field nothing reads, and the logo would silently lose that value —
  // the exact failure the merge exists to end.
  const known = new Set([...Object.keys(IMAGE_LAYER_DEFAULTS), 'assetUrl', 'fx']);
  for (const field of Object.values(LOGO_FIELD_MAP)) {
    assert.ok(known.has(field), `${field} is not an image-layer field`);
  }
});

test('the mapping is injective', () => {
  const targets = Object.values(LOGO_FIELD_MAP);
  assert.equal(new Set(targets).size, targets.length, 'two flat keys collide on one field');
});

test('a full old save converts to an image layer', () => {
  const layer = logoLayerFromFlatSave({
    logoX: 0.31, logoY: 0.82, logoWidth: 0.44, logoRotation: -12,
    logoAnimate: true, logoAnimStyle: 'zoom', logoVisible: false,
    logoOpacity: 0.6, logoBlendMode: 'screen', logoBgColor: '#ff0000',
    logoBrightness: 110, logoContrast: 95, logoSaturation: 120, logoWarmth: -8,
    logoMotion: 'pulse', logoDriftSpeed: 1.5, logoMotionReact: true,
    logoMotionIntensity: 70, logoAsset: 'https://example.test/logo.png',
    logoFx: { effect: 'sinewave', params: { amp: 3 } },
  }, IMAGE_LAYER_DEFAULTS);

  assert.equal(layer.x, 0.31);
  assert.equal(layer.y, 0.82);
  assert.equal(layer.scale, 0.44);
  assert.equal(layer.rotation, -12);
  assert.equal(layer.introAnimate, true);
  assert.equal(layer.introAnimStyle, 'zoom');
  assert.equal(layer.visible, false);
  assert.equal(layer.opacity, 0.6);
  assert.equal(layer.blendMode, 'screen');
  assert.equal(layer.bgColor, '#ff0000');
  assert.equal(layer.motionIntensity, 70);
  assert.equal(layer.assetUrl, 'https://example.test/logo.png');
  assert.deepEqual(layer.fx, { effect: 'sinewave', params: { amp: 3 } });
});

test('anchorY stays top, overriding the image-layer default', () => {
  // The one real geometry difference. IMAGE_LAYER_DEFAULTS says 'center';
  // inheriting it would move every existing logo down by half its height,
  // because the logo's y is its TOP edge.
  const layer = logoLayerFromFlatSave({ logoX: 0.5, logoY: 0.8 }, IMAGE_LAYER_DEFAULTS);
  assert.equal(layer.anchorY, 'top');
  assert.equal(IMAGE_LAYER_DEFAULTS.anchorY, 'center', 'precondition: the default really does differ');
});

test('unset fields fall back to the defaults rather than becoming undefined', () => {
  const layer = logoLayerFromFlatSave({ logoX: 0.2 }, IMAGE_LAYER_DEFAULTS);
  assert.equal(layer.x, 0.2);
  assert.equal(layer.scale, IMAGE_LAYER_DEFAULTS.scale);
  assert.equal(layer.blendMode, 'normal');
  assert.equal(layer.locked, false);
});

test('a save with no logo at all returns null', () => {
  // "No logo" and "a logo at its defaults" must stay distinguishable: one
  // leaves layerOrder alone, the other inserts a layer into it.
  assert.equal(logoLayerFromFlatSave({ waveX: 0.5, bgColor: '#000' }, IMAGE_LAYER_DEFAULTS), null);
  assert.equal(logoLayerFromFlatSave(null), null);
  assert.equal(logoLayerFromFlatSave(undefined), null);
});

test('an explicitly null fx is preserved, not treated as absent', () => {
  const layer = logoLayerFromFlatSave({ logoX: 0.5, logoFx: null }, IMAGE_LAYER_DEFAULTS);
  assert.equal(layer.fx, null);
});

test('fx is deep-copied, so two layers cannot share params', () => {
  const saved = { logoX: 0.5, logoFx: { effect: 'glitch', params: { amount: 5 } } };
  const a = logoLayerFromFlatSave(saved, IMAGE_LAYER_DEFAULTS);
  const b = logoLayerFromFlatSave(saved, IMAGE_LAYER_DEFAULTS);
  a.fx.params.amount = 99;
  assert.equal(b.fx.params.amount, 5, 'params were aliased between layers');
  assert.equal(saved.logoFx.params.amount, 5, 'the save itself was mutated');
});

test('it does not mutate its inputs', () => {
  const saved = { logoX: 0.31, logoFx: { effect: 'x', params: {} } };
  const defaults = { ...IMAGE_LAYER_DEFAULTS };
  logoLayerFromFlatSave(saved, defaults);
  assert.deepEqual(saved, { logoX: 0.31, logoFx: { effect: 'x', params: {} } });
  assert.deepEqual(defaults, IMAGE_LAYER_DEFAULTS);
});

test('the flat shape round-trips, so an older build can still read the save', () => {
  const original = {
    logoX: 0.31, logoY: 0.82, logoWidth: 0.44, logoRotation: -12,
    logoAnimate: true, logoAnimStyle: 'zoom', logoVisible: false,
    logoOpacity: 0.6, logoBlendMode: 'screen', logoBgColor: '#ff0000',
    logoBrightness: 110, logoContrast: 95, logoSaturation: 120, logoWarmth: -8,
    logoMotion: 'pulse', logoDriftSpeed: 1.5, logoMotionReact: true,
    logoMotionIntensity: 70, logoAsset: 'https://example.test/logo.png',
    logoFx: { effect: 'sinewave', params: { amp: 3 } },
  };
  const back = flatSaveFromLogoLayer(logoLayerFromFlatSave(original, IMAGE_LAYER_DEFAULTS));
  for (const k of Object.keys(original)) {
    assert.deepEqual(back[k], original[k], `${k} did not survive the round trip`);
  }
});

test('the merged layer keeps the id `logo`', () => {
  // layerOrder entries reference it by name, and templates ship arrays
  // containing 'logo'. Renaming it would reorder or drop the layer on load.
  assert.equal(LOGO_LAYER_ID, 'logo');
});

// ─────────────────────────────────────────────────────────────────────────────
// Second step: the logo stops being a CONCEPT, not just a shape. Any scene that
// still carries logo data gets it folded into the ordinary image-layer
// collection under a fresh generic id, so no live code path ever has to
// special-case `id === 'logo'` again.

const LOGO_SHAPED = Object.freeze({
  ...IMAGE_LAYER_DEFAULTS,
  x: 0.31, y: 0.82, scale: 0.44, rotation: -12,
  introAnimate: true, introAnimStyle: 'zoom', visible: false, opacity: 0.6,
  blendMode: 'screen', bgColor: '#ff0000', brightness: 110, contrast: 95,
  saturation: 120, warmth: -8, motion: 'pulse', driftSpeed: 1.5,
  motionReact: true, motionIntensity: 70,
  assetUrl: 'https://example.test/logo.png',
  anchorY: 'top',
  fx: { effect: 'sinewave', params: { amp: 3 } },
});

test('migrateLogoToImageLayer generates a generic image-layer id', () => {
  // Same convention addImageLayer/duplicateImageLayer use — `img_<timestamp>`.
  // A migrated logo has to be indistinguishable from a layer the user added.
  const { id } = migrateLogoToImageLayer(LOGO_SHAPED, [], 1700000000000);
  assert.equal(id, 'img_1700000000000');
});

test('migrateLogoToImageLayer never collides with an existing id', () => {
  // Two logos migrated within the same millisecond, or a scene that already
  // owns `img_<now>`, must not overwrite a live layer.
  const taken = ['img_1700000000000', 'img_1700000000001', 'text1', 'photo'];
  const { id } = migrateLogoToImageLayer(LOGO_SHAPED, taken, 1700000000000);
  assert.ok(!taken.includes(id), `${id} collided with an existing layer`);
  assert.match(id, /^img_\d+$/);
});

test('migrateLogoToImageLayer carries anchorY over unchanged', () => {
  // THE constraint. The logo positions from its top edge; every other image
  // layer from its centre. Converting the coordinate needs the media's aspect
  // ratio, which is not known at restore time — so the field travels as-is and
  // the migrated layer simply keeps a non-default anchorY forever, exactly as
  // if a user had set it by hand.
  const { layer } = migrateLogoToImageLayer(LOGO_SHAPED, [], 1);
  assert.equal(layer.anchorY, 'top');
  assert.equal(layer.y, 0.82, 'y must not be recomputed either');
});

test('migrateLogoToImageLayer preserves every field except the id', () => {
  const { layer } = migrateLogoToImageLayer(LOGO_SHAPED, [], 1);
  assert.deepEqual(layer, LOGO_SHAPED);
});

test('migrateLogoToImageLayer deep-copies fx and shape', () => {
  // The source object stays alive as main.js's orphaned `logo` alias for the
  // rest of the session. A shared nested reference would let edits to one leak
  // into the other.
  const src = { ...LOGO_SHAPED, shape: { kind: 'rect', fill: '#fff' } };
  const { layer } = migrateLogoToImageLayer(src, [], 1);
  layer.fx.params.amp = 99;
  layer.shape.fill = '#000';
  assert.equal(src.fx.params.amp, 3, 'fx params were aliased');
  assert.equal(src.shape.fill, '#fff', 'shape was aliased');
});

test('migrateLogoToImageLayer does not mutate its inputs', () => {
  const src = { ...LOGO_SHAPED, fx: { effect: 'sinewave', params: { amp: 3 } } };
  const before = JSON.stringify(src);
  const taken = ['img_1'];
  migrateLogoToImageLayer(src, taken, 1);
  assert.equal(JSON.stringify(src), before, 'the source logo was mutated');
  assert.deepEqual(taken, ['img_1'], 'the id list was mutated');
});

test('migrateLogoToImageLayer returns null when there is nothing to migrate', () => {
  // A fresh scene, or one that already went through this migration once, is a
  // clean no-op — not an error and not a second empty layer.
  assert.equal(migrateLogoToImageLayer(null, []), null);
  assert.equal(migrateLogoToImageLayer(undefined, []), null);
  assert.equal(migrateLogoToImageLayer('logo', []), null);
});

test('migrateLogoToImageLayer touches no browser globals', () => {
  // Rule 2 of CLAUDE.md, enforced here as well as by module-budget: this is a
  // pure conversion and must be verifiable with no DOM at all.
  // Comments stripped first, the way module-budget does it — this module has to
  // be able to NAME localStorage in prose without being accused of using it.
  const src = fs.readFileSync(new URL('../public/logo-layer-migration.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  for (const global of ['document', 'window', 'localStorage', 'requestAnimationFrame']) {
    assert.ok(!new RegExp(`\\b${global}\\b`).test(src), `logo-layer-migration.js reaches for ${global}`);
  }
});

// ── decideLogoMigration ─────────────────────────────────────────────────────
// The gate that decides whether a legacy logo becomes a layer. Extracted and
// pinned here because the first cut of it lived inline in applySettingsObject
// and got the template-apply case wrong: it tested `assetUrl` alone, so a
// published template row carrying its wordmark in `imgUrl` (which is a real
// shape — in-the-clouds' live row) had it silently discarded.

const decide = (o) => decideLogoMigration(o);

test('logoHasOwnArt accepts either spelling of "the picture is over there"', () => {
  assert.equal(logoHasOwnArt({ assetUrl: '/templates/assets/x.png' }), true);
  assert.equal(logoHasOwnArt({ imgUrl: 'https://cdn/overlay_logo.webp' }), true);
  assert.equal(logoHasOwnArt({ assetUrl: null, imgUrl: null }), false);
  // A blob: URL is scoped to the session that made it, so it is not art that can
  // cross a migration. Counting it sent decideLogoMigration to 'migrate', and
  // adoptLogoMedia (which drops dead blob: URLs) then had nothing to load.
  assert.equal(logoHasOwnArt({ imgUrl: 'blob:http://localhost:5173/abc-123' }), false);
  assert.equal(logoHasOwnArt({ assetUrl: '/templates/assets/x.png', imgUrl: 'blob:x' }), true,
    'a real assetUrl still counts even alongside a dead blob: URL');
  assert.equal(logoHasOwnArt({}), false);
  assert.equal(logoHasOwnArt(null), false);
  assert.equal(logoHasOwnArt(undefined), false);
});

test('decideLogoMigration skips when the save carries no logo at all', () => {
  assert.equal(decide({ hasLogoData: false, inLayerOrder: true, hasOwnArt: true }), 'skip');
  assert.equal(decideLogoMigration(), 'skip');
});

test('decideLogoMigration migrates a normal load when the logo is in the stack', () => {
  assert.equal(decide({ hasLogoData: true, inLayerOrder: true }), 'migrate');
});

test('decideLogoMigration migrates a normal load when the logo has its own art', () => {
  assert.equal(decide({ hasLogoData: true, inLayerOrder: false, hasOwnArt: true }), 'migrate');
});

test('decideLogoMigration checks storage for a save that predates logo entering layerOrder', () => {
  // The very-old-save case. Not "migrate": every pre-merge save carries logo*
  // keys, so migrating on their presence alone invents a layer for people who
  // never had a logo. A bitmap in storage is the only real evidence.
  assert.equal(decide({ hasLogoData: true, inLayerOrder: false, hasOwnArt: false }), 'check-storage');
});

test('decideLogoMigration migrates a catalog template that supplies its own art', () => {
  assert.equal(
    decide({ hasLogoData: true, inLayerOrder: true, hasOwnArt: true, isTemplateApply: true, fromTemplate: true }),
    'migrate',
  );
});

test('decideLogoMigration migrates catalog art carried in imgUrl, not just assetUrl', () => {
  // The Important-1 regression, pinned. A published template row can hold its
  // wordmark in `imgUrl` with a null `logo` column; hasOwnArt has to cover it.
  const logoObj = { imgUrl: 'https://cdn/in-the-clouds/overlay_logo.webp' };
  assert.equal(
    decide({
      hasLogoData: true, inLayerOrder: true, hasOwnArt: logoHasOwnArt(logoObj),
      isTemplateApply: true, fromTemplate: true,
    }),
    'migrate',
  );
});

test('decideLogoMigration skips a catalog template with no art of its own', () => {
  // In the stack but artless. Migrating would mean reading this browser's
  // `img-logo`, i.e. stamping the PREVIOUS scene's wordmark onto a shipped
  // design — so a catalog apply must never reach 'check-storage' either.
  assert.equal(
    decide({ hasLogoData: true, inLayerOrder: true, hasOwnArt: false, isTemplateApply: true, fromTemplate: true }),
    'skip',
  );
  assert.equal(
    decide({ hasLogoData: true, inLayerOrder: false, hasOwnArt: false, isTemplateApply: true, fromTemplate: true }),
    'skip',
  );
});

test('decideLogoMigration lets a my-template apply use the local bitmap, but only in-stack', () => {
  // The user's own saved template refers to the user's own logo, so the stack
  // membership IS enough — but it must not go hunting in storage for one the
  // template never mentioned.
  assert.equal(decide({ hasLogoData: true, inLayerOrder: true, fromTemplate: true }), 'migrate');
  assert.equal(decide({ hasLogoData: true, inLayerOrder: false, fromTemplate: true }), 'skip');
});

test('decideLogoMigration never returns check-storage for any template apply', () => {
  for (const isTemplateApply of [true, false]) {
    for (const inLayerOrder of [true, false]) {
      for (const hasOwnArt of [true, false]) {
        const out = decide({ hasLogoData: true, inLayerOrder, hasOwnArt, isTemplateApply, fromTemplate: true });
        assert.notEqual(out, 'check-storage');
      }
    }
  }
});

// ── remapRatioLayoutsToLogoLayer ────────────────────────────────────────────
// Per-format geometry is stored BY LAYER ID. The migrated layer gets a new one,
// so without this every "the logo sits here in 9:16 but there in 1:1" override
// stops resolving on the next load and is destroyed on the next capture.

test('remapRatioLayoutsToLogoLayer moves layers.logo onto the new id', () => {
  const rl = {
    story: { layers: { logo: { x: 0.5, y: 0.8, scale: 0.4, rotation: 0 }, text1: { x: 0.1 } } },
    square: { layers: { logo: { x: 0.25, y: 0.6, scale: 0.3, rotation: 12 } } },
  };
  const moved = remapRatioLayoutsToLogoLayer(rl, 'img_42');
  assert.equal(moved, 2);
  assert.deepEqual(rl.story.layers.img_42, { x: 0.5, y: 0.8, scale: 0.4, rotation: 0 });
  assert.deepEqual(rl.square.layers.img_42, { x: 0.25, y: 0.6, scale: 0.3, rotation: 12 });
  assert.equal('logo' in rl.story.layers, false);
  assert.equal('logo' in rl.square.layers, false);
  assert.deepEqual(rl.story.layers.text1, { x: 0.1 }, 'other layers are untouched');
});

test('remapRatioLayoutsToLogoLayer converts the legacy flat per-ratio keys too', () => {
  const rl = { story: { logoX: 0.4, logoY: 0.7, logoWidth: 0.35, logoRotation: 5, waveX: 0.5 } };
  assert.equal(remapRatioLayoutsToLogoLayer(rl, 'img_7'), 1);
  assert.deepEqual(rl.story.layers.img_7, { x: 0.4, y: 0.7, scale: 0.35, rotation: 5 });
  assert.equal(rl.story.waveX, 0.5, 'unrelated per-ratio fields survive');
});

test('remapRatioLayoutsToLogoLayer prefers the per-layer object over the flat keys', () => {
  // A slot carrying both is a save straddling the 2026-07-27 format change; the
  // object is what the newer build wrote, the flat keys are its stale ancestor.
  const rl = { story: { logoX: 0.1, logoY: 0.1, layers: { logo: { x: 0.9, y: 0.9 } } } };
  remapRatioLayoutsToLogoLayer(rl, 'img_1');
  assert.deepEqual(rl.story.layers.img_1, { x: 0.9, y: 0.9 });
});

test('remapRatioLayoutsToLogoLayer keeps only the fields an image layer stores', () => {
  const rl = { story: { layers: { logo: { x: 0.5, y: 0.5, scale: 0.4, rotation: 0, size: 64, frame: {} } } } };
  remapRatioLayoutsToLogoLayer(rl, 'img_2');
  assert.deepEqual(Object.keys(rl.story.layers.img_2).sort(), ['rotation', 'scale', 'x', 'y']);
});

test('remapRatioLayoutsToLogoLayer is a no-op when there is no logo geometry', () => {
  const rl = { story: { layers: { text1: { x: 0.2 } }, waveX: 0.5 } };
  const before = JSON.parse(JSON.stringify(rl));
  assert.equal(remapRatioLayoutsToLogoLayer(rl, 'img_3'), 0);
  assert.deepEqual(rl, before);
});

test('remapRatioLayoutsToLogoLayer creates layers{} for a flat-only slot', () => {
  const rl = { square: { logoX: 0.3 } };
  remapRatioLayoutsToLogoLayer(rl, 'img_4');
  assert.deepEqual(rl.square.layers, { img_4: { x: 0.3 } });
});

test('remapRatioLayoutsToLogoLayer tolerates junk without throwing', () => {
  assert.equal(remapRatioLayoutsToLogoLayer(null, 'img_5'), 0);
  assert.equal(remapRatioLayoutsToLogoLayer(undefined, 'img_5'), 0);
  assert.equal(remapRatioLayoutsToLogoLayer({}, 'img_5'), 0);
  assert.equal(remapRatioLayoutsToLogoLayer({ story: null, square: 7 }, 'img_5'), 0);
  assert.equal(remapRatioLayoutsToLogoLayer({ story: { layers: { logo: { x: 1 } } } }, ''), 0);
});
