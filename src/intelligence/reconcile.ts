/**
 * Deal-snapshot reconciliation: the bridge between stored market observations and the deal intelligence snapshot
 * (`deals.reason.priceIntelligence`) that Stage 12 reads.
 *
 * Before this existed a snapshot was only ever written by the Shopee verification pipeline at deal-write time, so (a)
 * observations stored later by a Market Intelligence refresh never reached an existing deal, (b) deals created before
 * Stage 11 never got one, and (c) non-Shopee deals had no path at all.
 *
 * This reuses the EXACT existing logic — selectUsableStoredObservations (variant + quality filtering) and
 * evaluatePriceIntelligence (history stats + market stats + fuseEvidence + buildSnapshot), the same function the
 * Shopee path calls. It adds only the selection of WHICH stored observations belong to a deal, and a conditional write.
 *
 * Safety:
 *   - database only: no retailer, Tavily, Apify or DeepSeek call;
 *   - only ACTIVE deals; status, score, prices and expiry are never changed (nothing is activated or created);
 *   - an observation counts only if it is attributed to the deal's own canonical product AND its identity key matches the
 *     deal's listing/product identity (anything else -> no fusion);
 *   - narrowed in the DATABASE, not in JavaScript: recent-evidence products -> their active deals (maintenance: only those
 *     with no snapshot) -> their observations, each with a hard LIMIT (at most 4 deals x 60 observations, 1-2 fused);
 *   - a seller's own original price is passed through as the existing weak, non-independent signal only;
 *   - idempotent: a deal whose snapshot is newer than every matching observation is left untouched;
 *   - bounded: 2 fused deals per maintenance invocation, 1 inline; one history read and one write per fused deal.
 *   - NOT reachable from the cron entry statically — callers load it with a dynamic import (see reconcile-isolation.test.ts).
 */

import "server-only";

import { identityTextFor } from "./identity-text";
import { buildQueryKey } from "./query-key";
import { evaluatePriceIntelligence } from "./pipeline";
import { readSnapshot } from "./snapshot";
import type { ReconcilableDeal } from "./reconcile-repository";
import type { StoredObservation } from "./repository";
import { selectUsableStoredObservations } from "./cached-observations";

/** Hard database limits. Small on purpose: Cloudflare Free CPU is the binding constraint, not the request count. */
export const RECONCILE_CANDIDATE_PRODUCTS = 6;
export const RECONCILE_DEAL_FETCH = 4;
export const RECONCILE_OBSERVATION_FETCH = 60;
/** Deals actually fused (history read + write) per invocation. */
export const RECONCILE_MAINTENANCE_BATCH = 2;
export const RECONCILE_INLINE_BATCH = 1;
/** Worst case: candidate products(1) + deals(1) + observations(1) + history & write per fused deal. */
export const RECONCILE_MAINTENANCE_COST = 3 + 2 * RECONCILE_MAINTENANCE_BATCH;
/** Inline: deals(1) + observations(1) + history & write for the single deal. */
export const RECONCILE_INLINE_COST = 2 + 2 * RECONCILE_INLINE_BATCH;

export type ReconcileSkip = "no_identity" | "no_observations" | "ambiguous_product" | "unchanged" | "no_market_evidence" | "history_unavailable" | "write_conflict" | "write_error";

export interface ReconcileResult {
  status: "ok" | "unavailable";
  scanned: number;
  /** Deals whose identity matched at least one stored observation. */
  matched: number;
  updated: number;
  skipped: Partial<Record<ReconcileSkip, number>>;
}

type Repo = {
  loadRecentlyObservedProductIds: (now: Date, limit: number) => Promise<string[] | null>;
  loadReconcilableDeals: (options: { limit: number; productIds: readonly string[]; missingSnapshotOnly?: boolean }) => Promise<ReconcilableDeal[] | null>;
  loadObservationsForProducts: (productIds: readonly string[], now: Date, limit: number) => Promise<StoredObservation[] | null>;
  writeDealSnapshot: (deal: Pick<ReconcilableDeal, "dealId" | "updatedAt" | "reason">, snapshot: NonNullable<ReturnType<typeof readSnapshot>>) => Promise<"written" | "conflict" | "error">;
  loadListingPricePoints: (listingId: string) => Promise<import("./types").PricePoint[] | null>;
};

export interface ReconcileOptions {
  now?: Date;
  /**
   * Inline mode: reconcile only this canonical product (the bridge right after a refresh wrote its observations).
   * Omitted = maintenance mode: products come from recent observations, and only deals with NO snapshot are loaded.
   */
  productId?: string;
  batch?: number;
  repo?: Repo;
}

async function defaultRepo(): Promise<Repo> {
  const [reconcileRepo, repo] = await Promise.all([import("./reconcile-repository"), import("./repository")]);

  return {
    loadRecentlyObservedProductIds: reconcileRepo.loadRecentlyObservedProductIds,
    loadReconcilableDeals: reconcileRepo.loadReconcilableDeals,
    loadObservationsForProducts: reconcileRepo.loadObservationsForProducts,
    writeDealSnapshot: reconcileRepo.writeDealSnapshot,
    loadListingPricePoints: repo.loadListingPricePoints,
  };
}

