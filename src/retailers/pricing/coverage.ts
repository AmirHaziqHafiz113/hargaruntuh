/** Multi-retailer coverage: how many products have 1, 2, 3+ independent retailers, and where. */

import { retailerGroup } from "../registry";
import type { RetailerListingView } from "./types";

const HOUR_MS = 3_600_000;

export interface CoverageReport {
  products: number;
  listings: number;
  byRetailerCount: { one: number; two: number; threePlus: number };
  multiRetailerProductIds: string[];
  categories: Array<{ category: string; products: number; multiRetailer: number }>;
}

/** Counts only currently valid listings (active, priced, seen in the last 72h, not out of stock), one per retailer group. */
export function buildCoverage(listings: readonly RetailerListingView[], now: Date, category: (productId: string) => string | null): CoverageReport {
  const byProduct = new Map<string, Set<string>>();
  let valid = 0;

  for (const view of listings) {
    if (!view.isActive || view.currentPrice <= 0 || view.stock === "out_of_stock" || view.lastSeenAt === null || now.getTime() - Date.parse(view.lastSeenAt) > 72 * HOUR_MS) continue;

    valid += 1;

    const groups = byProduct.get(view.productId) ?? new Set<string>();

    groups.add(retailerGroup(view.retailerId ?? `m:${view.merchantKey}`));
    byProduct.set(view.productId, groups);
  }

  const byRetailerCount = { one: 0, two: 0, threePlus: 0 };
  const categories = new Map<string, { products: number; multiRetailer: number }>();
  const multi: string[] = [];

  for (const [productId, groups] of byProduct) {
    if (groups.size === 1) byRetailerCount.one += 1;
    else if (groups.size === 2) byRetailerCount.two += 1;
    else byRetailerCount.threePlus += 1;

    if (groups.size >= 2) multi.push(productId);

    const name = category(productId) ?? "Uncategorised";
    const row = categories.get(name) ?? { products: 0, multiRetailer: 0 };

    row.products += 1;
    if (groups.size >= 2) row.multiRetailer += 1;
    categories.set(name, row);
  }

  return {
    products: byProduct.size,
    listings: valid,
    byRetailerCount,
    multiRetailerProductIds: multi.sort(),
    categories: [...categories.entries()].map(([name, row]) => ({ category: name, ...row })).sort((a, b) => b.products - a.products || a.category.localeCompare(b.category)).slice(0, 12),
  };
}
