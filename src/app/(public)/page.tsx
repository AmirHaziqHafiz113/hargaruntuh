import { CategoriesSection } from "@/components/home/CategoriesSection";
import { HeroSection } from "@/components/home/HeroSection";
import { HowItWorksSection } from "@/components/home/HowItWorksSection";
import { LatestDealsSection } from "@/components/home/LatestDealsSection";
import { NewsletterSection } from "@/components/home/NewsletterSection";
import { PriceDropsSection } from "@/components/home/PriceDropsSection";
import { TrendingDealsSection } from "@/components/home/TrendingDealsSection";
import {
  getActiveDealCountsByCategory,
  getBiggestPriceDrops,
  getLatestDeals,
  getTrendingDeals,
} from "@/lib/deals/public-deals";
import type { CategoryDealCounts, PublicDealsResult } from "@/lib/deals/types";

/**
 * Deals change continuously (ingestion + re-evaluation), so this page must
 * not freeze at build time. Revalidated on a simple timer rather than fully
 * dynamic — an appropriate, low-complexity MVP middle ground for
 * database-backed content that doesn't need per-request freshness.
 */
export const revalidate = 60;

const FALLBACK_RESULT: PublicDealsResult = { status: "error" };
const FALLBACK_CATEGORY_COUNTS: CategoryDealCounts = {};

export default async function HomePage() {
  // Fetched together, once, at the page level — rather than inside each
  // section — so all four queries run concurrently instead of one waterfall
  // per section.
  let trending: PublicDealsResult;
  let priceDrops: PublicDealsResult;
  let latest: PublicDealsResult;
  let categoryCounts: CategoryDealCounts;

  try {
    const [trendingResult, priceDropsResult, latestResult, categoryCountsResult] =
      await Promise.all([
        getTrendingDeals(),
        getBiggestPriceDrops(),
        getLatestDeals(),
        getActiveDealCountsByCategory(),
      ]);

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
      <HeroSection />
      <TrendingDealsSection result={trending} />
      <PriceDropsSection result={priceDrops} />
      <CategoriesSection categoryCounts={categoryCounts} />
      <LatestDealsSection result={latest} />
      <HowItWorksSection />
      <NewsletterSection />
    </>
  );
}
