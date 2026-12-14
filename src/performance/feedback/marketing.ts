/**
 * READ-ONLY feedback foundation for Stage 12 (applied, if ever, by Stage 15). It never touches the minimum marketing
 * score, eligibility, scheduling, fatigue rules or publishing behaviour — it only describes what the click evidence
 * is associated with.
 */

import type { LearningSignal, MarketingPerformanceSignal } from "../types";

export interface MarketingFeedbackProvider {
  readonly readOnly: true;
  getSignals(signals: readonly LearningSignal[]): MarketingPerformanceSignal[];
}

export function marketingFeedback(signals: readonly LearningSignal[]): MarketingPerformanceSignal[] {
  const out: MarketingPerformanceSignal[] = [];

  for (const signal of signals) {
    const kind = signal.entity.kind;

    if (!["platform", "angle", "variant", "category", "time_window"].includes(kind) || signal.confidence === "INSUFFICIENT_DATA" || signal.type === "INSUFFICIENT_DATA") continue;

    const adjustment: MarketingPerformanceSignal["suggestedAdjustment"] =
      signal.type === "ANGLE_UNDERPERFORMS" || signal.type === "CATEGORY_DECLINING" ? "deprioritise" : ["ANGLE_OUTPERFORMS", "PLATFORM_OUTPERFORMS", "VARIANT_OUTPERFORMS", "TIME_WINDOW_OUTPERFORMS", "CATEGORY_RISING"].includes(signal.type) ? "prefer" : "none";

    out.push({
      readOnly: true,
      platform: kind === "platform" ? signal.entity.key : null,
      angle: kind === "angle" ? signal.entity.key : null,
      variant: kind === "variant" ? signal.entity.key : null,
      category: kind === "category" ? signal.entity.label : null,
      suggestedAdjustment: adjustment,
      confidence: signal.confidence,
      evidenceWindow: signal.evidence.window,
      sampleSize: signal.evidence.sampleSize,
      reason: signal.statement,
    });
  }

  return out;
}

export const marketingFeedbackProvider: MarketingFeedbackProvider = { readOnly: true, getSignals: marketingFeedback };
