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
 *
 * Periodic-rotation follow-up: `lastObservedAt` (this module's own
 * rotation signal, periodic-recheck.ts's own doc) is now this PRODUCT's own
 * `discovered_pages.last_checked_at` — NOT `listings.last_seen_at`
 * (previously used, still audited and confirmed itself always advances on
 * every successful persist, price-changed or not). The reason for the
 * switch: loadListingFacts() below joins by exact `product_url` string
 * equality, but a real detail page's own `<link rel="canonical">` tag can
 * resolve to a URL that DIFFERS from the discovered/normalized_url this
 * candidate is keyed by (src/ingestion/adapters/web-crawl/extract.ts's own
 * `canonicalUrl ?? fallbackUrl` — a genuine, common WordPress/WooCommerce
 * pattern, the SAME class of URL divergence the relative-image-URL fix
 * already had to account for elsewhere) — `listings.product_url` is set
 * from that SAME canonical value, so the join can silently miss even after
 * a real, successful, repeated observation, permanently reading back
 * `lastObservedAt: null` ("never observed") for that exact product no
 * matter how many times it is actually fetched. `discovered_pages` needs NO
 * join at all here: it is already the row this whole function selects
 * FROM, keyed by the EXACT SAME `normalized_url` process-watch-target.ts
 * passes to inspectCandidateProductPage() — so `last_checked_at` cannot
 * suffer this class of mismatch structurally. Written by
 * markProductPageObserved() below, called once per successful detail fetch
 * (delta or periodic, any outcome — retry_deferred/skipped_unchanged
 * included, since a successful fetch IS an observation regardless of what
 * AI/deal-write outcome follows) from process-watch-target.ts's own shared
 * inspectFilterVerifyAndCreate(). No migration: `last_checked_at` already
 * exists on `discovered_pages` (0020_retailer_discovery.sql) and was
 * previously only ever written for the WATCH (hub) page's own row, never a
 * PRODUCT row — reusing it here for a product row is a distinct, additive
 * use of an existing column, never a conflicting one (a product's
 * `discovered_pages` row and a hub's `discovered_pages` row are always
 * different rows, distinguished by `page_type`).
 */

import "server-only";

import { parseAiVerificationState, type AiVerificationState } from "@/deals/ai-verification-state";
import { supabaseAdmin } from "@/lib/supabase-admin";

import type { DealHubProductRecheckCandidate } from "./periodic-recheck";

/** `deals.status` values that make a product worth rechecking SOONER (task's own priority 2) — never a truth decision, purely a priority signal. */
const PRIORITY_DEAL_STATUSES = ["candidate", "active"];

interface ListingFact {
  id: string;
  /** Scheduled-capacity prioritization follow-up — read from the SAME row this function already fetches, never a second per-product query. See periodic-recheck.ts's own aiSchedulingTier() doc for how this is used. */
  aiVerification: AiVerificationState | null;
}

async function loadListingFacts(urls: string[]): Promise<Map<string, ListingFact>> {
  const facts = new Map<string, ListingFact>();

  try {
    // ai_verification added to this EXISTING bulk query (scheduled-capacity
    // prioritization follow-up) — never a second, per-product read.
    // last_seen_at is deliberately NOT selected here any more — see this
    // module's own top-of-file doc (periodic-rotation follow-up) for why
    // discovered_pages.last_checked_at is the rotation signal now instead.
    const { data, error } = await supabaseAdmin.from("listings").select("id, product_url, ai_verification").in("product_url", urls);

    if (error) {
      console.error("[watcher] periodic-recheck loadListingFacts failed:", error.message);

      return facts;
    }

    for (const row of (data ?? []) as Array<{ id: string; product_url: string; ai_verification: unknown }>) {
      facts.set(row.product_url, { id: row.id, aiVerification: parseAiVerificationState(row.ai_verification) });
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
      .select("normalized_url, watch_last_discount_percent, last_checked_at")
      .eq("data_source_id", dataSourceId)
      .eq("discovered_from", watchPageUrl)
      .eq("page_type", "product")
      .eq("discovery_status", "discovered");

    if (error) {
      console.error("[watcher] loadDealHubProductRecheckCandidates failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as Array<{
      normalized_url: string;
      watch_last_discount_percent: number | string | null;
      last_checked_at: string | null;
    }>;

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
        lastObservedAt: row.last_checked_at ?? null,
        aiVerification: listing?.aiVerification ?? null,
      };
    });
  } catch (error) {
    console.error("[watcher] loadDealHubProductRecheckCandidates threw:", error);

    return [];
  }
}

/**
 * Periodic-rotation follow-up (this module's own top-of-file doc): stamps
 * THIS product's own `discovered_pages` row as observed right now — called
 * once per successful detail fetch (delta or periodic, any AI/deal-write
 * outcome) from process-watch-target.ts's own shared
 * inspectFilterVerifyAndCreate(), using the SAME `normalized_url` this
 * module's own loadDealHubProductRecheckCandidates() keys its candidates by
 * — never `candidate.productUrl` (which can differ — see this file's own
 * top-of-file doc on canonical-URL divergence). Never throws: a failure here
 * degrades toward a stale (but still eventually-selected) rotation signal,
 * never blocks the watch-page check itself.
 */
export async function markProductPageObserved(dataSourceId: string, normalizedUrl: string): Promise<void> {
  try {
    const nowIso = new Date().toISOString();

    const { error } = await supabaseAdmin
      .from("discovered_pages")
      .update({ last_checked_at: nowIso, updated_at: nowIso })
      .eq("data_source_id", dataSourceId)
      .eq("normalized_url", normalizedUrl)
      .eq("page_type", "product");

    if (error) {
      console.error("[watcher] markProductPageObserved failed:", error.message);
    }
  } catch (error) {
    console.error("[watcher] markProductPageObserved threw:", error);
  }
}
