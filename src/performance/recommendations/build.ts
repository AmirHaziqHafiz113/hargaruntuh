/**
 * Recommendations are built FROM signals and are kept apart from observations. Every recommendation carries its reason,
 * evidence window, sample size, confidence and affected entity — and `autoAllowed` is the literal `false`: Stage 13
 * never applies anything (autonomous changes are Stage 15).
 */

import type { LearningSignal, Recommendation, SignalType } from "../types";

interface Template {
  action: (signal: LearningSignal) => string;
}

const label = (signal: LearningSignal): string => signal.entity.label;

const TEMPLATES: Record<SignalType, Template> = {
  ANGLE_OUTPERFORMS: { action: (s) => `Consider testing the ${label(s)} angle more often and compare again as more posts mature.` },
  ANGLE_UNDERPERFORMS: { action: (s) => `Consider testing the ${label(s)} angle less often, or reviewing its wording, until more evidence accumulates.` },
  PLATFORM_OUTPERFORMS: { action: (s) => `Consider weighting the ${label(s)} channel more in manual scheduling decisions; do not change platform allocation on this alone.` },
  VARIANT_OUTPERFORMS: { action: (s) => `Consider reusing the wording style of variant ${label(s)} in manual edits.` },
  TIME_WINDOW_OUTPERFORMS: { action: (s) => `Consider trying more posts in the ${label(s)} window and re-check.` },
  CATEGORY_RISING: { action: (s) => `Consider prioritising the ${label(s)} category in discovery and marketing review.` },
  CATEGORY_DECLINING: { action: (s) => `Consider whether the ${label(s)} category still deserves its current share of attention.` },
  PRODUCT_INTEREST_RISING: { action: (s) => `Consider refreshing prices and evidence for "${label(s)}" and checking whether it deserves a deal or a post.` },
  PRODUCT_INTEREST_DECLINING: { action: (s) => `No action needed for "${label(s)}"; avoid re-promoting it until interest recovers.` },
  MERCHANT_INTEREST_RISING: { action: (s) => `Consider checking ${label(s)} for more deals to verify.` },
  FATIGUE_SIGNAL: { action: () => "Consider spacing repeat posts of the same product further apart (Stage 12 already applies cooldowns)." },
  DISCOVERY_TARGET_HIGH_INTEREST: { action: (s) => `Consider searching the "${label(s)}" discovery target more often.` },
  DISCOVERY_TARGET_LOW_INTEREST: { action: (s) => `Consider searching the "${label(s)}" discovery target less often, or revising its keyword.` },
  INSUFFICIENT_DATA: { action: (s) => `Insufficient evidence to change anything about ${label(s)}. Avoid concluding from the current sample.` },
};

export function buildRecommendations(signals: readonly LearningSignal[]): Recommendation[] {
  return signals.map((signal) => ({
    kind: "RECOMMENDATION" as const,
    id: `rec:${signal.id}`,
    signalType: signal.type,
    entity: signal.entity,
    suggestedAction: TEMPLATES[signal.type].action(signal),
    reason: signal.statement,
    evidence: signal.evidence,
    confidence: signal.confidence,
    autoAllowed: false as const,
  }));
}
