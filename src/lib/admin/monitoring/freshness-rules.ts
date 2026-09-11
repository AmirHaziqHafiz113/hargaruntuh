/**
 * Deterministic listing-freshness classification (task Part D section 2).
 * Pure — no database, no AI. Uses ONLY `listings.last_seen_at`, the single
 * real, already-universal "last actually observed" timestamp every
 * ingestion path (Shopee manual capture, website watcher, admin manual add)
 * already bumps identically (confirmed by audit of
 * src/ingestion/repository.ts's `mutableListingFields` — called by every
 * `persistListing`/`persistNormalizedListingObservation` writer). Never
 * invented from an unrelated `updated_at`.
 *
 * -----------------------------------------------------------------------
 * Thresholds — audited, not assumed
 * -----------------------------------------------------------------------
 * The task's own suggested 24h/72h split is kept as-is: no single, more
 * accurate per-source cadence constant exists to derive a better number
 * from for EVERY source uniformly (the website watcher's own due-interval
 * is itself target-specific and dynamic, not one fixed constant — see
 * src/watcher/due-watch-targets.ts). 24h/72h is a reasonable, honestly
 * generic default for "is this listing's displayed price plausibly still
 * correct," not a claim about any specific watcher's actual check
 * interval.
 *
 * Shopee is a SEPARATE case (task section 6): no scheduled automatic
 * recheck exists for it at all — every Shopee price capture requires the
 * browser-capture flow, run only when an admin submits/re-submits a link.
 * A Shopee listing older than the FRESH window is therefore never labeled
 * "Stale"/"Very Stale" (words that would misleadingly suggest an automatic
 * recheck is merely running late) — it is labeled MANUAL_REFRESH_REQUIRED.
 */

import { isMarketplacePlatformSlug } from "@/config/marketplaces";

export const LISTING_FRESHNESS_STATUSES = ["FRESH", "STALE", "VERY_STALE", "NEVER_CHECKED", "MANUAL_REFRESH_REQUIRED"] as const;
export type ListingFreshnessStatus = (typeof LISTING_FRESHNESS_STATUSES)[number];

export const FRESHNESS_FRESH_THRESHOLD_MS = 24 * 60 * 60 * 1000;
export const FRESHNESS_STALE_THRESHOLD_MS = 72 * 60 * 60 * 1000;

export type ListingSourceKind = "shopee" | "marketplace_connector" | "website_retailer";

/** Reuses the codebase's ONE existing deterministic source classification (src/config/marketplaces.ts) — never re-derives it from title text or a new heuristic. */
export function classifyListingSourceKind(marketplaceSlug: string): ListingSourceKind {
  if (marketplaceSlug === "shopee") {
    return "shopee";
  }

  return isMarketplacePlatformSlug(marketplaceSlug) ? "marketplace_connector" : "website_retailer";
}

const REFRESH_METHOD_LABELS: Record<ListingSourceKind, string> = {
  shopee: "Shopee Browser Capture",
  marketplace_connector: "Marketplace Connector",
  website_retailer: "Scheduled Website Watcher",
};

export function refreshMethodLabel(sourceKind: ListingSourceKind): string {
  return REFRESH_METHOD_LABELS[sourceKind];
}

export interface ListingFreshnessResult {
  status: ListingFreshnessStatus;
  /** Milliseconds since last_seen_at, or null for NEVER_CHECKED. */
  ageMs: number | null;
}

export function classifyListingFreshness(
  lastSeenAt: string | null,
  sourceKind: ListingSourceKind,
  now: Date = new Date()
): ListingFreshnessResult {
  if (!lastSeenAt) {
    return { status: "NEVER_CHECKED", ageMs: null };
  }

  const ageMs = now.getTime() - new Date(lastSeenAt).getTime();

  if (ageMs <= FRESHNESS_FRESH_THRESHOLD_MS) {
    return { status: "FRESH", ageMs };
  }

  if (sourceKind === "shopee") {
    return { status: "MANUAL_REFRESH_REQUIRED", ageMs };
  }

  if (ageMs <= FRESHNESS_STALE_THRESHOLD_MS) {
    return { status: "STALE", ageMs };
  }

  return { status: "VERY_STALE", ageMs };
}

/** `2d 4h` / `12m` / `Never` style — deterministic, no locale ambiguity, matches the task's own examples verbatim. */
export function formatFreshnessAge(ageMs: number | null): string {
  if (ageMs === null) {
    return "Never";
  }

  const totalMinutes = Math.floor(ageMs / (60 * 1000));

  if (totalMinutes < 60) {
    return `${Math.max(0, totalMinutes)}m`;
  }

  const totalHours = Math.floor(totalMinutes / 60);

  if (totalHours < 24) {
    const minutes = totalMinutes % 60;

    return minutes > 0 ? `${totalHours}h ${minutes}m` : `${totalHours}h`;
  }

  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;

  return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
}

// -----------------------------------------------------------------------------
// Product-level summary (task section 5) — group listing-level freshness by
// canonical product, WITHOUT hiding individual stale listings.
// -----------------------------------------------------------------------------

export interface ListingFreshnessEntry {
  listingId: string;
  productId: string;
  marketplaceName: string;
  status: ListingFreshnessStatus;
  ageMs: number | null;
}

export interface ProductFreshnessSummary {
  productId: string;
  listingCount: number;
  countsByStatus: Record<ListingFreshnessStatus, number>;
  oldest: { marketplaceName: string; ageMs: number | null } | null;
  newest: { marketplaceName: string; ageMs: number | null } | null;
}

function emptyStatusCounts(): Record<ListingFreshnessStatus, number> {
  return { FRESH: 0, STALE: 0, VERY_STALE: 0, NEVER_CHECKED: 0, MANUAL_REFRESH_REQUIRED: 0 };
}

/** Never-checked listings sort last for "oldest"/"newest" purposes — a real age always outranks "unknown" at either end, since a null age can't be meaningfully compared as older or newer. */
function ageForSort(entry: ListingFreshnessEntry): number {
  return entry.ageMs ?? Number.POSITIVE_INFINITY;
}

export function summarizeProductFreshness(entries: readonly ListingFreshnessEntry[]): ProductFreshnessSummary[] {
  const byProduct = new Map<string, ListingFreshnessEntry[]>();

  for (const entry of entries) {
    const bucket = byProduct.get(entry.productId) ?? [];

    bucket.push(entry);
    byProduct.set(entry.productId, bucket);
  }

  return Array.from(byProduct.entries()).map(([productId, listings]) => {
    const countsByStatus = emptyStatusCounts();

    for (const listing of listings) {
      countsByStatus[listing.status] += 1;
    }

    const withKnownAge = listings.filter((entry) => entry.ageMs !== null);
    const sorted = [...withKnownAge].sort((a, b) => ageForSort(a) - ageForSort(b));
    const newestEntry = sorted[0] ?? null;
    const oldestEntry = sorted[sorted.length - 1] ?? null;

    return {
      productId,
      listingCount: listings.length,
      countsByStatus,
      oldest: oldestEntry ? { marketplaceName: oldestEntry.marketplaceName, ageMs: oldestEntry.ageMs } : null,
      newest: newestEntry ? { marketplaceName: newestEntry.marketplaceName, ageMs: newestEntry.ageMs } : null,
    };
  });
}
