/**
 * Deterministic, human-readable explanations built ONLY from the fused evidence — never from model output, hidden
 * reasoning or internal budget/safety state. Used by the public product page and the admin inspector.
 *
 * No false claims: "90-day low" only when the position label says so (which already requires meaningful history),
 * and thin data is described as limited price history rather than hidden behind a confident sentence.
 */

import type { FusedEvidence } from "./types";

export interface PriceExplanation {
  /** Short bullet points: "Why this is a deal". */
  bullets: string[];
  /** Typical-price line, e.g. "RM199 now vs typical RM265–RM279". Null when no honest range exists. */
  typicalLine: string | null;
  confidenceLabel: string;
  /** Present when the history is thin — shown instead of silently omitting it. */
  limitedDataNote: string | null;
}

const rm = (value: number): string => `RM${Number.isInteger(value) ? value : value.toFixed(2)}`;

const CONFIDENCE_LABEL: Record<FusedEvidence["dealConfidence"], string> = {
  VERY_HIGH: "Very high",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
  INSUFFICIENT: "Not enough evidence",
};

export function explainFusedEvidence(fused: FusedEvidence): PriceExplanation {
  const bullets: string[] = [];
  const pct = fused.discountVsReferencePct;

  if (fused.safeForAutomatedActivation && pct !== null && pct > 0) {
    if (fused.referenceSource === "history") {
      bullets.push(`${Math.round(pct)}% below its typical price on Cheapskit`);
    } else if (fused.marketMedian !== null) {
      bullets.push(`${Math.round(((fused.marketMedian - fused.currentPrice) / fused.marketMedian) * 100)}% below the Malaysian market median`);
    } else {
      bullets.push(`${Math.round(pct)}% below the verified reference price`);
    }
  }

  switch (fused.historicalPosition) {
    case "new_historical_low":
      bullets.push("Lowest price Cheapskit has observed for this product");
      break;
    case "new_90d_low":
      bullets.push("Lowest price Cheapskit has observed in 90 days");
      break;
    case "near_90d_low":
      bullets.push("Close to its lowest price in the last 90 days");
      break;
    case "below_90d_median":
      bullets.push("Below its recent typical price");
      break;
    default:
      break;
  }

  if (fused.marketRetailerCount >= 2 && fused.marketMedian !== null) {
    bullets.push(`Verified against ${fused.marketRetailerCount} independent retailers`);
  }

  const typicals = [fused.median90d, fused.marketMedian].filter((value): value is number => value !== null);
  const typicalLine =
    typicals.length > 0 && fused.safeForAutomatedActivation
      ? typicals.length === 2 && typicals[0] !== typicals[1]
        ? `${rm(fused.currentPrice)} now vs typical ${rm(Math.min(...typicals))}–${rm(Math.max(...typicals))}`
        : `${rm(fused.currentPrice)} now vs typical ${rm(typicals[0])}`
      : null;

  const limitedDataNote =
    fused.historyQuality === "insufficient" || fused.historyQuality === "limited"
      ? "Limited price history"
      : fused.historyQuality === "stale"
        ? "Price history is out of date"
        : null;

  return { bullets, typicalLine, confidenceLabel: CONFIDENCE_LABEL[fused.dealConfidence], limitedDataNote };
}

/** Operator-facing, plain-language summary for the admin inspector. */
export function describeSafety(fused: FusedEvidence): string {
  return fused.safeForAutomatedActivation
    ? `Safe for automated activation (${fused.dealConfidence.toLowerCase().replace("_", " ")} confidence, reference ${fused.referencePrice !== null ? rm(fused.referencePrice) : "n/a"} from ${fused.referenceSource.replace(/_/g, " ")}).`
    : `Not safe for automated activation: ${fused.unsafeReasons.join(" ") || "evidence insufficient."}`;
}
