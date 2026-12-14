import type { RisingRow } from "../affiliate/intelligence";
import { assessConfidence } from "../policies/confidence";
import type { LearningSignal, SignalEntity, SignalType } from "../types";

export interface InterestConfig {
  kind: SignalEntity["kind"];
  rising: SignalType;
  declining?: SignalType;
  area: string;
}

/** Rising / declining CLICK interest from a 7-day vs prior-7-day comparison per entity; insufficient samples emit nothing. */
export function interestSignals(rows: readonly RisingRow[], config: InterestConfig): LearningSignal[] {
  const out: LearningSignal[] = [];

  for (const row of rows) {
    const { comparison } = row;

    if (!comparison.sufficient) continue;

    const rising = comparison.direction === "rising";
    const declining = comparison.direction === "declining";

    if ((!rising && !declining) || (declining && !config.declining)) continue;

    const entities = config.kind === "product" ? row.distinctDays : row.distinctProducts;
    const confidence = assessConfidence({
      sample: comparison.recent + comparison.prior,
      entities,
      distinctDays: row.distinctDays,
      consistency: 1,
      recentShare: comparison.recent / (comparison.recent + comparison.prior),
    });

    if (confidence === "INSUFFICIENT_DATA") continue;

    const type = rising ? config.rising : (config.declining as SignalType);

    out.push({
      kind: "OBSERVATION",
      id: `${type}:${row.key}`,
      type,
      entity: { kind: config.kind, key: row.key, label: row.label },
      confidence,
      evidence: { window: "7 days vs the prior 7 days (affiliate clicks)", sampleSize: comparison.recent + comparison.prior, entities, distinctDays: row.distinctDays, metrics: { recent7d: comparison.recent, prior7d: comparison.prior, pctChange: comparison.pctChange } },
      statement: `Click interest in ${config.area} "${row.label}" is ${rising ? "rising" : "declining"}: ${comparison.recent} clicks in the last 7 days vs ${comparison.prior} in the 7 days before (${(comparison.pctChange ?? 0) > 0 ? "+" : ""}${comparison.pctChange}%). Clicks only; this says nothing about purchases.`,
    });
  }

  return out;
}
