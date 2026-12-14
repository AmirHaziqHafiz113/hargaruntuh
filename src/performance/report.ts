/** Pure composition of the whole Stage 13 report from loaded rows. No I/O, no clock beyond `input.now`. */

import { buildAffiliateIntelligence, compareDimension, type AffiliateIntelligence } from "./affiliate/intelligence";
import { attributeAll } from "./attribution/graph";
import { compareWindows, windowTotals, type WindowComparison, type WindowSet } from "./baselines/windows";
import { aggregateBy, clickVelocity, clicksPerDay, type DimensionRow } from "./clicks/aggregate";
import { discoveryFeedback } from "./feedback/discovery";
import { marketingFeedback } from "./feedback/marketing";
import { buildFunnel, type FunnelStage } from "./funnel/funnel";
import { crossTables, type CrossRow } from "./marketing/cross";
import { bucketCounts, byAngle, byDayPart, byPlatform, byVariant, byWeekPart, groupPosts, postPerformance, type GroupPerformance, type PostBucket, type PostPerformance } from "./marketing/posts";
import { buildProof, type ProofRow } from "./proof/checklist";
import { buildQualityReport, type QualityReport } from "./quality/diagnostics";
import { buildRecommendations } from "./recommendations/build";
import { buildSignals } from "./signals";
import type { AttributedClick, DiscoveryPerformanceSignal, LearningSignal, MarketingPerformanceSignal, PerformanceInput, Recommendation } from "./types";

export interface DealPerformanceRow extends DimensionRow {
  attributionQuality: Record<string, number>;
  comparison: WindowComparison;
}

export interface PerformanceReport {
  generatedAt: string;
  overview: {
    clicks: { d7: number | null; d30: number | null; d90: number | null };
    /** Exact database counts when available; the 7d / 30d vs prior comparison. */
    comparison7d: WindowComparison | null;
    comparison30d: WindowComparison | null;
    sampleWindows: WindowSet;
    publishedPosts: number;
    postBuckets: Record<PostBucket, number>;
    attributedClickPct: number | null;
    activeSignals: number;
    quality: QualityReport["status"];
    velocity: ReturnType<typeof clickVelocity>;
    perDay: Array<{ day: string; clicks: number }>;
  };
  funnel: FunnelStage[];
  deals: { top: DealPerformanceRow[]; rising: DealPerformanceRow[] };
  marketing: {
    platform: GroupPerformance[];
    angle: GroupPerformance[];
    variant: GroupPerformance[];
    dayPart: GroupPerformance[];
    weekPart: GroupPerformance[];
    categoryAngle: CrossRow[];
    merchantPlatform: CrossRow[];
    timing: { postsWithClicks: number; medianMinutesToFirstClick: number | null; medianPeakHourAfterPublish: number | null };
    maturedPublished: number;
    horizonHours: number;
  };
  affiliate: AffiliateIntelligence;
  signals: LearningSignal[];
  recommendations: Recommendation[];
  discoveryFeedback: DiscoveryPerformanceSignal[];
  marketingFeedback: MarketingPerformanceSignal[];
  quality: QualityReport;
  proof: ProofRow[];
  /** The explicit boundary of what this report is. */
  notMeasured: string[];
}

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 1 ? sorted[mid] : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
};

export const NOT_MEASURED = [
  "Impressions and reach (no platform analytics are received) — so no CTR.",
  "Purchases, conversions, sales, commission, revenue, EPC and ROI (no affiliate-network data is received).",
  "Anything about unpublished, rejected or cancelled posts (they have no audience).",
];

export function buildPerformanceReport(input: PerformanceInput): PerformanceReport {
  const attributed: AttributedClick[] = attributeAll(input);
  const stamps = input.clicks.map((click) => click.clickedAt);
  const sampleWindows = windowTotals(stamps, input.now);
  const counts = input.windowCounts;
  const performances: PostPerformance[] = postPerformance(input, attributed);
  const signals = buildSignals(input, attributed, performances);
  const recommendations = buildRecommendations(signals);
  const quality = buildQualityReport(input, attributed);
  const dealRows = compareDimension(attributed, "deal", input.now);
  const dealQuality = new Map<string, Record<string, number>>();

  for (const entry of attributed) {
    const key = entry.click.dealId ?? entry.deal?.id;

    if (!key) continue;

    const bucket = dealQuality.get(key) ?? {};

    bucket[entry.quality] = (bucket[entry.quality] ?? 0) + 1;
    dealQuality.set(key, bucket);
  }

  const toDealRow = (row: (typeof dealRows)[number]): DealPerformanceRow => ({ ...row, attributionQuality: dealQuality.get(row.key) ?? {} });
  const platform = groupPosts(performances, byPlatform, input.now);
  const angle = groupPosts(performances, byAngle, input.now);
  const published = performances.filter((perf) => perf.post.publishedAt !== null);
  const withClicks = performances.filter((perf) => perf.minutesToFirstClick !== null);
  const interestRows = compareDimension(attributed, "category", input.now);
  const funnel = buildFunnel(input, attributed);
  const discovery = discoveryFeedback(signals);
  const marketing = marketingFeedback(signals);
  const matured = performances.filter((perf) => perf.matured).length;

  const report: PerformanceReport = {
    generatedAt: input.now.toISOString(),
    overview: {
      clicks: { d7: counts?.c7 ?? null, d30: counts?.c30 ?? null, d90: counts?.c90 ?? null },
      comparison7d: counts ? compareWindows(counts.c7, counts.p7) : null,
      comparison30d: counts ? compareWindows(counts.c30, counts.p30) : null,
      sampleWindows,
      publishedPosts: published.length,
      postBuckets: bucketCounts(input.posts),
      attributedClickPct: quality.attributedPct,
      activeSignals: signals.filter((signal) => signal.type !== "INSUFFICIENT_DATA").length,
      quality: quality.status,
      velocity: clickVelocity(attributed, input.now),
      perDay: clicksPerDay(attributed, input.now, 30),
    },
    funnel,
    deals: { top: dealRows.slice(0, 10).map(toDealRow), rising: dealRows.filter((row) => row.comparison.direction === "rising").slice(0, 10).map(toDealRow) },
    marketing: {
      platform,
      angle,
      variant: groupPosts(performances, byVariant, input.now),
      dayPart: groupPosts(performances, byDayPart, input.now),
      weekPart: groupPosts(performances, byWeekPart, input.now),
      ...crossTables(performances, input),
      timing: { postsWithClicks: withClicks.length, medianMinutesToFirstClick: median(withClicks.map((perf) => perf.minutesToFirstClick!)), medianPeakHourAfterPublish: median(withClicks.filter((perf) => perf.peakHourAfterPublish !== null).map((perf) => perf.peakHourAfterPublish!)) },
      maturedPublished: matured,
      horizonHours: 48,
    },
    affiliate: buildAffiliateIntelligence(attributed, input.now),
    signals,
    recommendations,
    discoveryFeedback: discovery,
    marketingFeedback: marketing,
    quality,
    proof: [],
    notMeasured: NOT_MEASURED,
  };

  report.proof = buildProof({
    loaded: true,
    attributed,
    clicks90: counts?.c90 ?? null,
    funnel,
    publishedPosts: published.length,
    maturedPosts: matured,
    platformGroups: platform,
    angleGroups: angle,
    categoriesEvaluated: interestRows.filter((row) => row.comparison.sufficient).length,
    signals,
    recommendations,
    discoveryFeedback: discovery,
    marketingFeedback: marketing,
    consumedSelections: input.selections.length,
    readiness: quality.status,
  });

  return report;
}

export { aggregateBy };
