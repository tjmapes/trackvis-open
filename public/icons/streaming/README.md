# Streaming icons

Drop an SVG in here and it appears in the picker. There is no registry to
update: `/icons/streaming/index.json` is built from this directory at request
time, and `public/icon-catalog.js` derives everything else from the filename.

## Naming

```
<platform>-<shape>.svg      shape is "icon" (symbol) or "logo" (wordmark)
```

```
spotify-icon.svg
spotify-logo.svg
apple-music-icon.svg        multi-word platforms are fine; the shape anchors the parse
```

Anything that does not match this — a README, a stray asset, an old `-mono`
suffix — is ignored rather than guessed at, so it will simply not show up.

## One file per shape

Exactly one symbol and at most one wordmark per platform. No color variants, no
white or black variants.

Every mark must be authored as a single color with `fill="currentColor"`. The
picker recolors it on placement and the layer's Adjust tab recolors it again
afterwards, so a second file could only ever produce what the color control
already produces.

The brand color is data, not an asset: `BRAND_COLORS` in `icon-catalog.js`. It
is only the color a freshly placed mark starts at.

## Converting a brand asset to a single-color mark

Most official SVGs are a filled body plus a knocked-out glyph in white — a
YouTube badge with a white play triangle, an Apple Music badge with a white
note. Setting both to `currentColor` gives a solid blob.

Merge them into one path with `fill-rule="evenodd"` instead: concatenate the
`d` strings and the inner shape becomes a hole. Two things to watch:

- A leading lowercase `m` is absolute in a standalone path but **relative**
  once that path follows another one. Convert it to `M`, and give the commands
  after it an explicit `l` — a bare `M` would turn following relative linetos
  absolute. Getting this wrong displaces the shape instead of erroring.
- Check the result by rendering it. A wrong `fill-rule` produces a valid file
  that draws the wrong picture.

## Missing

Amazon Music. Wordmarks for Apple Music, YouTube Music, Deezer. Generic
"Listen now" / "Out now" wordmarks.
