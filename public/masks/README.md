# Shape masks

Each file is one closed SVG path in a `0 0 100 100` viewBox. Drop one in and it
appears in the picker — `/masks/index.json` is built from this directory at
request time, and `mask-math.js` derives the rest from the filename.

## Rules

- **Filename is kebab-case**, `.svg`, and becomes the display name
  (`blob-soft.svg` → "Blob Soft"). Anything else is ignored, not guessed at.
- **`viewBox="0 0 100 100"`**, and the shape should fill it. Masks stretch to
  the layer's frame, so a shape that differs from another only in aspect ratio
  is a duplicate — that is why there is no separate "oval" (it is `circle`
  stretched) and no "wide pill".
- **One closed path**, starting with `M` and ending with `Z`. Only the `d`
  attribute is ever read; the SVG itself is never injected anywhere, which is
  what makes an arbitrary file here safe.
- **No fill, stroke, gradient or transform** — they are all discarded.

`tests/mask-math.test.js` checks every shipped file against these rules, so a
malformed mask fails the suite rather than silently making a layer vanish.

## Regenerating the parametric ones

The blobs, ripple, wave, torn edge, burst and flower come from
`tools/generate-masks.py` (Catmull-Rom through control points, normalised to
fill the box). Hand-authored geometry lives in the same file as literal path
strings. Editing a shape means editing that script and re-running it:

```
python3 tools/generate-masks.py
```

## Adding one by hand

Draw it in any vector tool, set the artboard to 100×100, export SVG, and keep
only the path. Then add its slug to `MASK_ORDER` in `mask-math.js` so it lands
somewhere deliberate in the picker rather than at the end.
