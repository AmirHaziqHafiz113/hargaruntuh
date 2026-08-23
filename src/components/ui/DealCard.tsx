import { Badge } from "@/components/ui/Badge";
import { CategoryIcon } from "@/components/ui/CategoryIcon";
import { categories } from "@/config/categories";
import { marketplaces } from "@/config/marketplaces";
import {
  calculateDiscount,
  formatPrice,
  formatSavings,
  formatTimeAgo,
} from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Deal, DealStatus } from "@/types";

const statusLabels: Record<DealStatus, string> = {
  active: "Deal aktif",
  "expiring-soon": "Akan tamat",
  "sold-out": "Habis stok",
  expired: "Tamat tempoh",
};

interface DealCardProps {
  deal: Deal;
  /** Larger layout used by the highlighted price-drop row. */
  featured?: boolean;
  className?: string;
}

export function DealCard({ deal, featured = false, className }: DealCardProps) {
  const discount = calculateDiscount(deal.originalPrice, deal.currentPrice);
  const marketplace = marketplaces[deal.marketplace];
  const category = categories.find((item) => item.slug === deal.category);
  const isInactive = deal.status === "sold-out" || deal.status === "expired";

  return (
    <article
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition-shadow hover:shadow-md focus-within:shadow-md",
        isInactive && "opacity-75",
        className,
      )}
    >
      <div
        className={cn(
          "relative flex items-center justify-center",
          featured ? "aspect-16/10" : "aspect-square",
          category?.tintClass ?? "bg-canvas text-ink-400",
        )}
      >
        {/* Placeholder artwork. Real product images arrive with the data pipeline. */}
        <CategoryIcon
          name={deal.category}
          className={featured ? "h-16 w-16" : "h-12 w-12"}
        />

        {discount > 0 ? (
          <span className="absolute top-2 left-2 rounded-md bg-brand-500 px-2 py-1 text-sm font-extrabold text-white tabular-nums">
            -{discount}%
          </span>
        ) : null}

        {deal.status !== "active" ? (
          <Badge
            tone={deal.status === "expiring-soon" ? "warn" : "neutral"}
            className="absolute top-2 right-2 bg-surface/95"
          >
            {statusLabels[deal.status]}
          </Badge>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-3.5">
        <div className="mb-2 flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset",
              marketplace.badgeClass,
            )}
          >
            {marketplace.label}
          </span>
          {deal.verified ? (
            <span className="text-xs font-semibold text-save-600">
              ✓ Disahkan
            </span>
          ) : null}
        </div>

        <h3
          className={cn(
            "font-semibold text-ink-900",
            featured ? "text-base sm:text-lg" : "text-sm",
          )}
        >
          <a
            href={deal.url}
            rel="nofollow sponsored noopener"
            className="line-clamp-2 after:absolute after:inset-0 hover:text-brand-600"
          >
            {deal.title}
          </a>
        </h3>

        <p className="mt-1 truncate text-xs text-ink-500">{deal.merchant}</p>

        <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span
            className={cn(
              "font-extrabold tracking-tight text-ink-900 tabular-nums",
              featured ? "text-2xl sm:text-3xl" : "text-xl",
            )}
          >
            {formatPrice(deal.currentPrice)}
          </span>
          {discount > 0 ? (
            <span className="text-sm text-ink-400 line-through tabular-nums">
              {formatPrice(deal.originalPrice)}
            </span>
          ) : null}
        </div>

        {discount > 0 ? (
          <p className="mt-1 text-xs font-semibold text-save-600">
            Jimat {formatSavings(deal.originalPrice, deal.currentPrice)}
          </p>
        ) : null}

        <p className="mt-auto pt-3 text-xs text-ink-400">
          <time dateTime={deal.postedAt}>{formatTimeAgo(deal.postedAt)}</time>
        </p>
      </div>
    </article>
  );
}
