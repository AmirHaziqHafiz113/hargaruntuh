/**
 * Pure target scoring: statistics from history -> a discovery score -> a deterministic ranking.
 * No I/O, no randomness, no clock reads (callers pass `now`) — identical input always yields the identical ranking.
 *
 *   finalScore = performance + opportunity + exploration - recencyPenalty - failurePenalty - diversityPenalty
 *
 * Small samples are shrunk toward priors (Bayesian smoothing) and failure penalties need a minimum sample, so
 * one bad run never buries a category, and an untested target keeps a large exploration bonus.
 */

import { SCORING } from "./config";
import type { DiscoveryOutcome, DiscoverySelection, DiscoveryTarget, RankedTarget, ScoreComponents, TargetStats } from "./types";

const DAY_MS = 86_400_000;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** (successes + prior*k) / (trials + k) */
function smoothedRate(successes: number, trials: number, prior: number): number {
  return (successes + prior * SCORING.PRIOR_STRENGTH) / (trials + SCORING.PRIOR_STRENGTH);
}

export type ClicksByListing = ReadonlyMap<string, number>;

export function emptyStats(): TargetStats {
  return {
    searches: 0,
    evaluatedSearches: 0,
    listingsDiscovered: 0,
    prefilterPasses: 0,
    verified: 0,
    activated: 0,
    weakOrRejected: 0,
    insufficientMarketEvidence: 0,
    operationalOutcomes: 0,
    emptySearches: 0,
    averageDealScore: null,
    clicks: 0,
    clickedListings: 0,
    intelligenceCandidates: 0,
    intelligenceCovered: 0,
    intelligenceHighConfidence: 0,
    intelligenceHistoricalLow: 0,
    lastSearchedAt: null,
    daysSinceLastSearch: null,
    recentSearchCount: 0,
  };
}

/** Aggregates one target's CONSUMED selections (inside the history window) into TargetStats. */
export function computeTargetStats(
  targetId: string,
  selections: readonly DiscoverySelection[],
  clicksByListing: ClicksByListing,
  now: Date
): TargetStats {
  const stats = emptyStats();
  const scores: number[] = [];
  const historyCutoff = now.getTime() - SCORING.HISTORY_DAYS * DAY_MS;
  const recentCutoff = now.getTime() - SCORING.RECENT_FREQUENCY_DAYS * DAY_MS;
  const clickedListings = new Set<string>();

  for (const selection of selections) {
    if (selection.targetId !== targetId || selection.status !== "consumed") {
      continue;
    }

    const consumedMs = Date.parse(selection.consumedAt ?? selection.plannedAt);

    if (!Number.isFinite(consumedMs) || consumedMs < historyCutoff) {
      continue;
    }

    stats.searches += 1;

    if (consumedMs >= recentCutoff) {
      stats.recentSearchCount += 1;
    }

    if (stats.lastSearchedAt === null || consumedMs > Date.parse(stats.lastSearchedAt)) {
      stats.lastSearchedAt = new Date(consumedMs).toISOString();
    }

    const outcome: DiscoveryOutcome | null = selection.outcome;

    if (outcome === null) {
      continue;
    }

    stats.operationalOutcomes += outcome.operational;

    for (const listingId of outcome.listingIds) {
      const clicks = clicksByListing.get(listingId) ?? 0;

      if (clicks > 0) {
        clickedListings.add(listingId);
        stats.clicks += Math.min(clicks, SCORING.CLICK_CAP_PER_LISTING);
      }
    }

    if (outcome.kind !== "evaluated") {
      continue;
    }

    stats.evaluatedSearches += 1;
    stats.listingsDiscovered += outcome.persisted;
    stats.prefilterPasses += outcome.eligible;
    stats.verified += outcome.verified;
    stats.activated += outcome.activated;
    stats.weakOrRejected += outcome.weakOrRejected;
    stats.insufficientMarketEvidence += outcome.insufficientMarketEvidence;
    scores.push(...outcome.dealScores);

    if (outcome.intelligence) {
      stats.intelligenceCandidates += outcome.intelligence.candidates;
      stats.intelligenceCovered += outcome.intelligence.covered;
      stats.intelligenceHighConfidence += outcome.intelligence.highConfidence;
      stats.intelligenceHistoricalLow += outcome.intelligence.historicalLow;
    }

    if (outcome.eligible === 0) {
      stats.emptySearches += 1;
    }
  }

  stats.clickedListings = clickedListings.size;
  stats.averageDealScore = scores.length > 0 ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null;
  stats.daysSinceLastSearch = stats.lastSearchedAt === null ? null : Math.max(0, (now.getTime() - Date.parse(stats.lastSearchedAt)) / DAY_MS);

  return stats;
}

