/**
 * Read model for /admin/intelligence. Behind requireAdmin() at the page; never throws.
 */

import "server-only";

import { inspectListing, type ListingInspection } from "@/intelligence/inspector";
import { MARKET } from "@/intelligence/config";
import { readSnapshot, type PriceIntelligenceSnapshot } from "@/intelligence/snapshot";
import type { ProofRow } from "@/discovery/cycle-status";
import { deriveStage11Proof, type Stage11StateRow } from "@/intelligence/proof-status";
import { parseRunDiagnostics, type RunDiagnostics } from "@/intelligence/run-diagnostics";
import { FREE_PLAN_ENVELOPE } from "@/lib/observability/request-meter";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { supabaseAdmin } from "@/lib/supabase-admin";

export interface IntelligenceDealRow {
  dealId: string;
  productId: string | null;
  listingId: string;
  title: string;
  status: string;
  currentPrice: number;
  updatedAt: string;
  snapshot: PriceIntelligenceSnapshot | null;
}

export interface StoreHealth {
  total: number | null;
  fresh: number | null;
}

export const RUNS_SHOWN = 20;

export interface IntelligenceRunRow {
  productId: string;
  productName: string;
  attemptedAt: string;
  /** Stored job label (refreshed / no_evidence_found / ...) — what older rows without a run summary show. */
  legacyLabel: string | null;
  observationCount: number;
  diagnostics: RunDiagnostics | null;
}

export interface AdminIntelligencePageData {
  runs: IntelligenceRunRow[] | null;
  proof: ProofRow[];
  deals: IntelligenceDealRow[] | null;
  health: StoreHealth;
  inspection: ListingInspection | null;
}

export async function getAdminIntelligencePageData(listingParam: string | undefined, now: Date = new Date()): Promise<AdminIntelligencePageData> {
  const freshSince = new Date(now.getTime() - MARKET.FRESH_DAYS * 86_400_000).toISOString();

  const [dealsResult, totalResult, freshResult, inspection, runsResult, observationProductsResult] = await Promise.all([
    supabaseAdmin.from("deals").select("id, status, current_price, updated_at, reason, listing:listings!inner ( id, title, product_id )").order("updated_at", { ascending: false }).limit(20),
    supabaseAdmin.from("market_price_observations").select("id", { count: "exact", head: true }),
    supabaseAdmin.from("market_price_observations").select("id", { count: "exact", head: true }).gte("observed_at", freshSince),
    listingParam && isValidUuid(listingParam) ? inspectListing(listingParam, now) : Promise.resolve(null),
    // Read-only: recent refresh attempts with their stored run summaries. No retailer / Tavily / AI call.
    supabaseAdmin
      .from("market_intelligence_state")
      .select("product_id, last_attempt_at, last_success_at, observation_count, last_result, product:products ( name )")
      .order("last_attempt_at", { ascending: false })
      .limit(RUNS_SHOWN * 2),
    // Which canonical products currently have fresh stored evidence (read-only; for the fusion diagnostic).
    supabaseAdmin.from("market_price_observations").select("product_id").not("product_id", "is", null).gte("observed_at", freshSince).limit(500),
  ]).catch(() => [null, null, null, null, null, null] as const);

  const runRows: Array<IntelligenceRunRow & { lastSuccessAt: string | null; backfilled: boolean }> | null =
    runsResult && !runsResult.error
      ? ((runsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => {
          const lastResult = typeof row.last_result === "string" ? row.last_result : null;
          const product = row.product as { name?: string } | null;

          return {
            productId: String(row.product_id),
            productName: product?.name ?? "(unknown product)",
            attemptedAt: String(row.last_attempt_at),
            legacyLabel: lastResult && !lastResult.startsWith("{") ? lastResult : null,
            observationCount: Number(row.observation_count ?? 0),
            diagnostics: parseRunDiagnostics(lastResult),
            lastSuccessAt: typeof row.last_success_at === "string" ? row.last_success_at : null,
            backfilled: lastResult === "backfilled",
          };
        })
      : null;

  const deals =
    dealsResult && !dealsResult.error
      ? ((dealsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => {
          const listing = row.listing as { id: string; title: string; product_id?: string };

          return {
            dealId: String(row.id),
            productId: (listing as { product_id?: string }).product_id ?? null,
            listingId: listing.id,
            title: listing.title,
            status: String(row.status),
            currentPrice: Number(row.current_price),
            updatedAt: String(row.updated_at),
            snapshot: readSnapshot(row.reason),
          };
        })
      : null;

  const stateRows: Stage11StateRow[] = (runRows ?? []).map((row) => ({
    productId: row.productId,
    lastAttemptAt: row.attemptedAt,
    lastSuccessAt: row.lastSuccessAt,
    observationCount: row.observationCount,
    diagnostics: row.diagnostics,
    backfilled: row.backfilled,
  }));
  const fusedMarketSnapshots = (deals ?? []).filter((deal) => deal.snapshot && deal.snapshot.marketObservationCount > 0 && ["market_and_history", "market", "official_rrp"].includes(deal.snapshot.referenceSource)).length;

  // Fusion diagnostic: do the products that have fresh observations have an ACTIVE deal, and does that deal carry a snapshot?
  const observedProducts = new Set(((observationProductsResult && !observationProductsResult.error ? (observationProductsResult.data ?? []) : []) as Array<{ product_id: string }>).map((row) => row.product_id));
  const activeDeals = (deals ?? []).filter((deal) => deal.status === "active");
  const matchedActiveDeals = activeDeals.filter((deal) => deal.productId !== null && observedProducts.has(deal.productId));
  const awaitingSnapshot = matchedActiveDeals.filter((deal) => !(deal.snapshot && deal.snapshot.marketObservationCount > 0)).length;

  return {
    runs: runRows ? runRows.filter((row) => !row.backfilled).slice(0, RUNS_SHOWN) : null,
    proof: deriveStage11Proof({ states: stateRows, storedObservationCount: freshResult && !freshResult.error ? (freshResult.count ?? 0) : null, fusedMarketSnapshots, matchedActiveDeals: observationProductsResult && !observationProductsResult.error ? matchedActiveDeals.length : null, awaitingSnapshot, hardLimit: FREE_PLAN_ENVELOPE }),
    deals,
    health: { total: totalResult && !totalResult.error ? (totalResult.count ?? 0) : null, fresh: freshResult && !freshResult.error ? (freshResult.count ?? 0) : null },
    inspection,
  };
}
