/**
 * Shopee Priority Refresh Scheduler — the ONE centralized, deterministic
 * policy every scheduler/API/Admin surface uses to decide "is this Shopee
 * listing due, and how urgently" (task section 3/14: "no duplicated policy
 * logic between Admin/API/cron").
 *
 * Deliberately NO AI: no DeepSeek, no Tavily, anywhere in this file. Every
 * signal is read from already-persisted data (listings/deals/
 * affiliate_clicks) — see src/shopee/refresh-queue.ts for how those
 * signals are actually fetched (one bounded, batched query, never one
 * query per listing).
 *
 * This module NEVER touches the network or the database — pure functions
 * only, so the policy itself is fully unit-testable without mocking
 * Supabase.
 */

export const SHOPEE_REFRESH_PRIORITIES = ["P1", "P2", "P3", "P4"] as const;
export type ShopeeRefreshPriority = (typeof SHOPEE_REFRESH_PRIORITIES)[number];

export const SHOPEE_REFRESH_REASONS = ["ACTIVE_DEAL", "HIGH_CLICK", "NORMAL_ACTIVE", "NO_CURRENT_DEAL", "COLD"] as const;
export type ShopeeRefreshReason = (typeof SHOPEE_REFRESH_REASONS)[number];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Cadence per priority (task section 3's starting policy) — how long after `last_seen_at` a listing next becomes due. */
export const REFRESH_CADENCE_MS: Record<ShopeeRefreshPriority, number> = {
  P1: 4 * HOUR_MS,
  P2: 24 * HOUR_MS,
  P3: 72 * HOUR_MS,
  P4: 7 * DAY_MS,
};

/**
 * High-click signal (task section 4): a conservative starting threshold
 * given today's catalogue scale is small (confirmed by a prior audit: 275
 * total listings) — 5 clicks in 7 days is already meaningfully above
 * typical background noise at this volume without requiring a second
 * migration to add a rolling-average baseline. Revisit once real traffic
 * volume changes what "high" means.
 */
export const HIGH_CLICK_WINDOW_DAYS = 7;
export const HIGH_CLICK_THRESHOLD = 5;

/** Cold-listing signal (task section 5): no clicks at all in the last 30 days AND no active deal. */
export const COLD_NO_CLICK_WINDOW_DAYS = 30;

/** Bounded queue capacity (task section 20) — centralized, never scattered magic numbers. */
export const SHOPEE_REFRESH_ENQUEUE_LIMIT = 50;
export const EXTENSION_CLAIM_DEFAULT_BATCH = 10;
export const EXTENSION_CLAIM_MAX_BATCH = 25;
export const CLAIM_LEASE_MINUTES = 15;

/** Deterministic backoff (task section 13) — index 0 = after the 1st failure, etc. Failures beyond this length reuse the last (largest) delay, never growing without bound. */
export const FAILURE_BACKOFF_MS = [1 * HOUR_MS, 4 * HOUR_MS, 24 * HOUR_MS];
/** Hard cap so a chronically-failing listing's failure_count column never grows unbounded. */
export const MAX_FAILURE_COUNT = 20;

export function backoffMsForFailureCount(failureCount: number): number {
  const index = Math.min(Math.max(failureCount - 1, 0), FAILURE_BACKOFF_MS.length - 1);

  return FAILURE_BACKOFF_MS[index];
}

// -----------------------------------------------------------------------------
// Core policy
// -----------------------------------------------------------------------------

export interface ShopeeRefreshSignals {
  /** `listings.is_active` AND `products.status === 'active'` — callers must resolve this themselves; a false value here means "do not enqueue at all," never a priority. */
  isEligible: boolean;
  hasActiveDeal: boolean;
  /** COUNT(DISTINCT nothing — just clicks) in the last HIGH_CLICK_WINDOW_DAYS (7d). */
  recentClickCount7d: number;
  /** COUNT of clicks in the last COLD_NO_CLICK_WINDOW_DAYS (30d) — a superset window of the 7d count above, fetched together in one query (see refresh-queue.ts). */
  recentClickCount30d: number;
}

export interface ShopeeRefreshDecision {
  priority: ShopeeRefreshPriority;
  reason: ShopeeRefreshReason;
  cadenceMs: number;
}

/**
 * The exact, documented priority rule (task section 3/4/5 — this codebase's
 * own resolution of the one genuine ambiguity in the task's brief: how P2
 * "Normal active" differs from P3 "No current deal" when neither has an
 * active deal). Evaluated in this fixed order, first match wins:
 *
 *   1. hasActiveDeal                          -> P1 ACTIVE_DEAL
 *   2. recentClickCount7d >= HIGH_CLICK_THRESHOLD -> P1 HIGH_CLICK
 *   3. recentClickCount30d === 0 (COLD, section 5's own rule: no active
 *      deal [already true here] + zero clicks in 30d + still active)
 *                                              -> P4 COLD
 *   4. recentClickCount7d > 0 (some real, recent interest just below the
 *      high-click bar)                        -> P2 NORMAL_ACTIVE
 *   5. otherwise (no deal, quiet this week, but not cold — some interest
 *      8-30 days ago)                         -> P3 NO_CURRENT_DEAL
 *
 * Never called for an ineligible listing — see ShopeeRefreshSignals.isEligible's own doc; callers must filter those out before this runs.
 */
export function calculateShopeeRefreshPolicy(signals: ShopeeRefreshSignals): ShopeeRefreshDecision {
  if (signals.hasActiveDeal) {
    return { priority: "P1", reason: "ACTIVE_DEAL", cadenceMs: REFRESH_CADENCE_MS.P1 };
  }

  if (signals.recentClickCount7d >= HIGH_CLICK_THRESHOLD) {
    return { priority: "P1", reason: "HIGH_CLICK", cadenceMs: REFRESH_CADENCE_MS.P1 };
  }

  if (signals.recentClickCount30d === 0) {
    return { priority: "P4", reason: "COLD", cadenceMs: REFRESH_CADENCE_MS.P4 };
  }

  if (signals.recentClickCount7d > 0) {
    return { priority: "P2", reason: "NORMAL_ACTIVE", cadenceMs: REFRESH_CADENCE_MS.P2 };
  }

  return { priority: "P3", reason: "NO_CURRENT_DEAL", cadenceMs: REFRESH_CADENCE_MS.P3 };
}

/** `lastSeenAt + cadence` — the next time this listing becomes due, given its current policy decision. */
export function computeNextRefreshAt(lastSeenAt: Date, decision: ShopeeRefreshDecision): Date {
  return new Date(lastSeenAt.getTime() + decision.cadenceMs);
}

// -----------------------------------------------------------------------------
// Initial scheduling stagger (task section 7)
// -----------------------------------------------------------------------------

/** A small, deterministic, non-cryptographic string hash (FNV-1a) — stable across runs/processes, never Math.random. */
function stableHash(input: string): number {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  return hash >>> 0;
}

/**
 * Distributes a listing's INITIAL next_refresh_at across its policy
 * window, deterministically, so 5,000 existing listings backfilled at once
 * never all become due simultaneously (task section 7's own "midnight
 * pile-up" example). Reproducible: the same listingId + decision always
 * produces the same offset — never re-randomized on a later recompute.
 */
export function computeInitialNextRefreshAt(listingId: string, decision: ShopeeRefreshDecision, now: Date): Date {
  const hash = stableHash(listingId);
  const offsetMs = hash % decision.cadenceMs;

  return new Date(now.getTime() + offsetMs);
}