/** 0..1: how much Cheapskit's own results say this target is worth searching. Smoothed — never extreme on little data. */
export function performanceScore(stats: TargetStats): number {
  const n = stats.evaluatedSearches;
  const w = SCORING.PERFORMANCE_WEIGHTS;

  const activation = smoothedRate(stats.activated, n, SCORING.PRIOR_ACTIVATION_RATE);
  const prefilter = smoothedRate(n - stats.emptySearches, n, SCORING.PRIOR_PREFILTER_RATE);
  // Evidence coverage: of the candidates that reached a verdict, how many had enough independent evidence.
  const evidence = smoothedRate(stats.verified - stats.insufficientMarketEvidence, stats.verified, SCORING.PRIOR_EVIDENCE_RATE);
  const dealQuality =
    stats.averageDealScore === null
      ? SCORING.PRIOR_DEAL_QUALITY
      : (clamp01(stats.averageDealScore / 100) * stats.activated + SCORING.PRIOR_DEAL_QUALITY * SCORING.PRIOR_STRENGTH) / (stats.activated + SCORING.PRIOR_STRENGTH);
  // Interest signal only (never "sales"): clicks per discovered listing, saturating, shrunk toward zero.
  const clicksPerListing = stats.clicks / (stats.listingsDiscovered + SCORING.PRIOR_STRENGTH);
  const engagement = clicksPerListing / (clicksPerListing + 1);

  // Verifiability (Price & Market Intelligence): can Cheapskit actually verify this target's products? Coverage rate
  // dominates; HIGH-confidence deals and historical lows refine it. Shrunk toward the prior like every other rate.
  const covered = smoothedRate(stats.intelligenceCovered, stats.intelligenceCandidates, SCORING.PRIOR_VERIFIABILITY_RATE);
  const highConfidence = smoothedRate(stats.intelligenceHighConfidence, stats.intelligenceCandidates, SCORING.PRIOR_HIGH_CONFIDENCE_RATE);
  const historicalLow = smoothedRate(stats.intelligenceHistoricalLow, stats.intelligenceCandidates, SCORING.PRIOR_HISTORICAL_LOW_RATE);
  const verifiability = clamp01(0.6 * covered + 0.25 * highConfidence + 0.15 * historicalLow);

  return clamp01(
    w.activation * activation +
      w.prefilter * prefilter +
      w.evidence * evidence +
      w.dealQuality * dealQuality +
      w.engagement * engagement +
      w.verifiability * verifiability
  );
}

export function explorationBonus(target: DiscoveryTarget, stats: TargetStats): number {
  const uncertainty = SCORING.PRIOR_STRENGTH / (stats.evaluatedSearches + SCORING.PRIOR_STRENGTH);
  const staleness = stats.daysSinceLastSearch === null ? 1 : clamp01(stats.daysSinceLastSearch / SCORING.STALE_FULL_DAYS);
  const share = SCORING.EXPLORATION_UNCERTAINTY_SHARE;

  return SCORING.EXPLORATION_SCALE * target.explorationWeight * (share * uncertainty + (1 - share) * staleness);
}

export function recencyPenalty(stats: TargetStats): number {
  let penalty = stats.recentSearchCount * SCORING.RECENT_FREQUENCY_PENALTY;

  if (stats.daysSinceLastSearch !== null && stats.daysSinceLastSearch < SCORING.COOLDOWN_DAYS) {
    penalty += SCORING.COOLDOWN_PENALTY * (1 - stats.daysSinceLastSearch / SCORING.COOLDOWN_DAYS);
  }

  return penalty;
}

