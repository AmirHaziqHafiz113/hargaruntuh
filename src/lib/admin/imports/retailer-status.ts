/**
 * Simple, DERIVED Admin-facing status for a web-crawl retailer (Step 0 Part
 * 18) — no new DB enum, no migration. Built entirely from data the Sources
 * query already loads (is_active + a deal-page count + whether ANY scan
 * activity has ever happened for this source — see "Needs Attention" below).
 *
 * -----------------------------------------------------------------------------
 * "Needs Attention" (Scan Now fix — task: "Fix Admin -> Sources -> Website
 * Retailer 'Scan Now'")
 * -----------------------------------------------------------------------------
 * The root cause of "Scan Now appears to do nothing": every admin-visible
 * signal for a web-crawl retailer (Deal Pages count, Last Checked, and this
 * derived status) was previously computed EXCLUSIVELY from
 * `discovered_pages` rows with `page_type='sale' AND discovery_status=
 * 'discovered'` (src/lib/admin/imports/sources.ts's loadWebCrawlWatchSummaries).
 * A retailer whose root site genuinely has no confidently-identifiable deal
 * hub (or whose robots.txt blocks discovery entirely, or whose environment
 * has no DeepSeek key configured) can run Scan Now successfully — discovery
 * executes, pages may even be fetched and classified — and STILL show
 * "Deal Pages: 0", "Last Checked: Never", "No Deal Pages" forever, with zero
 * visible difference from a retailer that was never scanned at all. That is
 * the actual bug: not that Scan Now silently no-ops, but that a real,
 * successful "found nothing usable" outcome is indistinguishable from
 * "never tried."
 *
 * Fixed WITHOUT a migration: `discovered_pages` already gets a row inserted
 * for every page discovery classifies, regardless of `page_type` (product,
 * category, sitemap, other, unknown — not just 'sale') — see
 * discoverRetailerSite's own upsertDiscoveredPages call. So
 * `hasDiscoveryActivity` (any discovered_pages row at all for this source,
 * OR a recorded `retailer_discovery_failed` operational event for the true
 * "robots.txt blocked everything" case) is a genuine, already-available
 * signal for "a scan has actually run," entirely distinct from
 * `dealPageCount` (which only ever counts CONFIRMED, Scout-registered deal
 * hubs). Combining the two:
 *
 *   dealPageCount > 0                                  -> Watching
 *   dealPageCount === 0 && hasDiscoveryActivity         -> Needs Attention
 *   dealPageCount === 0 && !hasDiscoveryActivity        -> No Deal Pages (never scanned)
 *
 * "Scanning" remains inherently transient (ScanNowButton's own isPending
 * state, client-side only) — never derived from persisted DB state, same as
 * before.
 */

/**
 * -----------------------------------------------------------------------------
 * Generic Website Retailer discovery (task Part A, section 7) — "Watching"
 * no longer requires a deal hub specifically
 * -----------------------------------------------------------------------------
 * Previously "Watching" meant EXACTLY "has >=1 confirmed sale/promo hub".
 * A retailer successfully monitored via Tier 2 (catalog fallback) or Tier 3
 * (product-sitemap fallback) — see src/watcher/retailer-discovery-mode.ts —
 * is now ALSO "Watching": it has real, currently-checked watch targets,
 * just not a deal hub. `watchTargetCount` (dealPageCount + categoryPageCount
 * + productPageCount) is the new, broader signal `deriveRetailerDisplayStatus`
 * checks; `dealPageCount` alone is kept as its own field only for the
 * DEAL_HUB-vs-fallback mode distinction (retailer-discovery-mode.ts), never
 * re-derived from `watchTargetCount`.
 */

export const RETAILER_DISPLAY_STATUSES = ["watching", "paused", "no_deal_pages", "needs_attention"] as const;
export type RetailerDisplayStatus = (typeof RETAILER_DISPLAY_STATUSES)[number];

export const RETAILER_STATUS_LABELS: Record<RetailerDisplayStatus, string> = {
  watching: "Watching",
  paused: "Archived",
  no_deal_pages: "No Deal Pages",
  needs_attention: "Needs Attention",
};

/** Generic fallback shown when a more specific reason (deriveRetailerDiscoveryMode's own UNSUPPORTED reason) isn't available to the caller. */
export const NEEDS_ATTENTION_EXPLANATION =
  "No usable deal or product discovery pages were found from this retailer root. Try Scan Now again, or add a watch URL manually in Manage → Advanced.";

export interface DeriveRetailerDisplayStatusInput {
  isActive: boolean;
  /**
   * Count of this source's CURRENT watch targets across EVERY supported
   * discovery tier (discovered_pages rows with page_type IN ('sale',
   * 'category', 'product') AND discovery_status='discovered') — a
   * catalog-fallback or product-fallback retailer is "Watching" exactly
   * like a deal-hub one (task Part A section 7).
   */
  watchTargetCount: number;
  /** True when a scan has ever actually run for this source (ANY discovered_pages row exists, of any page_type, OR a retailer_discovery_failed operational event was recorded) — see this module's own "Needs Attention" doc above. */
  hasDiscoveryActivity: boolean;
}

/**
 * active source + >=1 watch target (any supported tier) -> Watching (Part
 * 10 / Part A section 7: the watcher already picks these up automatically,
 * no "enable" step exists, and Watching never requires a deal hub
 * specifically).
 * active source + 0 watch targets + a scan has actually run -> Needs
 * Attention (a genuine "found nothing usable" outcome, not silence).
 * active source + 0 watch targets + never scanned -> No Deal Pages.
 * inactive source -> Archived (Part 7/8's deactivate-based "delete").
 */
export function deriveRetailerDisplayStatus(input: DeriveRetailerDisplayStatusInput): RetailerDisplayStatus {
  if (!input.isActive) {
    return "paused";
  }

  if (input.watchTargetCount > 0) {
    return "watching";
  }

  return input.hasDiscoveryActivity ? "needs_attention" : "no_deal_pages";
}
