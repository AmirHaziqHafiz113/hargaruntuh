/**
 * Glue between the Shopee verification pipeline and the deterministic intelligence core: converts the market
 * observations the (cached + live) benchmark accepted, loads the listing's history, runs the pure stats/fusion, and
 * returns the fused evidence plus its persistable snapshot.
 *
 * History unavailable (outage, or not loaded) is `null` — "no information" — never a negative; a freshly created
 * listing passes `knownNew` and is treated as having a single snapshot without spending a request.
 */

import type { MarketPriceObservation } from "@/shopee/market/types";

import { computeHistoryStats } from "./history";
import { fuseEvidence } from "./fusion";
import { computeMarketStats } from "./market-stats";
import { buildSnapshot, type PriceIntelligenceSnapshot } from "./snapshot";
import type { FusedEvidence, HistoryStats, MarketStats, ObservationInput, PricePoint, VariantVerdict } from "./types";
import { compareVariants } from "./variant";

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export function toObservationInputs(observations: readonly MarketPriceObservation[], shopeeTitle: string | null): Array<ObservationInput & { variantVerdict: VariantVerdict }> {
  return observations.map((observation) => {
    const variantVerdict = compareVariants(shopeeTitle, observation.productTitle, observation.identityConfidence);

    return {
      merchantName: observation.merchantName,
      hostname: hostnameOf(observation.url),
      sourceType: observation.sourceType,
      productTitle: observation.productTitle,
      price: observation.price,
      url: observation.url,
      availability: observation.availability,
      identityConfidence: observation.identityConfidence,
      variantSafety: variantVerdict === "mismatched_variant" ? "ambiguous_variant" : variantVerdict,
      variantVerdict,
      observedAt: observation.observedAt,
      isOfficialRrp: observation.sourceType === "OFFICIAL_MY_RRP",
    };
  });
}

export interface EvaluateIntelligenceInput {
  currentPrice: number;
  shopeeTitle: string | null;
  sellerOriginalPrice: number | null;
  marketObservations: readonly MarketPriceObservation[];
  /** Resolves the listing's own price points; null = unavailable. Omit for "history not loaded". */
  loadHistoryPoints?: () => Promise<PricePoint[] | null>;
  now?: Date;
}

export interface IntelligenceResult {
  fused: FusedEvidence;
  history: HistoryStats | null;
  market: MarketStats;
  snapshot: PriceIntelligenceSnapshot;
}

export async function evaluatePriceIntelligence(input: EvaluateIntelligenceInput): Promise<IntelligenceResult> {
  const now = input.now ?? new Date();
  let points: PricePoint[] | null = null;

  if (input.loadHistoryPoints) {
    try {
      points = await input.loadHistoryPoints();
    } catch {
      points = null; // outage: no information, never a verdict
    }
  }

  const history = points ? computeHistoryStats(points, input.currentPrice, now) : null;
  const market = computeMarketStats(toObservationInputs(input.marketObservations, input.shopeeTitle), now);
  const fused = fuseEvidence({ currentPrice: input.currentPrice, history, market, sellerOriginalPrice: input.sellerOriginalPrice });

  return { fused, history, market, snapshot: buildSnapshot(fused, history, market, now) };
}
