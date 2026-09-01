/**
 * Simple, DERIVED Admin-facing status for a web-crawl retailer (Step 0 Part
 * 18) — no new DB enum, no migration. Built entirely from data the Sources
 * query already loads (is_active + a deal-page count).
 *
 * Deliberately does NOT attempt "Scanning" or "Needs Attention" here:
 *   - "Scanning" is inherently transient (true only while a Scan Now/auto-
 *     scan request is in flight) — it is shown by ScanNowButton's own
 *     isPending state client-side, never derived from persisted DB state.
 *   - "Needs Attention" would need per-target failure tracking this schema
 *     does not currently persist (see Part 17's backoff fix — it advances
 *     last_checked_at on error, but does not COUNT consecutive failures).
 *     Rather than fake this from data that doesn't support it, it is left
 *     out of the derived set for now — a real future addition, not a
 *     migration-worthy blocker for Step 0's own acceptance criteria.
 */

export const RETAILER_DISPLAY_STATUSES = ["watching", "paused", "no_deal_pages"] as const;
export type RetailerDisplayStatus = (typeof RETAILER_DISPLAY_STATUSES)[number];

export const RETAILER_STATUS_LABELS: Record<RetailerDisplayStatus, string> = {
  watching: "Watching",
  paused: "Archived",
  no_deal_pages: "No Deal Pages",
};

export interface DeriveRetailerDisplayStatusInput {
  isActive: boolean;
  /** Count of this source's CURRENT watch targets — discovered_pages rows with page_type='sale' AND discovery_status='discovered'. */
  dealPageCount: number;
}

/**
 * active source + >=1 watch target -> Watching (Part 10: the watcher
 * already picks these up automatically, no "enable" step exists).
 * active source + 0 watch targets -> No Deal Pages (never scanned yet, or
 * scanned and found nothing worth watching — both read the same to Admin;
 * Scan Now is the recovery action either way).
 * inactive source -> Archived (Part 7/8's deactivate-based "delete").
 */
export function deriveRetailerDisplayStatus(input: DeriveRetailerDisplayStatusInput): RetailerDisplayStatus {
  if (!input.isActive) {
    return "paused";
  }

  return input.dealPageCount > 0 ? "watching" : "no_deal_pages";
}
