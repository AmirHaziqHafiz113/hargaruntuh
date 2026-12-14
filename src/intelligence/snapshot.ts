/**
 * The compact, persisted form of a fused evidence result — stored on the deal (`deals.reason.priceIntelligence`) so
 * the public product page and admin can explain a deal without recomputing history, and so we can answer afterwards
 * "what reference was used, why, and how safe was it". Deterministic facts only: no model text, no secrets.
 */

import { explainFusedEvidence, type PriceExplanation } from "./explain";
import type { FusedEvidence, HistoryStats, MarketStats } from "./types";

export const PRICE_INTELLIGENCE_VERSION = 1;

export interface PriceIntelligenceSnapshot {
  version: 1;
  computedAt: string;
  referencePrice: number | null;
  referenceSource: FusedEvidence["referenceSource"];
  confidence: FusedEvidence["confidence"];
  dealConfidence: FusedEvidence["dealConfidence"];
  safeForAutomatedActivation: boolean;
  unsafeReasons: string[];
  currentPrice: number;
  discountVsReferencePct: number | null;
  historicalPosition: FusedEvidence["historicalPosition"];
  marketPosition: FusedEvidence["marketPosition"];
  marketMedian: number | null;
  marketLow: number | null;
  marketRetailerCount: number;
  marketObservationCount: number;
  newestObservationAgeDays: number | null;
  median30d: number | null;
  median60d: number | null;
  median90d: number | null;
  historicalLow90d: number | null;
  officialRrp: number | null;
  history: { quality: HistoryStats["quality"]; sampleCount: number; distinctDays: number; spanDays: number } | null;
  contributing: FusedEvidence["contributing"];
  ignored: FusedEvidence["ignored"];
  rejectedObservations: number;
  reasons: string[];
  explanation: PriceExplanation;
}

export function buildSnapshot(fused: FusedEvidence, history: HistoryStats | null, market: MarketStats | null, now: Date): PriceIntelligenceSnapshot {
  return {
    version: PRICE_INTELLIGENCE_VERSION,
    computedAt: now.toISOString(),
    referencePrice: fused.referencePrice,
    referenceSource: fused.referenceSource,
    confidence: fused.confidence,
    dealConfidence: fused.dealConfidence,
    safeForAutomatedActivation: fused.safeForAutomatedActivation,
    unsafeReasons: fused.unsafeReasons,
    currentPrice: fused.currentPrice,
    discountVsReferencePct: fused.discountVsReferencePct,
    historicalPosition: fused.historicalPosition,
    marketPosition: fused.marketPosition,
    marketMedian: fused.marketMedian,
    marketLow: market?.low ?? null,
    marketRetailerCount: fused.marketRetailerCount,
    marketObservationCount: market?.observationCount ?? 0,
    newestObservationAgeDays: market?.newestAgeDays ?? null,
    median30d: fused.median30d,
    median60d: fused.median60d,
    median90d: fused.median90d,
    historicalLow90d: fused.historicalLow90d,
    officialRrp: fused.officialRrp,
    history: history ? { quality: history.quality, sampleCount: history.sampleCount, distinctDays: history.distinctDays, spanDays: history.spanDays } : null,
    contributing: fused.contributing,
    ignored: fused.ignored,
    rejectedObservations: market?.rejected.length ?? 0,
    reasons: fused.reasons,
    explanation: explainFusedEvidence(fused),
  };
}

/** Reads a snapshot back from a deal's `reason` jsonb defensively (older deals have none). */
export function readSnapshot(reason: unknown): PriceIntelligenceSnapshot | null {
  if (reason === null || typeof reason !== "object") return null;

  const raw = (reason as Record<string, unknown>).priceIntelligence;

  if (raw === null || typeof raw !== "object") return null;

  const candidate = raw as Partial<PriceIntelligenceSnapshot>;

  return candidate.version === PRICE_INTELLIGENCE_VERSION && typeof candidate.currentPrice === "number" && candidate.explanation ? (candidate as PriceIntelligenceSnapshot) : null;
}
