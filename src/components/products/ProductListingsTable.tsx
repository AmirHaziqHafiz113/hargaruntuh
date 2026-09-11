import { Badge } from "@/components/ui/Badge";
import { buttonClasses } from "@/components/ui/Button";
import type { Dictionary } from "@/i18n/get-dictionary";
import { buildGoHref, type GoHrefAttribution } from "@/lib/go/build-go-href";
import { formatPrice } from "@/lib/format";
import { formatVariantLabel } from "@/lib/products/labels";
import type { PublicProductListing } from "@/lib/products/types";
import { cn } from "@/lib/utils";

interface ProductListingsTableProps {
  listings: PublicProductListing[];
  dictionary: Dictionary;
  /** Forwarded from the page's own incoming `src`/`campaign` query params (task section 5) — lets a manually shared social campaign link still result in an attributed /go click, with no platform API integration needed. Omitted entirely on a normal, non-campaign visit. */
  attribution?: GoHrefAttribution;
}

/** currentPrice ASC, `listingId` ascending as a deterministic tiebreaker — never marketplace identity. Exported for direct unit coverage (production-safety hardening pass, task section 3). */
export function sortByPrice(listings: PublicProductListing[]): PublicProductListing[] {
  return [...listings].sort((a, b) => {
    const priceDiff = a.currentPrice - b.currentPrice;

    return priceDiff !== 0 ? priceDiff : a.listingId.localeCompare(b.listingId);
  });
}

/**
 * All known active listings for this canonical product, cheapest first.
 * Canonical matching across marketplaces is not implemented yet, so this is
 * frequently just one row — that is a normal, expected state, not an error.
 */
export function ProductListingsTable({ listings, dictionary, attribution }: ProductListingsTableProps) {
  const sorted = sortByPrice(listings);

  return (
    <ul className="divide-y divide-line rounded-xl border border-line bg-surface">
      {sorted.map((listing, index) => {
        const variantLabel = formatVariantLabel(listing.externalVariantId);
        const isCheapest = index === 0 && sorted.length > 1;

        return (
          <li
            key={listing.listingId}
            className={cn("flex flex-wrap items-center justify-between gap-3 p-4", isCheapest && "bg-save-50/40")}
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-ink-900">
                  {listing.marketplaceName}
                </span>
                {variantLabel ? (
                  <span className="text-xs text-ink-500">{variantLabel}</span>
                ) : null}
                {isCheapest ? <Badge tone="save">{dictionary.productDetail.cheapestBadge}</Badge> : null}
              </div>

              {listing.merchantName ? (
                <p className="mt-0.5 truncate text-xs text-ink-500">
                  {listing.merchantName}
                </p>
              ) : null}

              <p className="mt-1 text-xs text-ink-400">
                {listing.rating !== null ? (
                  <span className="tabular-nums">
                    ★ {listing.rating.toFixed(1)}
                    {listing.reviewCount !== null
                      ? ` (${listing.reviewCount})`
                      : ""}
                  </span>
                ) : null}
                {listing.rating !== null && listing.stockStatus ? " · " : ""}
                {listing.stockStatus ?? ""}
              </p>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-lg font-bold text-ink-900 tabular-nums">
                {formatPrice(listing.currentPrice)}
              </span>

              {/* Goes through the server-side redirect (src/app/go/[listingId]/route.ts), not straight to a marketplace URL — that route records the click and resolves the current destination itself. */}
              <a
                href={buildGoHref(listing.listingId, "product-page", attribution)}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className={buttonClasses(isCheapest ? "primary" : "secondary", "sm")}
              >
                {dictionary.productDetail.viewCta}
              </a>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
