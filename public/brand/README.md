# Cheapskit brand assets

`src/components/layout/Logo.tsx` renders the real logo from this folder —
it does not draw an approximate logo with CSS/inline SVG.

- `Logo Black bg.png` — the asset actually used on the public site (header
  and footer). White "cheap", orange "skit.com", solid black background —
  the dark-navbar variant, matching the site's dark theme.
- `Logo white bg.png` — the light-background sibling. Not currently used
  anywhere (the public site is dark-themed end to end); kept here in case a
  future light surface needs it.

Both are 2172×724 PNGs. `Logo.tsx` sizes the image with CSS
(`h-7`/`sm:h-9` + `w-auto` + `object-contain`) rather than serving a
separate compact asset — there is no icon-only crop in this repo.
