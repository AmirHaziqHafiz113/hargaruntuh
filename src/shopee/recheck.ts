/**
 * Active Shopee deal revalidation (task Part B).
 *
 * Reuses the existing manual Shopee pipeline verbatim — this file adds only
 * the narrow new plumbing the task explicitly calls for:
 *
 *   - which ACTIVE Shopee deals are due for a recheck (freshness window)
 *   - a cheap "did anything actually change" gate BEFORE ever touching
 *     qualifyShopeeDealAgainstMarket/Tavily/DeepSeek (task section 14)
 *   - routing a genuine change into the SAME runShopeeDealPipeline that
 *     already handles publish/keep-active/expire (no second reanalysis
 *     pathway — task section 15)
 *
 * `last_evaluated_at` (never `updated_at` — see touchShopeeDealVerifiedAt's
 * own doc in deal-write.ts) is the single freshness signal, already written
 * only by this module's two write paths (upsertManualShopeeDeal /
 * expireManualShopeeDeal / touchShopeeDealVerifiedAt) for a Shopee manual
 * deal, never by anything unrelated.
 */

import "server-only";

import { loadMarketplaceIds } from "@/ingestion/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { touchShopeeDealVerifiedAt, touchShopeeMarketRefreshAttempt } from "./deal-write";
import {
  resolveShopeeManualFacts,
  runShopeeDealPipeline,
  type ResolveShopeeManualFactsResult,
  type ShopeeDealPipelineOptions,
} from "./analyze";
import type { AnalyzeShopeeLinkResult } from "./types";

const SHOPEE_MARKETPLACE_SLUG = "shopee";

/** A deal becomes due for a recheck this long after its last successful verification (task section 12). */
export const RECHECK_DUE_AFTER_MS = 3 * 60 * 60 * 1000;
/** A second, larger threshold for the admin UI's "Overdue" bucket (task section 21) — purely a display distinction, never a trigger for auto-expiry (section 20). */
export const RECHECK_OVERDUE_AFTER_MS = 6 * 60 * 60 * 1000;
/** Per-alarm batch cap (task section 11). */
export const MAX_RECHECKS_PER_ALARM = 5;

/**
 * How long a deal's underlying MARKET BENCHMARK evidence is trusted before
 * it must be refreshed, INDEPENDENT of whether the Shopee price itself has
 * changed (production requirement: "Active Shopee deals must periodically
 * refresh the MARKET benchmark too, even if the Shopee price itself has not
 * changed"). Deliberately much longer than RECHECK_DUE_AFTER_MS — Malaysian
 * retail prices move far less often than a single Shopee listing's own
 * price, so a 24h cadence is already generous, not wasteful. Every active
 * deal already gets a recheckShopeeDeal call at least every
 * RECHECK_DUE_AFTER_MS (3h) via the existing due-selection
 * (listDueActiveShopeeDeals / summarizeShopeeDealFreshness), so THIS
 * threshold — checked inside recheckShopeeDeal itself, not as a separate
 * due-query — is always given a chance to fire well within a bounded
 * margin of actually going stale; no changes to the due-selection queries
 * were needed for this.
 */
