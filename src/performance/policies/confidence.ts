import { CONFIDENCE } from "./thresholds";
import type { ConfidenceLevel } from "../types";

export interface ConfidenceInput {
  /** Clicks (or the number of observations) the signal rests on. */
  sample: number;
  /** Distinct posts / products / selections behind the sample. */
  entities: number;
  distinctDays: number;
  /** Share (0..1) of the entities that point the same way as the group. 1 when not applicable. */
  consistency: number;
  /** Share (0..1) of the sample that falls in the most recent 14 days. */
  recentShare: number;
}

/** Deterministic confidence. The thresholds are in policies/thresholds.ts and shown on the admin page. */
export function assessConfidence(input: ConfidenceInput): ConfidenceLevel {
  const { EARLY, MODERATE, STRONG } = CONFIDENCE;

  if (input.sample < EARLY.minSample || input.entities < EARLY.minEntities || input.distinctDays < EARLY.minDays) return "INSUFFICIENT_DATA";

  if (input.sample >= STRONG.minSample && input.entities >= STRONG.minEntities && input.distinctDays >= STRONG.minDays && input.consistency >= STRONG.minConsistency && input.recentShare >= STRONG.minRecentShare) {
    return "STRONG_SIGNAL";
  }

  if (input.sample >= MODERATE.minSample && input.entities >= MODERATE.minEntities && input.distinctDays >= MODERATE.minDays && input.consistency >= MODERATE.minConsistency) return "MODERATE_SIGNAL";

  return "EARLY_SIGNAL";
}

const RANK: Record<ConfidenceLevel, number> = { INSUFFICIENT_DATA: 0, EARLY_SIGNAL: 1, MODERATE_SIGNAL: 2, STRONG_SIGNAL: 3 };

export const confidenceRank = (level: ConfidenceLevel): number => RANK[level];
