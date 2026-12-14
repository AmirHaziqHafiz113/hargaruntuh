/** Pure composition of the Stage 14 retailer report from loaded rows (no I/O). */

import { affiliateCoverage, chooseBestOffers, type AffiliateCoverageRow, type BestOffers } from "./affiliate/strategy";
import { crossRetailerClaim, type CrossRetailerClaim } from "./evidence/stage11";
import { computeRetailerHealth, type ListingActivity, type RetailerHealth, type SourceErrorRow, type SourceRunRow } from "./health/health";
import { buildCoverage, type CoverageReport } from "./pricing/coverage";
import { compareRetailers, type CrossRetailerComparison } from "./pricing/compare";
import type { RetailerListingView } from "./pricing/types";
import { buildProof, type RetailerProofRow } from "./proof";
import { listRetailers } from "./registry";
import type { RetailerDefinition } from "./types";

export interface RetailerReportInput {
  now: Date;
  listings: RetailerListingView[];
  listingsTruncated: boolean;
  runs: SourceRunRow[];
  errors: SourceErrorRow[];
  /** Product id -> category name, for coverage. */
  categoryOf: Map<string, string | null>;
  historicalLowByProduct: Map<string, number>;
  loadWarnings: string[];
}

export interface RetailerRow {
  def: RetailerDefinition;
  health: RetailerHealth;
  /** Currently valid listings stored for this retailer in the loaded sample. */
  listings: number;
}

export interface ComparisonRow {
  title: string;
  comparison: CrossRetailerComparison;
  offers: BestOffers;
  claim: CrossRetailerClaim;
}

export interface RetailerReport {
  generatedAt: string;
  retailers: RetailerRow[];
  coverage: CoverageReport;
  comparisons: ComparisonRow[];
  affiliate: { rows: AffiliateCoverageRow[]; monetizableListings: number; listings: number; productsWhereBestDiffers: number };
  proof: RetailerProofRow[];
  truncated: boolean;
  warnings: string[];
}

const MAX_COMPARISONS = 12;

/** Maps a stored listing to its registry retailer (by retailer id already resolved by the loader). */
export function buildRetailerReport(input: RetailerReportInput): RetailerReport {
  const { now } = input;
  const defs = listRetailers();
  const activityByRetailer = new Map<string, ListingActivity>();

  for (const view of input.listings) {
    if (!view.retailerId || !view.isActive) continue;

    const entry = activityByRetailer.get(view.retailerId) ?? { retailerId: view.retailerId, activeListings: 0, lastSeenAt: null };

    entry.activeListings += 1;
    if (view.lastSeenAt && (entry.lastSeenAt === null || view.lastSeenAt > entry.lastSeenAt)) entry.lastSeenAt = view.lastSeenAt;
    activityByRetailer.set(view.retailerId, entry);
  }

  const retailers: RetailerRow[] = defs.map((def) => ({
    def,
    health: computeRetailerHealth({ retailerId: def.id, runs: input.runs.filter((run) => run.retailerId === def.id), errors: input.errors.filter((error) => error.retailerId === def.id), listings: activityByRetailer.get(def.id) ?? null, enabled: def.enabled, now }),
    listings: activityByRetailer.get(def.id)?.activeListings ?? 0,
  }));

  const coverage = buildCoverage(input.listings, now, (productId) => input.categoryOf.get(productId) ?? null);
  const byProduct = new Map<string, RetailerListingView[]>();

  for (const view of input.listings) byProduct.set(view.productId, [...(byProduct.get(view.productId) ?? []), view]);

  const comparisons: ComparisonRow[] = coverage.multiRetailerProductIds
    .map((productId) => {
      const views = byProduct.get(productId)!;
      const comparison = compareRetailers(views, { now, ownHistoricalLow: input.historicalLowByProduct.get(productId) ?? null });

      return { productId, views, comparison };
    })
    .sort((a, b) => (b.comparison.all.spread ?? 0) - (a.comparison.all.spread ?? 0) || a.productId.localeCompare(b.productId))
    .slice(0, MAX_COMPARISONS)
    .map(({ views, comparison }) => {
      const offers = chooseBestOffers(comparison);
      const cheapest = comparison.cheapest;

      return { title: views[0].title, comparison, offers, claim: crossRetailerClaim(comparison, cheapest ? { retailerName: cheapest.retailerName, price: cheapest.price } : null) };
    });

  const monetizable = input.listings.filter((view) => view.isActive && view.affiliateUrlPresent).length;
  const report: RetailerReport = {
    generatedAt: now.toISOString(),
    retailers,
    coverage,
    comparisons,
    affiliate: { rows: affiliateCoverage(defs), monetizableListings: monetizable, listings: input.listings.filter((view) => view.isActive).length, productsWhereBestDiffers: comparisons.filter((row) => row.offers.differs).length },
    proof: [],
    truncated: input.listingsTruncated,
    warnings: input.loadWarnings,
  };

  report.proof = buildProof(report);

  return report;
}