export const MARKET_REFRESH_DUE_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Reads the CADENCE-CONTROL timestamp out of a deal's `reason` JSONB —
 * whichever is MORE RECENT of `reason.marketBenchmarkRefreshAttemptedAt`
 * (stamped by touchShopeeMarketRefreshAttempt, whether or not that attempt
 * actually found/accepted anything new) and `reason.marketBenchmarkVerifiedAt`
 * (stamped by upsertManualShopeeDeal, ONLY on a genuine successful
 * recomputation). Used exclusively to decide whether ANOTHER refresh
 * attempt is due yet (isMarketRefreshDue below) — this is deliberately NOT
 * the value the PUBLIC product page may ever show; see
 * extractMarketBenchmarkVerifiedAt (public-product.ts), which reads
 * `marketBenchmarkVerifiedAt` alone, never the attempt marker (production
 * semantic fix: "Separate SHOPEE/DEAL LAST EVALUATED from MARKET BENCHMARK
 * LAST VERIFIED... never show attemptedAt publicly as 'Compared as of'").
 *
 * Never throws; a malformed/absent reason simply yields `null` (treated as
 * "always due" by isMarketRefreshDue below — never assumed fresh from a
 * shape surprise).
 */
export function extractMarketCheckedAt(reason: unknown): string | null {
  if (typeof reason !== "object" || reason === null) {
    return null;
  }

  const record = reason as Record<string, unknown>;
  const attemptedAt = typeof record.marketBenchmarkRefreshAttemptedAt === "string" ? record.marketBenchmarkRefreshAttemptedAt : null;
  const verifiedAt = typeof record.marketBenchmarkVerifiedAt === "string" ? record.marketBenchmarkVerifiedAt : null;

  const candidates = [attemptedAt, verifiedAt].filter((value): value is string => value !== null);

  if (candidates.length === 0) {
    return null;
  }

  return candidates.reduce((latest, current) => (new Date(current).getTime() > new Date(latest).getTime() ? current : latest));
}

/** Pure — never null-safe-defaults to "not due"; an unknown/absent market-checked-at timestamp is always treated as due (never silently skipped from a shape surprise). */
export function isMarketRefreshDue(marketCheckedAt: string | null, now: Date = new Date()): boolean {
  if (marketCheckedAt === null) {
    return true;
  }

  return now.getTime() - new Date(marketCheckedAt).getTime() >= MARKET_REFRESH_DUE_AFTER_MS;
}

/** Real default for `recheckShopeeDeal`'s `fetchMarketCheckedAt` dependency — a single cheap by-PK read, overridable for tests. */
async function loadMarketCheckedAt(dealId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from("deals").select("reason").eq("id", dealId).maybeSingle();

  if (error || !data) {
    // Fails toward "due" (see isMarketRefreshDue's own doc) — a transient
    // read error must never silently suppress a genuinely-needed market
    // refresh.
    return null;
  }

  return extractMarketCheckedAt((data as { reason: unknown }).reason);
}

export type ShopeeDealFreshness = "FRESH" | "DUE" | "OVERDUE";

/** Pure classification — never reads the DB itself, never expires anything. */
export function classifyShopeeDealFreshness(lastEvaluatedAt: string, now: Date = new Date()): ShopeeDealFreshness {
  const ageMs = now.getTime() - new Date(lastEvaluatedAt).getTime();

  if (ageMs >= RECHECK_OVERDUE_AFTER_MS) {
    return "OVERDUE";
  }

  if (ageMs >= RECHECK_DUE_AFTER_MS) {
    return "DUE";
  }

  return "FRESH";
}

export interface DueShopeeDeal {
  dealId: string;
  listingId: string;
  affiliateUrl: string;
  currentPrice: number;
  lastEvaluatedAt: string;
}

interface RawDueDealRow {
  id: string;
  last_evaluated_at: string;
  listing: {
    id: string;
    affiliate_url: string | null;
    current_price: number | string;
    marketplace_id: string;
  } | null;
}

function fail(operation: string, error: unknown): never {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message)
      : String(error);

  throw new Error(`${operation}: ${message}`);
}

/**
 * Every currently ACTIVE, manually-owned Shopee deal whose listing still
 * carries an affiliate URL (it always should — see task section 4 — this
 * is defensive, not expected to filter anything in practice), due for a
 * recheck (`last_evaluated_at` older than RECHECK_DUE_AFTER_MS), ordered
 * MOST-overdue first. That ordering alone is what makes both the per-alarm
 * cap (task section T) and the "prioritize overdue on browser startup"
 * behavior (task section Z) correct without any separate logic — the
 * caller just takes the first `limit` rows either way.
 */