/**
 * Barren targets lose weight — but only after FAILURE_MIN_SAMPLES evaluated searches, and in proportion to
 * how far the smoothed empty-rate sits above its prior. Operational outcomes never enter here; insufficient
 * market evidence enters only as a small coverage penalty.
 */
export function failurePenalty(stats: TargetStats): number {
  const n = stats.evaluatedSearches;

  if (n < SCORING.FAILURE_MIN_SAMPLES) {
    return 0;
  }

  const confidence = clamp01((n - SCORING.FAILURE_MIN_SAMPLES + 1) / 4);
  const emptyRate = smoothedRate(stats.emptySearches, n, SCORING.PRIOR_EMPTY_RATE);
  const barren = clamp01((emptyRate - SCORING.PRIOR_EMPTY_RATE) / (1 - SCORING.PRIOR_EMPTY_RATE));
  let penalty = SCORING.FAILURE_PENALTY * barren * confidence;

  if (stats.verified >= SCORING.FAILURE_MIN_SAMPLES) {
    const uncovered = clamp01(stats.insufficientMarketEvidence / stats.verified);

    penalty += SCORING.EVIDENCE_COVERAGE_PENALTY * uncovered * confidence;
  }

  return penalty;
}

/** Penalty for a category that dominated the most recent selections (any status except superseded). */
export function diversityPenalty(category: string, recentCategories: readonly string[]): number {
  const window = recentCategories.slice(0, SCORING.DIVERSITY_LOOKBACK);
  const repeats = window.filter((candidate) => candidate === category).length;
  let penalty = Math.min(SCORING.DIVERSITY_MAX_PENALTY, repeats * SCORING.DIVERSITY_PENALTY_PER_REPEAT);

  if (window[0] === category) {
    penalty += SCORING.DIVERSITY_LAST_CATEGORY_EXTRA;
  }

  return penalty;
}

export function scoreTarget(
  target: DiscoveryTarget,
  stats: TargetStats,
  recentCategories: readonly string[]
): { components: ScoreComponents; score: number } {
  const components: ScoreComponents = {
    performance: SCORING.PERFORMANCE_SCALE * performanceScore(stats),
    opportunity: (SCORING.OPPORTUNITY_SCALE * target.priority) / 100,
    exploration: explorationBonus(target, stats),
    recencyPenalty: recencyPenalty(stats),
    failurePenalty: failurePenalty(stats),
    diversityPenalty: diversityPenalty(target.category, recentCategories),
  };
  const score =
    components.performance +
    components.opportunity +
    components.exploration -
    components.recencyPenalty -
    components.failurePenalty -
    components.diversityPenalty;

  return { components, score };
}

export interface RankInput {
  targets: readonly DiscoveryTarget[];
  selections: readonly DiscoverySelection[];
  clicksByListing: ClicksByListing;
  now: Date;
}

/** Ranks ENABLED targets, best first. Ties: longest-unsearched first, then keyword — fully deterministic. */
export function rankTargets(input: RankInput): RankedTarget[] {
  const ordered = [...input.selections].sort((a, b) => Date.parse(b.plannedAt) - Date.parse(a.plannedAt));
  const recentCategories = ordered.filter((selection) => selection.status !== "superseded").map((selection) => selection.category);

  return input.targets
    .filter((target) => target.enabled)
    .map((target) => {
      const stats = computeTargetStats(target.id, input.selections, input.clicksByListing, input.now);
      const { components, score } = scoreTarget(target, stats, recentCategories);

      return { target, stats, components, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }

      const aLast = a.stats.lastSearchedAt === null ? -Infinity : Date.parse(a.stats.lastSearchedAt);
      const bLast = b.stats.lastSearchedAt === null ? -Infinity : Date.parse(b.stats.lastSearchedAt);

      if (aLast !== bLast) {
        return aLast - bLast;
      }

      return a.target.keyword.localeCompare(b.target.keyword);
    });
}
