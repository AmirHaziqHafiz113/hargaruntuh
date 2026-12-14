/**
 * READ-ONLY feedback foundation for Stage 10 (applied, if ever, by Stage 15). It derives advisory suggestions from
 * Stage 13 signals and returns plain data. It does not import Stage 10, does not write anywhere and nothing in the
 * discovery planner calls it.
 */

import { DISCOVERY } from "../policies/thresholds";
import type { ConfidenceLevel, DiscoveryPerformanceSignal, LearningSignal } from "../types";

export interface DiscoveryFeedbackProvider {
  readonly readOnly: true;
  getSignals(signals: readonly LearningSignal[]): DiscoveryPerformanceSignal[];
}

const points = (confidence: ConfidenceLevel): number => (confidence === "EARLY_SIGNAL" ? DISCOVERY.ADJUSTMENT.EARLY_SIGNAL : confidence === "MODERATE_SIGNAL" ? DISCOVERY.ADJUSTMENT.MODERATE_SIGNAL : confidence === "STRONG_SIGNAL" ? DISCOVERY.ADJUSTMENT.STRONG_SIGNAL : 0);

export function discoveryFeedback(signals: readonly LearningSignal[]): DiscoveryPerformanceSignal[] {
  const out: DiscoveryPerformanceSignal[] = [];

  for (const signal of signals) {
    const sign = signal.type === "DISCOVERY_TARGET_HIGH_INTEREST" || signal.type === "CATEGORY_RISING" ? 1 : signal.type === "DISCOVERY_TARGET_LOW_INTEREST" || signal.type === "CATEGORY_DECLINING" ? -1 : 0;

    if (sign === 0 || signal.confidence === "INSUFFICIENT_DATA") continue;

    const isTarget = signal.entity.kind === "discovery_target";

    out.push({
      readOnly: true,
      target: isTarget ? signal.entity.label : null,
      category: isTarget ? null : signal.entity.label,
      scoreAdjustmentSuggestion: sign * points(signal.confidence),
      confidence: signal.confidence,
      evidenceWindow: signal.evidence.window,
      sampleSize: signal.evidence.sampleSize,
      reason: signal.statement,
    });
  }

  return out;
}

export const discoveryFeedbackProvider: DiscoveryFeedbackProvider = { readOnly: true, getSignals: discoveryFeedback };
