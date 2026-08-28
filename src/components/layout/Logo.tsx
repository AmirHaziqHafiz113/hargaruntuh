import Link from "next/link";

import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  /** Already-localized accessible label, e.g. dictionary.common.homeLinkLabel(siteConfig.name) — Logo itself stays locale-agnostic. */
  homeLabel: string;
}

/**
 * The exact filename supplied in public/brand/ — including its spaces,
 * left exactly as provided rather than renamed. URL-encoded here since a
 * literal space in a JSX `src` string is not a valid URL.
 */
const LOGO_SRC = "/brand/Logo%20Black%20bg.png";

/**
 * The real Cheapskit logo asset (public/brand/Logo Black bg.png) — never a
 * CSS/inline-SVG recreation. This is the dark-navbar variant (white
 * "cheap", orange "skit.com"). Its background is a real transparent alpha
 * channel, not a solid fill — verified by decoding the PNG's pixel data
 * (~78% fully transparent, ~22% semi-transparent edge anti-aliasing, <1%
 * opaque), not by eyeballing how one particular viewer renders it. Its
 * sibling file, "Logo white bg.png", is the light-background variant and is
 * intentionally NOT used here — the entire public site now runs the dark
 * theme (see globals.css's `[data-theme="dark"]` scope), and every render
 * of Logo is on a dark surface (header, footer) that the transparency lets
 * show through around the mark.
 *
 * A plain `<img>`, not `next/image` — consistent with this project's
 * existing convention for locally-hosted images with no optimization
 * pipeline (see DealImage.tsx's own doc), and it sidesteps `next/image`'s
 * opt-in requirement for serving PNGs/SVGs unmodified.
 *
 * One asset, used identically in the header and the footer — sized purely
 * with CSS (`w-auto` + explicit heights + `object-contain`), never
 * stretched, never cropped. The source lockup is wide (2172x724, ~3:1), so
 * it's shown smaller on the narrowest phones (`h-7`) and at full size from
 * `sm` up (`h-9`) — verified empirically not to reintroduce the 320px
 * header overflow a previous pass already fixed (see the report this
 * shipped under). It stays visible at every width rather than being hidden
 * below some breakpoint — an invisible logo would leave the header with no
 * visible home link at all on the narrowest phones, worse than a smaller one.
 */
export function Logo({ className, homeLabel }: LogoProps) {
  return (
    <Link href="/" aria-label={homeLabel} className={cn("inline-flex items-center", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local static brand asset, no remote-image pipeline needed */}
      <img
        src={LOGO_SRC}
        alt="Cheapskit"
        width={2172}
        height={724}
        className="h-7 w-auto max-w-[45vw] object-contain sm:h-9 sm:max-w-none"
      />
    </Link>
  );
}