/** The identity keys that name a deal's product: its listing title and its canonical product name (+brand). */
export function dealQueryKeys(deal: Pick<ReconcilableDeal, "listingTitle" | "productName" | "productBrand">, extract: (text: string) => Parameters<typeof buildQueryKey>[0]): string[] {
  const keys = [buildQueryKey(extract(deal.listingTitle)), buildQueryKey(extract(identityTextFor({ name: deal.productName, brand: deal.productBrand })))];

  return [...new Set(keys.filter((key): key is string => key !== null))];
}

export async function reconcileDealSnapshots(options: ReconcileOptions = {}): Promise<ReconcileResult> {
  const now = options.now ?? new Date();
  const batch = options.batch ?? (options.productId ? RECONCILE_INLINE_BATCH : RECONCILE_MAINTENANCE_BATCH);
  const repo = options.repo ?? (await defaultRepo());
  const result: ReconcileResult = { status: "ok", scanned: 0, matched: 0, updated: 0, skipped: {} };
  const skip = (reason: ReconcileSkip) => {
    result.skipped[reason] = (result.skipped[reason] ?? 0) + 1;
  };

  // Narrow in the database, never in JavaScript: first WHICH products have fresh evidence, then only THEIR active deals
  // (maintenance: only those still lacking a snapshot), each with a hard LIMIT.
  const productIds = options.productId ? [options.productId] : await repo.loadRecentlyObservedProductIds(now, RECONCILE_CANDIDATE_PRODUCTS * 4);

  if (!productIds) return { ...result, status: "unavailable" };
  if (productIds.length === 0) return result;

  const deals = await repo.loadReconcilableDeals({ limit: options.productId ? RECONCILE_INLINE_BATCH : RECONCILE_DEAL_FETCH, productIds: productIds.slice(0, RECONCILE_CANDIDATE_PRODUCTS), missingSnapshotOnly: !options.productId });

  if (!deals) return { ...result, status: "unavailable" };

  result.scanned = deals.length;

  if (deals.length === 0) return result;

  const stored = await repo.loadObservationsForProducts([...new Set(deals.map((deal) => deal.productId))], now, RECONCILE_OBSERVATION_FETCH);

  if (!stored) return { ...result, status: "unavailable" };

  const { extractShopeeProductIdentity } = await import("@/shopee/product-identity");
  const extract = (text: string) => extractShopeeProductIdentity(text);

  let processed = 0;

  for (const deal of deals) {
    const keys = dealQueryKeys(deal, extract);

    if (keys.length === 0) {
      skip("no_identity");
      continue;
    }

    // Bounded: at most RECONCILE_DEAL_FETCH deals x RECONCILE_OBSERVATION_FETCH observations. Evidence attributed to a
    // different product (or to none) is never this deal's evidence.
    const sameProduct = stored.filter((observation) => observation.productId === deal.productId);
    const own = sameProduct.filter((observation) => keys.includes(observation.queryKey));

    if (sameProduct.length === 0) {
      skip("no_observations");
      continue;
    }

    if (own.length === 0) {
      skip("ambiguous_product");
      continue;
    }

    result.matched += 1;

    const existing = readSnapshot(deal.reason);
    const newestObservation = Math.max(...own.map((observation) => Date.parse(observation.observedAt)));

    if (existing && Date.parse(existing.computedAt) >= newestObservation) {
      skip("unchanged");
      continue;
    }

    const usable = selectUsableStoredObservations(own, { brand: null, model: null, shopeeTitle: deal.listingTitle }, now);

    if (usable.length === 0) {
      skip("no_market_evidence");
      continue;
    }

    if (processed >= batch) continue; // bounded: the rest wait for the next run

    processed += 1;

    let historyUnavailable = false;
    const evaluation = await evaluatePriceIntelligence({
      currentPrice: deal.currentPrice,
      shopeeTitle: deal.listingTitle,
      sellerOriginalPrice: deal.sellerOriginalPrice,
      marketObservations: usable,
      now,
      loadHistoryPoints: async () => {
        const points = await repo.loadListingPricePoints(deal.listingId);

        if (points === null) historyUnavailable = true;

        return points;
      },
    });

    // "History unavailable" is no information, not a verdict: do not persist a snapshot computed without it.
    if (historyUnavailable) {
      skip("history_unavailable");
      continue;
    }

    // Only persist a snapshot that actually carries market evidence — that is what this bridge exists for.
    if (evaluation.snapshot.marketObservationCount === 0) {
      skip("no_market_evidence");
      continue;
    }

    const written = await repo.writeDealSnapshot(deal, evaluation.snapshot);

    if (written === "written") result.updated += 1;
    else skip(written === "conflict" ? "write_conflict" : "write_error");
  }

  console.log(`[intelligence] reconcile scanned=${result.scanned} matched=${result.matched} updated=${result.updated}`);

  return result;
}
