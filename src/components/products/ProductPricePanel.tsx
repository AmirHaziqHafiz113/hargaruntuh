import { Badge } from "@/components/ui/Badge";
import type { Dictionary } from "@/i18n/get-dictionary";
import { formatPrice } from "@/lib/format";
import type { PriceIntelligenceLabel } from "@/lib/products/labels";
import type { PublicProductListing } from "@/lib/products/types";
import type { PriceAnalytics } from "@/pricing/types";

interface ProductPricePanelProps {
  listing: PublicProductListing;
  analytics: PriceAnalytics;
  priceLabel: PriceIntelligenceLabel;
  dictionary: Dictionary;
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
  dictionary,
}: ProductPricePanelProps) {
  const { activeDeal } = listing;
  const d = dictionary.productDetail;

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
          {/*
            Never label a Malaysia-retail-median-derived referencePrice as
            "before this price" — that phrasing claims price HISTORY for
            this exact Shopee listing, which a cross-retailer market median
            is not. When the evidence IS the market median, the properly-
            labelled figure (with retailer sources and freshness) lives in
            MarketComparisonSection below — shown once, correctly
            attributed, never duplicated here under the wrong label.
          */}
          {activeDeal.marketEvidenceType !== "MALAYSIA_RETAIL_BENCHMARK" ? (
            <>
              <p className="text-ink-500">
                {d.beforeThisPrice}{" "}
                <span className="line-through">{formatPrice(activeDeal.referencePrice)}</span>
              </p>
              <p className="font-semibold text-save-600">
                {d.savedAmount} {formatPrice(activeDeal.savingsAmount)}
              </p>
            </>
          ) : null}
          <p className="text-ink-500 tabular-nums">
            {d.dealScoreLabel} {activeDeal.score.toFixed(2)}
          </p>
        </div>
      ) : (
        // Expired/no-current-deal handling (SEO/organic-discovery readiness
        // task, section 8): the listing itself is still active (a real
        // seller, a real current price — see the CTA/price above), just
        // without a currently qualifying deal. Explicit, never silent, and
        // never implies the price shown carries a discount it doesn't.
        <p className="mt-2 text-sm text-ink-500">{d.noActiveDealNotice}</p>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone={badgeToneClass[priceLabel.tone]}>{priceLabel.text}</Badge>

        {priceLabel.tone === "above-low" ? (
          <span className="text-sm text-ink-500">
            {d.lowestRecordedPrice} {formatPrice(analytics.allTimeLow)}
          </span>
        ) : null}
      </div>

      {priceLabel.tone === "above-low" && analytics.hasPreviouslyReachedCurrentPrice ? (
        <p className="mt-1 text-xs text-ink-400">{d.priceRecordedBeforeNote}</p>
      ) : null}

      <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-4 sm:grid-cols-3">
        <Stat
          label={d.statPreviousPrice}
          value={analytics.previousPrice === null ? "—" : formatPrice(analytics.previousPrice)}
        />
        <Stat label={d.statLowestPrice} value={formatPrice(analytics.allTimeLow)} />
        <Stat label={d.statHighestPrice} value={formatPrice(analytics.allTimeHigh)} />
        <Stat label={d.statFirstRecordedPrice} value={formatPrice(analytics.firstRecordedPrice)} />
        <Stat label={d.statPriceChangeCount} value={String(analytics.priceChanges)} />
        <Stat
          label={d.statReachedThisPriceBefore}
          value={analytics.hasPreviouslyReachedCurrentPrice ? dictionary.common.yes : dictionary.common.no}
        />
      </dl>
    </div>
  );
}
