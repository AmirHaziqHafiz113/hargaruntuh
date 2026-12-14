/**
 * Stage 13 proof checklist, derived from the computed report. A row is PASS only when real data proves it; when
 * production simply has not produced the data yet it is WAITING or INSUFFICIENT_DATA — never a fabricated PASS.
 */

import { confidenceRank } from "../policies/confidence";
import type { AttributedClick, DiscoveryPerformanceSignal, LearningSignal, MarketingPerformanceSignal, ProofState, ReadinessStatus, Recommendation } from "../types";
import type { FunnelStage } from "../funnel/funnel";
import type { GroupPerformance } from "../marketing/posts";
import { GROUPS } from "../policies/thresholds";

export interface ProofRow {
  label: string;
  state: ProofState;
  detail: string;
}

export interface ProofInput {
  loaded: boolean;
  attributed: readonly AttributedClick[];
  clicks90: number | null;
  funnel: readonly FunnelStage[];
  publishedPosts: number;
  maturedPosts: number;
  platformGroups: readonly GroupPerformance[];
  angleGroups: readonly GroupPerformance[];
  categoriesEvaluated: number;
  signals: readonly LearningSignal[];
  recommendations: readonly Recommendation[];
  discoveryFeedback: readonly DiscoveryPerformanceSignal[];
  marketingFeedback: readonly MarketingPerformanceSignal[];
  consumedSelections: number;
  readiness: ReadinessStatus;
}

const readyGroups = (groups: readonly GroupPerformance[]): number => groups.filter((g) => g.posts >= GROUPS.MIN_POSTS_PER_GROUP).length;

function learning(input: ProofInput, groups: readonly GroupPerformance[], types: readonly string[], noun: string): { state: ProofState; detail: string } {
  const emitted = input.signals.filter((signal) => types.includes(signal.type) && signal.confidence !== "INSUFFICIENT_DATA").length;

  if (emitted > 0) return { state: "PASS", detail: `${emitted} ${noun} signal(s) emitted at or above EARLY_SIGNAL.` };
  if (input.publishedPosts === 0) return { state: "WAITING", detail: "No post has been published yet, so there is nothing to learn from." };
  if (readyGroups(groups) >= 2) return { state: "PASS", detail: `${noun} groups were compared; none differs enough to report (a valid result).` };

  return { state: "INSUFFICIENT_DATA", detail: `${input.maturedPosts} matured published post(s); at least ${GROUPS.MIN_POSTS_PER_GROUP} per group across 2 groups are needed.` };
}

export function buildProof(input: ProofInput): ProofRow[] {
  if (!input.loaded) {
    return [{ label: "Data load", state: "FAIL", detail: "Performance data could not be loaded." }];
  }

  const full = input.attributed.filter((entry) => entry.quality === "FULL").length;
  const observedStages = input.funnel.filter((stage) => stage.support !== "UNSUPPORTED" && stage.count !== null).length;
  const meaningfulRecs = input.recommendations.filter((rec) => confidenceRank(rec.confidence) > 0).length;
  const clicks = input.clicks90 ?? input.attributed.length;

  return [
    { label: "Attribution graph", state: clicks === 0 ? "INSUFFICIENT_DATA" : full > 0 ? "PASS" : "WAITING", detail: clicks === 0 ? "No affiliate clicks yet." : full > 0 ? `${full} click(s) attribute fully (post → deal → product → listing → marketplace).` : "Clicks exist but none links all the way to a published post yet." },
    { label: "Funnel aggregation", state: observedStages >= 3 ? "PASS" : "INSUFFICIENT_DATA", detail: `${observedStages} of ${input.funnel.length} funnel stages are observable and counted.` },
    { label: "Affiliate clicks", state: clicks > 0 ? "PASS" : "WAITING", detail: clicks > 0 ? `${clicks} click(s) in the last 90 days.` : "No affiliate clicks recorded in the last 90 days." },
    { label: "Platform learning", ...learning(input, input.platformGroups, ["PLATFORM_OUTPERFORMS"], "platform") },
    { label: "Angle learning", ...learning(input, input.angleGroups, ["ANGLE_OUTPERFORMS", "ANGLE_UNDERPERFORMS"], "angle") },
    {
      label: "Category learning",
      state: input.categoriesEvaluated > 0 ? "PASS" : clicks === 0 ? "WAITING" : "INSUFFICIENT_DATA",
      detail: input.categoriesEvaluated > 0 ? `${input.categoriesEvaluated} categor${input.categoriesEvaluated === 1 ? "y has" : "ies have"} a sufficiently sampled 7-day comparison.` : "No category has enough clicks in both 7-day windows to compare.",
    },
    { label: "Confidence model", state: input.signals.length === 0 ? "INSUFFICIENT_DATA" : "PASS", detail: `Deterministic thresholds (policies/thresholds.ts) applied to ${input.signals.length} signal(s).` },
    { label: "Recommendations", state: meaningfulRecs > 0 ? "PASS" : "INSUFFICIENT_DATA", detail: meaningfulRecs > 0 ? `${meaningfulRecs} recommendation(s) above INSUFFICIENT_DATA; none is auto-applied.` : "Only 'insufficient evidence' notes so far." },
    { label: "Discovery feedback", state: input.discoveryFeedback.length > 0 ? "PASS" : input.consumedSelections === 0 ? "WAITING" : "INSUFFICIENT_DATA", detail: input.discoveryFeedback.length > 0 ? `${input.discoveryFeedback.length} advisory suggestion(s), read-only.` : input.consumedSelections === 0 ? "No consumed discovery selection yet." : "No target or category clears the evidence thresholds." },
    { label: "Marketing feedback", state: input.marketingFeedback.length > 0 ? "PASS" : input.publishedPosts === 0 ? "WAITING" : "INSUFFICIENT_DATA", detail: input.marketingFeedback.length > 0 ? `${input.marketingFeedback.length} advisory suggestion(s), read-only.` : input.publishedPosts === 0 ? "No published post yet." : "No platform, angle, variant or time window clears the evidence thresholds." },
    { label: "Data quality", state: input.readiness === "HEALTHY" ? "PASS" : input.readiness === "DEGRADED" ? "FAIL" : input.readiness === "PARTIAL" ? "WAITING" : "INSUFFICIENT_DATA", detail: `Readiness: ${input.readiness}.` },
    { label: "Zero external analytics calls", state: "PASS", detail: "Database reads only — no Tavily, DeepSeek, Apify or social API call; enforced by a source test." },
  ];
}
