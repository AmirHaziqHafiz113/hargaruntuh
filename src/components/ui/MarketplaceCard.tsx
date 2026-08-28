import Link from "next/link";

import type { MarketplaceInfo } from "@/types";

interface MarketplaceCardProps {
  marketplace: MarketplaceInfo;
  href: string;
}

/**
 * A plain colored label tile, deliberately NOT a marketplace logo/brand
 * mark — Cheapskit has no licensed marketplace artwork, and using one would
 * risk implying an official partnership/endorsement that doesn't exist (see
 * the task's own "do not imply official marketplace endorsement"
 * requirement). `marketplace.label` is a proper noun (Shopee, Lazada, ...),
 * so it is never run through the locale dictionary — same convention
 * already used for marketplace badges elsewhere (DealCard, filter forms).
 */
export function MarketplaceCard({ marketplace, href }: MarketplaceCardProps) {
  return (
    <Link
      href={href}
      className="flex w-full items-center justify-center rounded-xl border border-line bg-surface p-5 text-center transition-colors hover:border-brand-300 hover:bg-brand-50/60"
    >
      <span className={`inline-flex items-center rounded-lg px-3 py-1.5 text-base font-bold ring-1 ring-inset ${marketplace.badgeClass}`}>
        {marketplace.label}
      </span>
    </Link>
  );
}
