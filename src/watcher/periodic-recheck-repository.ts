/**
 * Assembles the periodic-recheck candidate pool (periodic-recheck.ts) for
 * ONE watch (deal/sale) page — server-only. Reads three tables directly
 * via `supabaseAdmin`, the SAME "each domain reads its own tables
 * directly" posture watch-page-repository.ts and known-listing-prices.ts
 * already use — deliberately NEVER `@/deals/repository` or any deal-
 * mutation function: this module only ever READS `deals.status` for
 * PRIORITY ordering (task's own priority 2), never to decide, create, or
 * activate a deal itself (see periodic-recheck.ts's own doc, and
 * deal-safety.test.ts).
 *
 * Eligibility (task item 4: "only products currently present on validated
 * deal hubs are eligible... this is NOT the old catalogue crawler"):
 * `discovered_pages` rows with `discovered_from` = this exact watch page's
 * own normalized URL — the SAME durable "known members of this hub" set
 * loadProductUrlsDiscoveredFrom (watch-page-repository.ts) already uses
 * for removal detection, stamped ONLY by registerNewProductLinks, which is
 * ONLY ever called with URLs `extractDealPageProductSignals` found ON a
 * hub page that already passed assessDealWatchTarget's qualification.
 * There is structurally no path for an ordinary catalogue product (one
 * never linked from any watch page) to appear here.
 *
 * Scheduled-capacity prioritization follow-up: loadListingFacts()'s own
 * EXISTING bulk `listings` read now also selects `ai_verification` — the
 * exact same column createVerifiedWebsiteDealCandidate() itself reads —
 * purely so periodic-recheck.ts can rank a never-verified/retry-due product
 * ahead of one already known to be inside an active AI cooldown. Never a
 * second per-product query, never a new table, never a decision about
 * whether to actually call DealVerifier (that stays exactly where it
 * already was — evaluateAiVerifierEligibility(), evaluated AFTER a real
 * fetch recomputes the fingerprint).
 */

import "server-only";

import { parseAiVerificationState, type AiVerificationState } from "@/deals/ai-verification-state";
import { supabaseAdmin } from "@/lib/supabase-admin";

import type { DealHubProductRecheckCandidate } from "./periodic-recheck";

/** `deals.status` values that make a product worth rechecking SOONER (task's own priority 2) — never a truth decision, purely a priority signal. */
const PRIORITY_DEAL_STATUSES = ["candidate", "active"];

interface ListingFact {
  id: string;
  lastSeenAt: string;
  /** Scheduled-capacity prioritization follow-up — read from the SAME row this function already fetches, never a second per-product query. See periodic-recheck.ts's own aiSchedulingTier() doc for how this is used. */
  aiVerification: AiVerificationState | null;
}

async function loadListingFacts(urls: string[]): Promise<Map<string, ListingFact>> {
  const facts = new Map<string, ListingFact>();

  try {
    // ai_verification added to this EXISTING bulk query (scheduled-capacity
    // prioritization follow-up) — never a second, per-product read.
    const { data, error } = await supabaseAdmin.from("listings").select("id, product_url, last_seen_at, ai_verification").in("product_url", urls);

    if (error) {
      console.error("[watcher] periodic-recheck loadListingFacts failed:", error.message);

      return facts;
    }

    for (const row of (data ?? []) as Array<{ id: string; product_url: string; last_seen_at: string; ai_verification: unknown }>) {
      facts.set(row.product_url, { id: row.id, lastSeenAt: row.last_seen_at, aiVerification: parseAiVerificationState(row.ai_verification) });
    }
  } catch (error) {
    console.error("[watcher] periodic-recheck loadListingFacts threw:", error);
  }

  return facts;
}

async function loadPriorityDealListingIds(listingIds: string[]): Promise<Set<string>> {
  const priorityIds = new Set<string>();

  if (listingIds.length === 0) {
    return priorityIds;
  }

  try {
    const { data, error } = await supabaseAdmin.from("deals").select("listing_id").in("listing_id", listingIds).in("status", PRIORITY_DEAL_STATUSES);

    if (error) {
      console.error("[watcher] periodic-recheck loadPriorityDealListingIds failed:", error.message);

      return priorityIds;
    }

    for (const row of (data ?? []) as Array<{ listing_id: string }>) {
      priorityIds.add(row.listing_id);
    }
  } catch (error) {
    console.error("[watcher] periodic-recheck loadPriorityDealListingIds threw:", error);
  }

  return priorityIds;
}

/**
 * Never throws; any read failure degrades toward an EMPTY/less-prioritized
 * candidate pool (worst case: a product recheck happens in a different
 * order, or periodic recheck simply finds nothing eligible this tick) —
 * never blocks the watch-page check itself.
 */
export async function loadDealHubProductRecheckCandidates(
  dataSourceId: string,
  watchPageUrl: string
): Promise<DealHubProductRecheckCandidate[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("normalized_url, watch_last_discount_percent")
      .eq("data_source_id", dataSourceId)
      .eq("discovered_from", watchPageUrl)
      .eq("page_type", "product")
      .eq("discovery_status", "discovered");

    if (error) {
      console.error("[watcher] loadDealHubProductRecheckCandidates failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as Array<{ normalized_url: string; watch_last_discount_percent: number | string | null }>;

    if (rows.length === 0) {
      return [];
    }

    const urls = rows.map((row) => row.normalized_url);
    const listingFacts = await loadListingFacts(urls);
    const priorityListingIds = await loadPriorityDealListingIds(Array.from(listingFacts.values()).map((fact) => fact.id));

    return rows.map((row) => {
      const listing = listingFacts.get(row.normalized_url) ?? null;
      const discountRaw = row.watch_last_discount_percent;
      const discountPercent = discountRaw === null ? null : Number(discountRaw);

      return {
        url: row.normalized_url,
        discountPercent: discountPercent !== null && Number.isFinite(discountPercent) ? discountPercent : null,
        hasPriorityDealStatus: listing !== null && priorityListingIds.has(listing.id),
        lastObservedAt: listing?.lastSeenAt ?? null,
        aiVerification: listing?.aiVerification ?? null,
      };
    });
  } catch (error) {
    console.error("[watcher] loadDealHubProductRecheckCandidates threw:", error);

    return [];
  }
}