export async function listDueActiveShopeeDeals(
  now: Date = new Date(),
  limit = MAX_RECHECKS_PER_ALARM
): Promise<DueShopeeDeal[]> {
  const marketplaceIds = await loadMarketplaceIds();
  const shopeeMarketplaceId = marketplaceIds.get(SHOPEE_MARKETPLACE_SLUG);

  if (shopeeMarketplaceId === undefined) {
    return [];
  }

  const dueBefore = new Date(now.getTime() - RECHECK_DUE_AFTER_MS).toISOString();

  const { data, error } = await supabaseAdmin
    .from("deals")
    .select(
      "id, last_evaluated_at, listing:listings!inner ( id, affiliate_url, current_price, marketplace_id )"
    )
    .eq("status", "active")
    .eq("management_source", "manual")
    .eq("listing.marketplace_id", shopeeMarketplaceId)
    .lt("last_evaluated_at", dueBefore)
    .order("last_evaluated_at", { ascending: true })
    .limit(limit);

  if (error) {
    fail("due shopee deals query failed", error);
  }

  const rows = (data ?? []) as unknown as RawDueDealRow[];

  return rows
    .filter((row): row is RawDueDealRow & { listing: NonNullable<RawDueDealRow["listing"]> } =>
      Boolean(row.listing?.affiliate_url)
    )
    .map((row) => ({
      dealId: row.id,
      listingId: row.listing.id,
      // Non-null by the filter above.
      affiliateUrl: row.listing.affiliate_url as string,
      currentPrice: Number(row.listing.current_price),
      lastEvaluatedAt: row.last_evaluated_at,
    }));
}

interface RawFreshnessRow {
  id: string;
  last_evaluated_at: string;
  listing: {
    id: string;
    title: string;
    affiliate_url: string | null;
    current_price: number | string;
    marketplace_id: string;
  } | null;
}

export interface ShopeeDealFreshnessRow {
  dealId: string;
  listingId: string;
  productTitle: string;
  affiliateUrl: string;
  currentPrice: number;
  lastEvaluatedAt: string;
  freshness: ShopeeDealFreshness;
}

export interface ShopeeDealFreshnessSummary {
  fresh: number;
  due: number;
  overdue: number;
  deals: ShopeeDealFreshnessRow[];
}

/**
 * The FULL freshness picture across every active Shopee deal — powers the
 * admin "Shopee Deal Freshness" section (task section 21). Deliberately a
 * separate, unbounded query from `listDueActiveShopeeDeals` above, which is
 * capped and due-only (built for the alarm's small batch, task section 11)
 * — the admin view needs Fresh counts too, which a due-only query can never
 * report.
 */
export async function summarizeShopeeDealFreshness(now: Date = new Date()): Promise<ShopeeDealFreshnessSummary> {
  const marketplaceIds = await loadMarketplaceIds();
  const shopeeMarketplaceId = marketplaceIds.get(SHOPEE_MARKETPLACE_SLUG);

  if (shopeeMarketplaceId === undefined) {
    return { fresh: 0, due: 0, overdue: 0, deals: [] };
  }

  const { data, error } = await supabaseAdmin
    .from("deals")
    .select(
      "id, last_evaluated_at, listing:listings!inner ( id, title, affiliate_url, current_price, marketplace_id )"
    )
    .eq("status", "active")
    .eq("management_source", "manual")
    .eq("listing.marketplace_id", shopeeMarketplaceId)
    .order("last_evaluated_at", { ascending: true });

  if (error) {
    fail("shopee deal freshness summary query failed", error);
  }

  const rows = (data ?? []) as unknown as RawFreshnessRow[];

  const deals: ShopeeDealFreshnessRow[] = rows
    .filter((row): row is RawFreshnessRow & { listing: NonNullable<RawFreshnessRow["listing"]> } =>
      Boolean(row.listing?.affiliate_url)
    )
    .map((row) => ({
      dealId: row.id,
      listingId: row.listing.id,
      productTitle: row.listing.title,
      affiliateUrl: row.listing.affiliate_url as string,
      currentPrice: Number(row.listing.current_price),
      lastEvaluatedAt: row.last_evaluated_at,
      freshness: classifyShopeeDealFreshness(row.last_evaluated_at, now),
    }));

  return {
    fresh: deals.filter((deal) => deal.freshness === "FRESH").length,
    due: deals.filter((deal) => deal.freshness === "DUE").length,
    overdue: deals.filter((deal) => deal.freshness === "OVERDUE").length,
    deals,
  };
}

