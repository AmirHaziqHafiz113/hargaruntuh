import { Badge } from "@/components/ui/Badge";
import { formatPrice } from "@/lib/format";
import type { PriceIntelligenceLabel } from "@/lib/products/labels";
import type { PublicProductListing } from "@/lib/products/types";
import type { PriceAnalytics } from "@/pricing/types";

interface ProductPricePanelProps {
  listing: PublicProductListing;
  analytics: PriceAnalytics;
  priceLabel: PriceIntelligenceLabel;
}

const badgeToneClass: Record<PriceIntelligenceLabel["tone"], "save" | "neutral"> = {
  "new-low": "save",
  "returning-low": "save",
  "above-low": "neutral",
};

interface StatProps {
  label: string;
  value: string;
}

function Stat({ label, value }: StatProps) {
  return (
    <div>
      <p className="text-xs text-ink-500">{label}</p>
      <p className="font-semibold text-ink-900 tabular-nums">{value}</p>
    </div>
  );
}

/**
 * Current price + active-deal figures (when there is one) + price-history
 * intelligence. Every number here comes straight from either the deal engine
 * (`activeDeal`) or `calculatePriceAnalytics` (`analytics`) — nothing is
 * recalculated in this component.
 */
export function ProductPricePanel({
  listing,
  analytics,
  priceLabel,
}: ProductPricePanelProps) {
  const { activeDeal } = listing;

  return (
    <div className="rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-3xl font-extrabold tracking-tight text-ink-900 tabular-nums">
          {formatPrice(listing.currentPrice)}
        </span>

        {activeDeal ? (
          <span className="rounded-md bg-brand-500 px-2 py-1 text-sm font-extrabold text-white tabular-nums">
            -{activeDeal.discountPercent.toFixed(2)}%
          </span>
        ) : null}
      </div>

      {activeDeal ? (
        <div className="mt-2 space-y-1 text-sm">
          <p className="text-ink-500">
            Sebelum ini{" "}
            <span className="line-through">{formatPrice(activeDeal.referencePrice)}</span>
          </p>
          <p className="font-semibold text-save-600">
            Jimat {formatPrice(activeDeal.savingsAmount)}
          </p>
          <p className="text-ink-500 tabular-nums">
            Deal Score: {activeDeal.score.toFixed(2)}
          </p>
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone={badgeToneClass[priceLabel.tone]}>{priceLabel.text}</Badge>

        {priceLabel.tone === "above-low" ? (
          <span className="text-sm text-ink-500">
            Harga terendah direkodkan: {formatPrice(analytics.allTimeLow)}
          </span>
        ) : null}
      </div>

      {priceLabel.tone === "above-low" && analytics.hasPreviouslyReachedCurrentPrice ? (
        <p className="mt-1 text-xs text-ink-400">
          Harga ini pernah direkodkan sebelum ini.
        </p>
      ) : null}

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 sm:grid-cols-3">
        <Stat
          label="Harga Sebelum Ini"
          value={
            analytics.previousPrice === null
              ? "—"
              : formatPrice(analytics.previousPrice)
          }
        />
        <Stat label="Harga Terendah" value={formatPrice(analytics.allTimeLow)} />
        <Stat label="Harga Tertinggi" value={formatPrice(analytics.allTimeHigh)} />
        <Stat
          label="Harga Pertama Direkodkan"
          value={formatPrice(analytics.firstRecordedPrice)}
        />
        <Stat label="Bilangan Perubahan Harga" value={String(analytics.priceChanges)} />
        <Stat
          label="Pernah Capai Harga Ini"
          value={analytics.hasPreviouslyReachedCurrentPrice ? "Ya" : "Tidak"}
        />
      </dl>
    </div>
  );
}
