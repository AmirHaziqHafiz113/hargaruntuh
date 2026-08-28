# Cheapskit brand assets

`src/components/layout/Logo.tsx` renders the real logo from this folder —
it does not draw an approximate logo with CSS/inline SVG. Two files are
expected here and are not yet present:

- `cheapskit-mark-dark.svg` — compact icon/mark only (no wordmark), square-ish,
  used in the header below the `sm` breakpoint and always in the footer.
- `cheapskit-logo-dark.svg` — the full lockup (mark + "cheap**skit**.com"
  wordmark), used in the header at `sm` and wider.

Both should be:

- SVG (or PNG with a transparent background) sized for a dark navbar —
  transparent background, "cheap" in white/off-white, "skit" in Cheapskit
  orange (`#FF6700`), ".com" in a subdued light grey.
- Readable at a ~32px navbar height without distortion.

Until these files are added, the browser will show its native
missing-image indicator in the header/footer — that is expected, not a bug;
`Logo.tsx` intentionally does not fall back to a recreated logo.
