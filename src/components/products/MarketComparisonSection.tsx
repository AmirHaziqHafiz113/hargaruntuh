import type { ReactNode } from "react";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import type { Dictionary } from "@/i18n/get-dictionary";
import type { Locale } from "@/i18n/config";
import { formatDateTime, formatPrice, formatShortDate } from "@/lib/format";
import type { PublicMarketBenchmark, PublicProductListing } from "@/lib/products/types";

interface MarketComparisonSectionProps {
  listing: PublicProductListing;
  dictionary: Dictionary;
  locale: Locale;
}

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

interface StatGroupProps {
  heading: string;
  children: ReactNode;
}

/** One labelled sub-group of Stats — task: "Separate: Shopee current price / Shopee seller-original price / Typical Malaysia retail / Lowest verified retail" is enforced structurally, not just by distinct labels. */
function StatGroup({ heading, children }: StatGroupProps) {
  return (
    <div>
      <p className="text-[11px] font-semibold tracking-wide text-ink-400 uppercase">{heading}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">{children}</dl>
    </div>
  );
}

const CONFIDENCE_TONE: Record<string, BadgeTone> = {
  HIGH: "save",
  MEDIUM: "warn",
  LOW: "neutral",
};

function confidenceLabel(confidence: string, d: Dictionary["productDetail"]): string {
  if (confidence === "HIGH") return d.marketComparisonConfidenceHigh;
  if (confidence === "MEDIUM") return d.marketComparisonConfidenceMedium;
  if (confidence === "LOW") return d.marketComparisonConfidenceLow;

  // Defensive fallback only — parseMarketBenchmark (public-product.ts) never
  // lets an unrecognized confidence value reach here in practice (any
  // benchmark with genuine evidence always classifies as HIGH/MEDIUM/LOW —
  // see src/shopee/market/benchmark.ts's own classifyConfidence), but the
  // raw stored string is still shown rather than silently hidden if it ever
  // does.
  return confidence;
}

/**
 * "Malaysia Price Comparison" — renders ONLY when this listing's active
 * deal carries stored `marketBenchmark` evidence (see parseMarketBenchmark,
 * src/lib/products/public-product.ts). Every figure here is either taken
 * directly from that already-stored evidence or derived from it via the
 * SAME canonical arithmetic src/shopee/market/comparison.ts already uses —
 * nothing here re-queries Tavily, DeepSeek, or any live retail source.
 *
 * Deliberately generic: this renders for ANY listing whose active deal has
 * this evidence, not a Shopee-specific component — it just happens that
 * only Shopee-manual deals populate it today (task: "must be generic").
 *
 * The four prices are kept STRUCTURALLY separate, not merely distinctly
 * labelled — Shopee's own current/seller-original prices sit in one
 * sub-group, the independently-sourced Malaysia retail figures (typical/
 * lowest/official RRP) in another. `listing.originalPrice` (Shopee's own
 * seller-listed "Original Price") is never merged into `medianRetailPrice`
 * (the independently-sourced Malaysia retail median) — the two are always
 * rendered as separate Stats, in separate groups.
 */
