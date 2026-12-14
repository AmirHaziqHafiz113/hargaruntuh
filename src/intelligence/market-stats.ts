/**
 * Robust market statistics from qualified observations. Median (not mean), outliers excluded, one retailer never
 * HIGH. Only HIGH/MEDIUM-quality observations count toward the reference; LOW ones are kept as `informational`.
 * Official RRP is reported separately (an RRP is not a normal selling price) and never enters the retail median.
 */

import { MARKET } from "./config";
import { median } from "./history";
import type { Confidence, MarketStats, ObservationInput, QualifiedObservation, RejectedObservation, VariantVerdict } from "./types";
import { qualifyObservations } from "./observation-policy";

function excludeOutliers<T extends { price: number }>(items: T[]): { kept: T[]; dropped: T[] } {
  if (items.length < 3) {
    return { kept: items, dropped: [] };
  }

  const preliminary = median(items.map((item) => item.price));
  const kept = items.filter((item) => item.price <= preliminary * MARKET.OUTLIER_RATIO && item.price >= preliminary / MARKET.OUTLIER_RATIO);

  return kept.length > 0 ? { kept, dropped: items.filter((item) => !kept.includes(item)) } : { kept: items, dropped: [] };
}

export function classifyMarketConfidence(retailerCount: number, high: number): Confidence {
  if (retailerCount === 0) return "INSUFFICIENT";
  // Every counting observation is already HIGH/MEDIUM quality, so three independent credible retailers are HIGH;
  // two are HIGH only when both are top-tier (authorised/official + exact identity).
  if (retailerCount >= MARKET.HIGH_MIN_RETAILERS || (retailerCount >= MARKET.MEDIUM_MIN_RETAILERS && high >= 2)) return "HIGH";
  if (retailerCount >= MARKET.MEDIUM_MIN_RETAILERS) return "MEDIUM";

  return "LOW"; // one independent retailer: recorded and exposed, never HIGH
}

export function computeMarketStats(inputs: ReadonlyArray<ObservationInput & { variantVerdict?: VariantVerdict }>, now: Date): MarketStats {
  const { qualified, rejected } = qualifyObservations(inputs, now);
  const rrps = qualified.filter((observation) => observation.isOfficialRrp || observation.sourceType === "OFFICIAL_MY_RRP");
  const retail = qualified.filter((observation) => !rrps.includes(observation));
  const counting = retail.filter((observation) => observation.quality !== "LOW");
  const informational: QualifiedObservation[] = retail.filter((observation) => observation.quality === "LOW");
  const { kept, dropped } = excludeOutliers(counting);
  const droppedRejections: RejectedObservation[] = dropped.map((observation) => ({
    url: observation.url,
    hostname: observation.hostname,
    price: observation.price,
    reasons: ["price is an outlier against the other retailers"],
  }));

  // Official RRP: only a fresh, non-LOW one counts.
  const usableRrps = rrps.filter((observation) => observation.quality !== "LOW");
  const officialRrp = usableRrps.length > 0 ? median(usableRrps.map((observation) => observation.price)) : null;

  const retailerCount = new Set(kept.map((observation) => observation.hostname)).size;
  const qualityCounts = { HIGH: 0, MEDIUM: 0, LOW: informational.length };

  for (const observation of kept) {
    qualityCounts[observation.quality] += 1;
  }

  const ages = kept.map((observation) => observation.ageDays);

  return {
    median: kept.length > 0 ? median(kept.map((observation) => observation.price)) : null,
    low: kept.length > 0 ? Math.min(...kept.map((observation) => observation.price)) : null,
    high: kept.length > 0 ? Math.max(...kept.map((observation) => observation.price)) : null,
    observationCount: kept.length,
    retailerCount,
    newestAgeDays: ages.length > 0 ? Math.min(...ages) : null,
    oldestAgeDays: ages.length > 0 ? Math.max(...ages) : null,
    qualityCounts,
    confidence: classifyMarketConfidence(retailerCount, qualityCounts.HIGH),
    officialRrp,
    officialRrpUrl: usableRrps[0]?.url ?? null,
    accepted: [...kept, ...usableRrps],
    rejected: [...rejected, ...droppedRejections],
    informational,
  };
}
