import Link from "next/link";

import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  /** Renders light-on-dark, for use in the footer. */
  inverted?: boolean;
  /** Already-localized accessible label, e.g. dictionary.common.homeLinkLabel(siteConfig.name) — Logo itself stays locale-agnostic. */
  homeLabel: string;
}

export function Logo({ className, inverted = false, homeLabel }: LogoProps) {
  return (
    <Link
      href="/"
      className={cn("inline-flex items-center gap-2", className)}
      aria-label={homeLabel}
    >
      <svg
        viewBox="0 0 32 32"
        className="h-8 w-8 shrink-0"
        aria-hidden="true"
        focusable="false"
      >
        <rect width="32" height="32" rx="8" className="fill-brand-500" />
        <path
          d="M16 7v12m0 0 5-5m-5 5-5-5"
          fill="none"
          stroke="currentColor"
          className="text-white"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M9.5 24.5h13"
          fill="none"
          stroke="currentColor"
          className="text-white"
          strokeWidth={2.6}
          strokeLinecap="round"
        />
      </svg>
      <span
        className={cn(
          "text-lg font-extrabold tracking-tight",
          inverted ? "text-white" : "text-ink-900",
        )}
      >
        Cheap<span className="text-brand-500">skit</span>
      </span>
    </Link>
  );
}
