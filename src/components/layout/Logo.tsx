import Link from "next/link";

import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  /** Already-localized accessible label, e.g. dictionary.common.homeLinkLabel(siteConfig.name) — Logo itself stays locale-agnostic. */
  homeLabel: string;
  /** Renders only the compact mark, never the responsive full-wordmark swap below — used where space is always tight (the footer). */
  compact?: boolean;
}

const MARK_SRC = "/brand/cheapskit-mark-dark.svg";
const WORDMARK_SRC = "/brand/cheapskit-logo-dark.svg";

/**
 * Renders the real Cheapskit brand asset(s) from public/brand/ — this
 * component deliberately does NOT draw an approximate logo out of inline
 * SVG or styled text. See public/brand/README.md for exactly which two
 * files are expected there (neither exists in the repo yet); until they're
 * added, the browser shows its native missing-image indicator plus the
 * `alt` text below in their place — an honest "needs a real asset" signal,
 * not a fallback worth hiding.
 *
 * A plain `<img>`, not `next/image`: matches this project's existing
 * convention (see DealImage.tsx's own doc) of not starting an image
 * pipeline for assets that don't need one, and avoids Next's `next/image`
 * SVG-optimization opt-in entirely, since the final asset's format isn't
 * settled yet.
 *
 * Non-`compact` (the header's default) shows the compact mark below the
 * `sm` breakpoint and the full wordmark at `sm` and above — the same
 * boundary already verified collision-free at 320–375px for the rest of
 * the header. `compact` forces the mark only, for a context that is always
 * narrow (the footer).
 */
export function Logo({ className, homeLabel, compact = false }: LogoProps) {
  return (
    <Link href="/" aria-label={homeLabel} className={cn("inline-flex items-center", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- local static brand asset, no remote-image pipeline needed */}
      <img
        src={MARK_SRC}
        alt="Cheapskit"
        width={32}
        height={32}
        className={cn("h-8 w-8 object-contain", !compact && "sm:hidden")}
      />
      {compact ? null : (
        // eslint-disable-next-line @next/next/no-img-element -- local static brand asset, no remote-image pipeline needed
        <img
          src={WORDMARK_SRC}
          alt="Cheapskit"
          width={140}
          height={32}
          className="hidden h-8 w-auto max-w-40 object-contain sm:block"
        />
      )}
    </Link>
  );
}
