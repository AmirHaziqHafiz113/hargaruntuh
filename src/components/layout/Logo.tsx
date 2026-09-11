import Link from "next/link";

import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  /** Already-localized accessible label, e.g. dictionary.common.homeLinkLabel(siteConfig.name) — Logo itself stays locale-agnostic. */
  homeLabel: string;
  /**
   * "default" (unchanged) — used by the footer. "lg" — used only by
   * SiteHeader (task: "increase the visual size of the logo" in the
   * navbar specifically, without changing its footer rendering, which
   * nothing in that task touched). Scoped as a prop rather than changing
   * Logo's own base classes so the footer's sizing/layout stays exactly
   * as it was.
   */
  size?: "default" | "lg";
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
 * it's shown smaller on the narrowest phones and larger from `sm` up —
 * verified empirically not to reintroduce the 320px header overflow a
 * previous pass already fixed (see the report this shipped under). It
 * stays visible at every width rather than being hidden below some
 * breakpoint — an invisible logo would leave the header with no visible
 * home link at all on the narrowest phones, worse than a smaller one.
 *
 * `size="lg"` (SiteHeader only — the footer keeps `size="default"`, the
 * original sizing) — h-12 (48px) mobile, sm:h-14 (56px), lg:h-16 (64px),
 * paired with SiteHeader's own taller row (72px / 76px / 80px) so the logo
 * keeps >=8px of breathing room top and bottom at every step, never
 * touching the header's edges.
 *
 * Audited whether the ASSET itself (not CSS sizing) explains why the logo
 * still looked small: decoded public/brand/Logo Black bg.png's actual
 * alpha channel directly. Content (any pixel with alpha > 10) spans y=13
 * to y=715 of a 724px-tall canvas — the wordmark already fills ~97% of the
 * canvas HEIGHT (13px top / 8px bottom transparent margin only). Since
 * this component sizes the logo by height (`w-auto` derives width from
 * that), there is NO meaningful internal vertical padding suppressing the
 * rendered height — the glyph is essentially edge-to-edge already.
 * Horizontally there IS real transparent margin (content spans only ~64%
 * of the canvas WIDTH, x=387 to x=1784 of 2172px, roughly symmetric), but
 * that only affects the logo's rendered bounding-box WIDTH, not its
 * visible height — it does not make the mark look vertically small. So
 * the actual fix here is CSS sizing (this change), not asset re-export;
 * the horizontal-padding finding is reported separately per this task's
 * own instruction rather than used to justify further height increases.
 */
const SIZE_CLASSES: Record<NonNullable<LogoProps["size"]>, string> = {
  default: "h-7 sm:h-9",
  lg: "h-12 sm:h-14 lg:h-16",
};

export function Logo({ className, homeLabel, size = "default" }: LogoProps) {
  return (
    <Link href="/" aria-label={homeLabel} className={cn("inline-flex items-center", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local static brand asset, no remote-image pipeline needed */}
      <img
        src={LOGO_SRC}
        alt="Cheapskit"
        width={2172}
        height={724}
        className={cn(SIZE_CLASSES[size], "w-auto max-w-[45vw] object-contain sm:max-w-none")}
      />
    </Link>
  );
}
