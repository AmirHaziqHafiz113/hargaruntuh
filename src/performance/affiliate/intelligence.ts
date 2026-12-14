/** CLICK INTELLIGENCE (not revenue intelligence): who and what attracts affiliate clicks. */

import { compareWindows, countWindows, type WindowComparison } from "../baselines/windows";
import { aggregateBy, type DimensionRow } from "../clicks/aggregate";
import { dimensionOf, type ClickDimension } from "../clicks/aggregate";
import type { AttributedClick } from "../types";
import { NO_REVENUE_DATA, type AffiliateRevenueProvider } from "./revenue-provider";

export interface RisingRow extends DimensionRow {
  comparison: WindowComparison;
}

export interface AffiliateIntelligence {
  label: "CLICK INTELLIGENCE";
  revenue: ReturnType<AffiliateRevenueProvider["availability"]>;
  byRetailer: DimensionRow[];
  byAcquisitionSource: DimensionRow[];
  byMarketplace: DimensionRow[];
  byMerchant: DimensionRow[];
  byProduct: DimensionRow[];
  byCampaign: DimensionRow[];
  bySource: DimensionRow[];
  byCategory: DimensionRow[];
  byPlatform: DimensionRow[];
  rising: RisingRow[];
  declining: RisingRow[];
}

/** 7-day vs prior-7-day comparison per entity of a dimension; only entities with a sufficient sample get a direction. */
export function compareDimension(entries: readonly AttributedClick[], dimension: ClickDimension, now: Date, days = 7): RisingRow[] {
  const stamps = new Map<string, { label: string; times: string[] }>();

  for (const entry of entries) {
    const dim = dimensionOf(entry, dimension);

    if (!dim) continue;

    const group = stamps.get(dim.key) ?? { label: dim.label, times: [] };

    group.times.push(entry.click.clickedAt);
    stamps.set(dim.key, group);
  }

  const rows = aggregateBy(entries, dimension, Number.MAX_SAFE_INTEGER);

  return rows.map((row) => {
    const { recent, prior } = countWindows(stamps.get(row.key)!.times, now, days);

    return { ...row, comparison: compareWindows(recent, prior) };
  });
}

export function buildAffiliateIntelligence(entries: readonly AttributedClick[], now: Date, revenue: AffiliateRevenueProvider = NO_REVENUE_DATA): AffiliateIntelligence {
  const products = compareDimension(entries, "product", now);
  const categories = compareDimension(entries, "category", now);
  const interest = [...products, ...categories];

  return {
    label: "CLICK INTELLIGENCE",
    revenue: revenue.availability(),
    byRetailer: aggregateBy(entries, "retailer"),
    byAcquisitionSource: aggregateBy(entries, "acquisition_source"),
    byMarketplace: aggregateBy(entries, "marketplace"),
    byMerchant: aggregateBy(entries, "merchant"),
    byProduct: aggregateBy(entries, "product"),
    byCampaign: aggregateBy(entries, "campaign"),
    bySource: aggregateBy(entries, "source"),
    byCategory: aggregateBy(entries, "category"),
    byPlatform: aggregateBy(entries, "platform"),
    rising: interest.filter((row) => row.comparison.direction === "rising").sort((a, b) => (b.comparison.pctChange ?? 0) - (a.comparison.pctChange ?? 0)).slice(0, 10),
    declining: interest.filter((row) => row.comparison.direction === "declining").sort((a, b) => (a.comparison.pctChange ?? 0) - (b.comparison.pctChange ?? 0)).slice(0, 10),
  };
}
