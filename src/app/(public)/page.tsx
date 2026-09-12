import type { Metadata } from "next";

import { CategoriesSection } from "@/components/home/CategoriesSection";
import { HeroSection } from "@/components/home/HeroSection";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { LatestDealsSection } from "@/components/home/LatestDealsSection";
import { MarketplacesSection } from "@/components/home/MarketplacesSection";
import { PriceDropsSection } from "@/components/home/PriceDropsSection";
import { TrendingDealsSection } from "@/components/home/TrendingDealsSection";
import { siteConfig } from "@/config/site";
import { getDictionary } from "@/i18n/get-dictionary";
import {
  getActiveDealCountsByCategory,
  getBiggestPriceDrops,
  getLatestDeals,
  getTrendingDeals,
} from "@/lib/deals/public-deals";
import type { CategoryDealCounts, PublicDealsResult } from "@/lib/deals/types";
import { withPublicPerfLog } from "@/lib/perf/public-perf-log";
import { buildOpenGraph, buildTwitter, canonicalAlternates } from "@/lib/seo/metadata";

const HOME_TITLE = `${siteConfig.name} — ${siteConfig.tagline}`;

export const metadata: Metadata = {
  alternates: canonicalAlternates("/"),
  openGraph: buildOpenGraph({ title: HOME_TITLE, description: siteConfig.description, path: "/" }),
  twitter: buildTwitter({ title: HOME_TITLE, description: siteConfig.description }),
};

/**
 * Deals change continuously (ingestion + re-evaluation), so this page must
 * not freeze at build time. Revalidated on a simple timer rather than fully
 * dynamic — an appropriate, low-complexity MVP middle ground for
 * database-backed content that doesn't need per-request freshness.
 *
 * NOTE: getDictionary() (via getLocaleContext()) reads headers()/cookies(),
 * which opts this page into per-request DYNAMIC rendering regardless of
 * this `revalidate` export — an unavoidable, correct consequence of
 * geo/cookie-based localization. See the task report for detail.
 */
export const revalidate = 60;

const FALLBACK_RESULT: PublicDealsResult = { status: "error" };
const FALLBACK_CATEGORY_COUNTS: CategoryDealCounts = {};

export default async function HomePage() {
  const { dictionary, locale } = await getDictionary();

  // Fetched together, once, at the page level — rather than inside each
  // section — so all four queries run concurrently instead of one waterfall
  // per section.
  let trending: PublicDealsResult;
  let priceDrops: PublicDealsResult;
  let latest: PublicDealsResult;
  let categoryCounts: CategoryDealCounts;

  try {
    const [trendingResult, priceDropsResult, latestResult, categoryCountsResult] = await withPublicPerfLog("/", "homepage_deal_queries", () =>
      Promise.all([
        // 8, not the default 6 — matches getLatestDeals' own limit below and
        // fills the Trending grid's desktop row (see TrendingDealsSection's
        // own doc) instead of leaving it visibly short by 2.
        getTrendingDeals(8),
        // 8, matching the 4x2 laptop grid every homepage deal section now
        // uses (task section 1) — the previous default of 6 left the grid
        // visibly short by 2 cards on desktop.
        getBiggestPriceDrops(8),
        getLatestDeals(),
        getActiveDealCountsByCategory(),
      ])
    );

    trending = trendingResult;
    priceDrops = priceDropsResult;
    latest = latestResult;
    // No fake number on failure — an empty map makes every category card
    // fall back to 0 rather than surfacing the raw error.
    categoryCounts =
      categoryCountsResult.status === "ok" ? categoryCountsResult.counts : FALLBACK_CATEGORY_COUNTS;
  } catch {
    // None of the queries above throw on their own, but this still
    // guarantees the homepage itself cannot crash outright over deal data.
    trending = FALLBACK_RESULT;
    priceDrops = FALLBACK_RESULT;
    latest = FALLBACK_RESULT;
    categoryCounts = FALLBACK_CATEGORY_COUNTS;
  }

  return (
    <>
      <HeroSection dictionary={dictionary} trending={trending} />
      <TrendingDealsSection result={trending} dictionary={dictionary} locale={locale} />
      <PriceDropsSection result={priceDrops} dictionary={dictionary} locale={locale} />
      <CategoriesSection categoryCounts={categoryCounts} dictionary={dictionary} />
      <MarketplacesSection dictionary={dictionary} />
      <LatestDealsSection result={latest} dictionary={dictionary} locale={locale} />
      <HowItWorksSection dictionary={dictionary} />
    </>
  );
}
