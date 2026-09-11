/**
 * Generic Website Retailer discovery mode (task Part A, section 1) — a
 * pure, DERIVED classification of how a retailer is currently being
 * monitored, built entirely from counts the existing `discovered_pages`
 * table already supports (PAGE_TYPES / DISCOVERY_STATUSES,
 * src/ingestion/adapters/web-crawl/discovery/types.ts) — no new schema, no
 * migration, no hostname/brand special-casing of any kind.
 *
 * The mode is a STRICT function of factual discovery results:
 *
 *   >=1 watchable 'sale' page      -> DEAL_HUB       (Tier 1, unchanged)
 *   >=1 watchable 'category' page  -> CATALOG_FALLBACK (Tier 2)
 *   >=1 watchable 'product' page   -> PRODUCT_FALLBACK (Tier 3)
 *   a manual watch URL exists      -> MANUAL          (Tier 4)
 *   none of the above              -> UNSUPPORTED, with a concrete reason
 *
 * "Watchable" means `discovery_status = 'discovered'` for that page_type —
 * the exact same predicate due-watch-targets.ts/due-product-fallback-
 * targets.ts already require before a page can ever be checked. A page
 * that failed its first real content check (assessDealWatchTarget) is
 * flipped to `page_type = 'other'` by markDiscoveredPageNotWatchable
 * (check-deal-watch-page.ts) and naturally stops counting here — this
 * module never re-validates content itself, it only reads what the
 * existing pipeline already concluded.
 */

export const RETAILER_DISCOVERY_MODES = [
  "DEAL_HUB",
  "CATALOG_FALLBACK",
  "PRODUCT_FALLBACK",
  "MANUAL",
  "UNSUPPORTED",
] as const;
export type RetailerDiscoveryMode = (typeof RETAILER_DISCOVERY_MODES)[number];

export interface RetailerDiscoveryModeInput {
  /** discovered_pages: page_type='sale' AND discovery_status='discovered'. */
  watchableSaleCount: number;
  /** discovered_pages: page_type='category' AND discovery_status='discovered'. */
  watchableCategoryCount: number;
  /** discovered_pages: page_type='product' AND discovery_status='discovered'. */
  watchableProductCount: number;
  /** discovered_pages: discovery_method='manual' (src/watcher/register-watch-url.ts's "Add Watch URL" admin action) AND discovery_status='discovered'. */
  hasManualWatchUrl: boolean;
  /** True when a scan has ever actually run for this source at all (any discovered_pages row, of any page_type, or a recorded retailer_discovery_failed event) — same signal src/lib/admin/imports/sources.ts's loadWebCrawlWatchSummaries already computes. */
  hasDiscoveryActivity: boolean;
  /** True when discovery's OWN robots.txt fetch was unreachable (discoverRetailerSite's run-level-failure path, src/ingestion/adapters/web-crawl/discovery/discover.ts) — the one case where discovery genuinely never got to classify a single page. */
  blockedByRobots: boolean;
}

export interface RetailerDiscoveryModeResult {
  mode: RetailerDiscoveryMode;
  /** Only set for UNSUPPORTED — a concrete, honest reason (task's own examples), never a silent no-op. */
  reason: string | null;
}

export const UNSUPPORTED_REASON_ROBOTS_BLOCKED = "robots.txt prevents supported discovery";
export const UNSUPPORTED_REASON_CATALOG_AVAILABLE = "No deal hubs found, but catalog discovery is available";
export const UNSUPPORTED_REASON_NOTHING_FOUND = "No usable sitemap, category, or product pages found";

export function deriveRetailerDiscoveryMode(input: RetailerDiscoveryModeInput): RetailerDiscoveryModeResult {
  if (input.watchableSaleCount > 0) {
    return { mode: "DEAL_HUB", reason: null };
  }

  if (input.watchableCategoryCount > 0) {
    return { mode: "CATALOG_FALLBACK", reason: null };
  }

  if (input.watchableProductCount > 0) {
    return { mode: "PRODUCT_FALLBACK", reason: null };
  }

  if (input.hasManualWatchUrl) {
    return { mode: "MANUAL", reason: null };
  }

  if (input.blockedByRobots) {
    return { mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_ROBOTS_BLOCKED };
  }

  if (input.hasDiscoveryActivity) {
    return { mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_CATALOG_AVAILABLE };
  }

  return { mode: "UNSUPPORTED", reason: UNSUPPORTED_REASON_NOTHING_FOUND };
}