export type ShopeeDealRecheckOutcome =
  /** Fresh facts could not be obtained at all (invalid/not-Shopee/resolution failure/needs browser data) — the deal is left untouched; nothing is expired from a mere fetch failure. */
  | { outcome: "UNRESOLVED"; resolved: Exclude<ResolveShopeeManualFactsResult, { status: "ok" }> }
  /** Price and availability both unchanged, AND the market benchmark is still within its refresh window — freshness stamped, existing engine never invoked. */
  | { outcome: "UNCHANGED" }
  /** The Shopee price/availability were unchanged, but the market benchmark had gone stale (task: "periodically refresh the MARKET benchmark too, even if the Shopee price itself has not changed") — the existing pipeline ran purely to refresh market evidence, and decided the outcome (publish/keep-active/expire) exactly as any fresh analysis would. */
  | { outcome: "MARKET_REFRESHED"; result: AnalyzeShopeeLinkResult }
  /** The Shopee price/availability changed — the existing pipeline ran and decided the outcome (publish/keep-active/expire), same as any fresh analysis. */
  | { outcome: "REANALYZED"; result: AnalyzeShopeeLinkResult };

export interface RecheckShopeeDealOptions extends ShopeeDealPipelineOptions {
  /** Overridable for tests. Defaults to a real by-PK read of deals.reason. */
  fetchMarketCheckedAt?: (dealId: string) => Promise<string | null>;
  /** Overridable for tests — the "now" used to judge market-benchmark staleness. */
  now?: Date;
}

/**
 * The recheck decision for one due deal, given already-resolved fresh
 * facts (server-side peek or browser capture — the caller decides which,
 * exactly mirroring how the existing manual-intake flow already falls back
 * to browser capture only when server extraction is insufficient).
 *
 * Deliberately takes `resolved` as an input rather than calling
 * `resolveShopeeManualFacts` itself — the caller may need to fall back to
 * the browser-capture bridge (an admin-tab-only capability this
 * server-only module has no access to) when server-side resolution alone
 * returns NEEDS_PRODUCT_DATA/BROWSER_RESOLUTION_REQUIRED.
 */
export async function recheckShopeeDeal(
  deal: Pick<DueShopeeDeal, "dealId" | "currentPrice">,
  resolved: ResolveShopeeManualFactsResult,
  options: RecheckShopeeDealOptions = {}
): Promise<ShopeeDealRecheckOutcome> {
  const fetchMarketCheckedAt = options.fetchMarketCheckedAt ?? loadMarketCheckedAt;
  const now = options.now ?? new Date();

  if (resolved.status !== "ok") {
    return { outcome: "UNRESOLVED", resolved };
  }

  const { facts } = resolved;
  const priceUnchanged = facts.currentPrice === deal.currentPrice;
  const stillInStock = facts.availability === "in_stock";

  if (priceUnchanged && stillInStock) {
    const marketCheckedAt = await fetchMarketCheckedAt(deal.dealId);

    if (!isMarketRefreshDue(marketCheckedAt, now)) {
      await touchShopeeDealVerifiedAt(deal.dealId);

      return { outcome: "UNCHANGED" };
    }

    // The Shopee price itself hasn't moved, but the market comparison has
    // gone stale — stamp the attempt BEFORE running the pipeline so the
    // marker survives even an ALREADY_EXISTS short-circuit inside
    // analyze.ts (which never itself writes `reason`), settling this deal
    // back into the normal ~MARKET_REFRESH_DUE_AFTER_MS cadence rather than
    // re-triggering on every subsequent price check.
    await touchShopeeMarketRefreshAttempt(deal.dealId);

    const marketRefreshResult = await runShopeeDealPipeline(facts, options);

    return { outcome: "MARKET_REFRESHED", result: marketRefreshResult };
  }

  const result = await runShopeeDealPipeline(facts, options);

  return { outcome: "REANALYZED", result };
}

export { resolveShopeeManualFacts };
export type { ResolveShopeeManualFactsResult };