export function MarketComparisonSection({ listing, dictionary, locale }: MarketComparisonSectionProps) {
  const benchmark: PublicMarketBenchmark | null = listing.activeDeal?.marketBenchmark ?? null;

  if (!benchmark) {
    return null;
  }

  const d = dictionary.productDetail;
  const cheaperElsewhere = benchmark.lowestRetailPrice !== null && benchmark.lowestRetailPrice < listing.currentPrice;

  return (
    <div className="mt-8 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-ink-900">{d.marketComparisonHeading}</h2>
        <Badge tone={CONFIDENCE_TONE[benchmark.confidence] ?? "neutral"}>
          {d.marketComparisonConfidenceLabel} {confidenceLabel(benchmark.confidence, d)}
        </Badge>
      </div>
      <p className="mt-1 text-xs text-ink-500">{d.marketComparisonSubheading}</p>

      {/* Task: "If lowest verified retailer < Shopee: flag 'Cheaper elsewhere'" — a real, verified-lower price, never Shopee's own claimed discount. */}
      {cheaperElsewhere ? (
        <p className="mt-3 rounded-lg bg-warn-50 p-3 text-sm font-semibold text-warn-700">
          {d.marketComparisonCheaperElsewhere} — {d.marketComparisonCheaperElsewhereDetail(formatPrice(benchmark.lowestRetailPrice as number))}
        </p>
      ) : null}

      <div className="mt-4 space-y-4">
        <StatGroup heading={d.marketComparisonOnShopeeGroup}>
          <Stat label={d.marketComparisonShopeePrice} value={formatPrice(listing.currentPrice)} />

          {/* Shopee's OWN seller-claimed figure — kept in the Shopee group, never merged with the independently-sourced retail group below. */}
          {listing.originalPrice !== null ? (
            <Stat label={d.marketComparisonSellerOriginalPrice} value={formatPrice(listing.originalPrice)} />
          ) : null}
        </StatGroup>

        {benchmark.medianRetailPrice !== null || benchmark.lowestRetailPrice !== null || benchmark.officialRrp !== null ? (
          <StatGroup heading={d.marketComparisonRetailGroup}>
            {benchmark.medianRetailPrice !== null ? (
              <Stat label={d.marketComparisonTypicalRetail} value={formatPrice(benchmark.medianRetailPrice)} />
            ) : null}

            {benchmark.lowestRetailPrice !== null ? (
              <Stat label={d.marketComparisonLowestRetail} value={formatPrice(benchmark.lowestRetailPrice)} />
            ) : null}

            {/* Never fabricated — shown only when the stored evidence genuinely found an official RRP. */}
            {benchmark.officialRrp !== null ? (
              <Stat label={d.marketComparisonOfficialRrp} value={formatPrice(benchmark.officialRrp)} />
            ) : null}
          </StatGroup>
        ) : null}
      </div>

      {benchmark.realSavings !== null && benchmark.realDiscountPercent !== null ? (
        <div className="mt-4 rounded-lg bg-save-50 p-3 text-sm">
          <p className="font-semibold text-save-700">
            {d.marketComparisonRealSavings} {formatPrice(benchmark.realSavings)} ({benchmark.realDiscountPercent.toFixed(0)}%{" "}
            {d.marketComparisonOffTypicalRetail})
          </p>
          {/*
            Task: "Do not calculate 'You save' against a stale comparison" —
            the savings claim above always carries its own freshness
            context, never presented as if it were permanently current.
            `marketVerifiedAt` is the ONLY timestamp used here — NEVER
            `deals.last_evaluated_at` (a cheap Shopee price recheck can
            touch that while skipping the market benchmark entirely, which
            would falsely claim a fresher comparison than actually exists).
            When no reliable market-verification date exists at all (a
            legacy deal with neither the explicit marker nor any observation
            timestamp), a truthful non-dated note is shown instead — never a
            fabricated date.
          */}
          <p className="mt-1 text-xs text-save-700/70">
            {listing.activeDeal?.marketVerifiedAt
              ? d.marketComparisonVerifiedAsOf(formatDateTime(listing.activeDeal.marketVerifiedAt, locale))
              : d.marketComparisonBasedOnStoredObservations}
          </p>
        </div>
      ) : null}

      {benchmark.observations.length > 0 ? (
        <div className="mt-5 overflow-x-auto">
          <p className="mb-2 text-xs font-semibold text-ink-500">{d.marketComparisonSourcesHeading}</p>
          <table className="w-full min-w-[480px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-500">
                <th scope="col" className="py-2 pr-4 font-medium">{d.marketComparisonSourceMerchant}</th>
                <th scope="col" className="py-2 pr-4 font-medium">{d.marketComparisonSourcePrice}</th>
                <th scope="col" className="py-2 pr-4 font-medium">{d.marketComparisonSourceObserved}</th>
                <th scope="col" className="py-2 pr-4 font-medium" />
              </tr>
            </thead>
            <tbody>
              {benchmark.observations.map((observation, index) => (
                <tr key={`${observation.url}-${index}`} className="border-b border-line/60 text-xs">
                  <td className="py-2 pr-4 text-ink-900">{observation.merchantName}</td>
                  <td className="py-2 pr-4 tabular-nums text-ink-700">{formatPrice(observation.price)}</td>
                  <td className="py-2 pr-4 text-ink-500">
                    {observation.observedAt ? formatShortDate(observation.observedAt, locale) : "—"}
                  </td>
                  <td className="py-2 pr-4">
                    {/* The exact stored source URL, unmodified — nofollow/noopener/noreferrer, same posture as every other outbound link on this page. */}
                    <a
                      href={observation.url}
                      target="_blank"
                      rel="nofollow noopener noreferrer"
                      className="font-semibold text-brand-600 hover:text-brand-700"
                    >
                      {d.marketComparisonViewSource}
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
