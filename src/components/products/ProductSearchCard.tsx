import Link from "next/link";

import { Badge } from "@/components/ui/Badge";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { DealImage } from "@/components/ui/DealImage";
import { GenericCategoryIcon } from "@/components/ui/GenericCategoryIcon";
import { categories, isKnownCategorySlug } from "@/config/categories";
import type { Dictionary } from "@/i18n/get-dictionary";
import { formatPrice } from "@/lib/format";
import type { ProductSearchResultItem } from "@/lib/products/types";
import { cn } from "@/lib/utils";

interface ProductSearchCardProps {
  item: ProductSearchResultItem;
  className?: string;
  dictionary: Dictionary;
}

/**
 * A canonical PRODUCT result card — deliberately not DealCard, which is
 * shaped around one specific deal/listing (a "before" price, a single
 * marketplace badge). A search result is a product that may or may not have
 * an active deal right now, so this only ever claims a discount when
 * `item.activeDeal` is genuinely present.
 */
export function ProductSearchCard({ item, className, dictionary }: ProductSearchCardProps) {
  const category = isKnownCategorySlug(item.categorySlug)
    ? categories.find((candidate) => candidate.slug === item.categorySlug)
    : undefined;

  return (
    <Link
      href={`/products/${item.productSlug}`}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-md",
        className
      )}
    >
      <div
        className={cn(
          "relative flex aspect-square items-center justify-center",
          category?.tintClass ?? "bg-canvas text-ink-400"
        )}
      >
        {isKnownCategorySlug(item.categorySlug) ? (
          <CategoryIcon name={item.categorySlug} className="h-12 w-12" />
        ) : (
          <GenericCategoryIcon className="h-12 w-12" />
        )}

        {item.imageUrls.length > 0 ? (
          <div className="absolute inset-0">
            <DealImage
              srcs={item.imageUrls}
              alt={item.productName}
              className="h-full w-full object-cover"
            />
          </div>
        ) : null}

        {item.activeDeal ? (
          <span className="absolute top-2 left-2 rounded-md bg-brand-500 px-2 py-1 text-sm font-extrabold text-white tabular-nums">
            -{Math.round(item.activeDeal.discountPercent)}%
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        {item.categoryName ? (
          <span className="mb-1 text-xs font-medium text-ink-500">
            {item.categoryName}
          </span>
        ) : null}

        <h3 className="line-clamp-2 text-sm font-semibold text-ink-900">
          {item.productName}
        </h3>

        {item.brand ? (
          <p className="mt-1 truncate text-xs text-ink-500">{item.brand}</p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="text-xl font-extrabold tracking-tight text-ink-900 tabular-nums">
            {item.lowestActiveListingPrice !== null
              ? formatPrice(item.lowestActiveListingPrice)
              : "—"}
          </span>
        </div>

        {item.activeDeal ? (
          <p className="mt-1 text-xs font-semibold text-save-600">
            {dictionary.common.save} {formatPrice(item.activeDeal.savingsAmount)}
          </p>
        ) : null}

        <div className="mt-auto flex items-center gap-2 pt-3">
          {item.marketplaceCount > 1 ? (
            <Badge tone="neutral">{dictionary.common.marketplaceCount(item.marketplaceCount)}</Badge>
          ) : (
            <span className="text-xs text-ink-400">{dictionary.common.options(item.listingCount)}</span>
          )}
        </div>
      </div>
    </Link>
  );
}
