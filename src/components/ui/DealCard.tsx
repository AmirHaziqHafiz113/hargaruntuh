import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { DealImage } from "@/components/ui/DealImage";
import { GenericCategoryIcon } from "@/components/ui/GenericCategoryIcon";
import { categories, isKnownCategorySlug } from "@/config/categories";
import { marketplaces } from "@/config/marketplaces";
import type { Locale } from "@/i18n/config";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { HomepageDeal } from "@/lib/deals/types";
import { formatPrice, formatTimeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Marketplace } from "@/types";

function isKnownMarketplaceSlug(slug: string): slug is Marketplace {
  return slug in marketplaces;
}

interface DealCardProps {
  deal: HomepageDeal;
  /** Larger layout used by the highlighted price-drop row. */
  featured?: boolean;
  className?: string;
  dictionary: Dictionary;
  /** Visitor's current locale, for a correctly-localized relative timestamp — see formatTimeAgo (src/lib/format.ts). */
  locale: Locale;
}

export function DealCard({ deal, featured = false, className, dictionary, locale }: DealCardProps) {
  const discount = Math.round(deal.discountPercent);
  const hasSavings = deal.referencePrice > deal.currentPrice;

  const category = isKnownCategorySlug(deal.categorySlug)
    ? categories.find((item) => item.slug === deal.categorySlug)
    : undefined;

  const marketplaceBadgeClass = isKnownMarketplaceSlug(deal.marketplaceSlug)
    ? marketplaces[deal.marketplaceSlug].badgeClass
    : "bg-canvas text-ink-700 ring-line";

  const cardClassName = cn(
    "group relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-md",
    className,
  );

  const cardContent = (
    <>
      <div
        className={cn(
          "relative flex items-center justify-center",
          featured ? "aspect-16/10" : "aspect-square",
          category?.tintClass ?? "bg-canvas text-ink-400",
        )}
      >
        {isKnownCategorySlug(deal.categorySlug) ? (
          <CategoryIcon
            name={deal.categorySlug}
            className={featured ? "h-16 w-16" : "h-12 w-12"}
          />
        ) : (
          <GenericCategoryIcon
            className={featured ? "h-16 w-16" : "h-12 w-12"}
          />
        )}

        {deal.imageUrls.length > 0 ? (
          <div className="absolute inset-0">
            <DealImage
              srcs={deal.imageUrls}
              alt={deal.title}
              className="h-full w-full object-cover"
            />
          </div>
        ) : null}

        {discount > 0 ? (
          <span className="absolute top-2 left-2 rounded-md bg-brand-500 px-2 py-1 text-sm font-extrabold text-white tabular-nums">
            -{discount}%
          </span>
        ) : null}

        {deal.isFeatured ? (
          <Badge tone="brand" className="absolute top-2 right-2 bg-surface/95">
            {dictionary.home.featuredBadge}
          </Badge>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="mb-2 flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
              marketplaceBadgeClass,
            )}
          >
            {deal.marketplaceName}
          </span>
        </div>

        <h3
          className={cn(
            "line-clamp-2 font-semibold text-ink-900",
            featured ? "text-base sm:text-lg" : "text-sm",
          )}
        >
          {deal.title}
        </h3>

        {deal.merchantName ? (
          <p className="mt-1 truncate text-xs text-ink-500">{deal.merchantName}</p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span
            className={cn(
              "font-extrabold tracking-tight text-ink-900 tabular-nums",
              featured ? "text-2xl sm:text-3xl" : "text-xl",
            )}
          >
            {formatPrice(deal.currentPrice)}
          </span>
          {hasSavings ? (
            <span className="text-sm text-ink-400 line-through tabular-nums">
              {formatPrice(deal.referencePrice)}
            </span>
          ) : null}
        </div>

        {hasSavings ? (
          <p className="mt-1 text-xs font-semibold text-save-600 tabular-nums">
            ↓ {formatPrice(deal.savingsAmount)}
            {discount > 0 ? ` (${discount}%)` : ""}
          </p>
        ) : null}

        <p className="mt-auto pt-3 text-xs text-ink-400">
          <time dateTime={deal.detectedAt}>{formatTimeAgo(deal.detectedAt, locale)}</time>
        </p>
      </div>
    </>
  );

  // The whole card is one link to the product's permanent page — there is
  // nothing else on it worth a separate, competing click target. Falls back
  // to a plain, unlinked card on the rare row still missing a slug (pre-
  // migration data) rather than linking to a broken /products/undefined.
  if (!deal.productSlug) {
    return <article className={cardClassName}>{cardContent}</article>;
  }

  return (
    <Link href={`/products/${deal.productSlug}`} className={cardClassName}>
      {cardContent}
    </Link>
  );
}
