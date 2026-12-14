/**
 * Admin inspector: everything Price & Market Intelligence knows about ONE listing, computed live and deterministically
 * from existing price_history + stored observations (no retailer or AI call). Behind requireAdmin() at the page.
 * Never throws: unavailable data is reported as such, never as a verdict.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { computeHistoryStats } from "./history";
import { fuseEvidence } from "./fusion";
import { computeMarketStats } from "./market-stats";
import { chooseBestHistory, buildProductHistory } from "./product-history";
import { buildQueryKey } from "./query-key";
import { describeSafety, explainFusedEvidence } from "./explain";
import { classifyObservation } from "./observation-policy";
import { compareVariants } from "./variant";
import { loadListingPricePoints, loadObservationsByKey, loadProductListingHistories } from "./repository";
import type { FusedEvidence, HistoryStats, MarketStats, ObservationInput } from "./types";

export interface InspectedObservation {
  merchantName: string;
  hostname: string;
  price: number;
  url: string;
  sourceType: string;
  ageDays: number;
  identityConfidence: string;
  variantSafety: string;
  quality: string | null;
  verdict: "accepted" | "context_only" | "rejected";
  reasons: string[];
}

export type ListingInspection =
  | { status: "unavailable" | "not_found" }
  | {
      status: "ok";
      listingId: string;
      title: string;
      currentPrice: number;
      sellerOriginalPrice: number | null;
      queryKey: string | null;
      listingHistory: HistoryStats | null;
      productHistory: HistoryStats | null;
      historyScope: "listing" | "product" | "none";
      excludedSiblings: number;
      market: MarketStats;
      observations: InspectedObservation[];
      fused: FusedEvidence;
      safetySummary: string;
      explanation: ReturnType<typeof explainFusedEvidence>;
    };

export async function inspectListing(listingId: string, now: Date = new Date()): Promise<ListingInspection> {
  try {
    const { data, error } = await supabaseAdmin.from("listings").select("id, product_id, title, current_price, original_price").eq("id", listingId).maybeSingle();

    if (error) return { status: "unavailable" };
    if (!data) return { status: "not_found" };

    const row = data as { id: string; product_id: string; title: string; current_price: number | string; original_price: number | string | null };
    const currentPrice = Number(row.current_price);
    const { extractShopeeProductIdentity } = await import("@/shopee/product-identity");
    const identity = extractShopeeProductIdentity(row.title);
    const queryKey = buildQueryKey(identity);

    const [points, siblings, stored] = await Promise.all([loadListingPricePoints(row.id), loadProductListingHistories(row.product_id), queryKey ? loadObservationsByKey(queryKey, now) : Promise.resolve([])]);

    const listingHistory = points ? computeHistoryStats(points, currentPrice, now) : null;
    const product = siblings ? buildProductHistory(row.id, row.title, siblings.map((sibling) => ({ listingId: sibling.listingId, title: sibling.title, points: sibling.points })), currentPrice, now) : null;
    const best = chooseBestHistory(listingHistory, product?.stats ?? null);

    const inputs = (stored ?? []).map((observation) => ({ ...observation, variantVerdict: compareVariants(row.title, observation.productTitle, observation.identityConfidence) }));
    const market = computeMarketStats(inputs, now);
    const accepted = new Set(market.accepted.map((observation) => observation.url));
    const informational = new Set(market.informational.map((observation) => observation.url));
    const rejectedReasons = new Map(market.rejected.map((rejection) => [rejection.url, rejection.reasons]));

    const observations: InspectedObservation[] = inputs.map((input: ObservationInput & { variantVerdict: string }) => {
      const classified = classifyObservation(input, now);

      return {
        merchantName: input.merchantName,
        hostname: input.hostname,
        price: input.price,
        url: input.url,
        sourceType: input.sourceType,
        ageDays: Math.round(((now.getTime() - Date.parse(input.observedAt)) / 86_400_000) * 10) / 10,
        identityConfidence: input.identityConfidence,
        variantSafety: input.variantVerdict,
        quality: "quality" in classified ? classified.quality : null,
        verdict: accepted.has(input.url) ? "accepted" : informational.has(input.url) ? "context_only" : "rejected",
        reasons: rejectedReasons.get(input.url) ?? ("rejected" in classified ? classified.rejected : []),
      };
    });

    const fused = fuseEvidence({ currentPrice, history: best.stats, market, sellerOriginalPrice: row.original_price === null ? null : Number(row.original_price) });

    return {
      status: "ok",
      listingId: row.id,
      title: row.title,
      currentPrice,
      sellerOriginalPrice: row.original_price === null ? null : Number(row.original_price),
      queryKey,
      listingHistory,
      productHistory: product?.stats ?? null,
      historyScope: best.scope,
      excludedSiblings: product?.excluded.length ?? 0,
      market,
      observations,
      fused,
      safetySummary: describeSafety(fused),
      explanation: explainFusedEvidence(fused),
    };
  } catch (error) {
    console.warn("[intelligence] inspection failed:", error instanceof Error ? error.message : "unknown error");

    return { status: "unavailable" };
  }
}
