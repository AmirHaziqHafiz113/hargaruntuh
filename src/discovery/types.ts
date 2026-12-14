export type SelectionMode = "ai" | "deterministic" | "manual";
export type SelectionStatus = "planned" | "consumed" | "superseded";
export type AiStrategy = "performance" | "exploration" | "opportunity";
export type TargetSource = "seed" | "admin" | "intelligence";

export interface DiscoveryTarget {
  id: string;
  keyword: string;
  category: string;
  enabled: boolean;
  /** 0..100, an admin/strategy lever. */
  priority: number;
  /** 0..5, multiplies the exploration bonus. */
  explorationWeight: number;
  source: TargetSource;
  createdAt: string;
  updatedAt: string;
}

/**
 * What one scheduled run learned about its target — stored on the selection row (import_runs/listings/deals
 * remain the source of truth for everything else; clicks are joined in later from affiliate_clicks).
 *
 * `kind: "operational"` marks a run where nothing commercial could be concluded (budget, AI outage, errors): such a
 * run is recorded but never counts for or against the target.
 */
export interface DiscoveryOutcome {
  kind: "evaluated" | "operational";
  /** Verification result of the run, verbatim from the existing report (activated, weak_or_rejected, …). */
  result: string;
  persisted: number;
  /** Listings that passed the local prefilter. */
  eligible: number;
  /** Candidates that received a real verdict (attempted minus operational outcomes). */
  verified: number;
  activated: number;
  weakOrRejected: number;
  insufficientMarketEvidence: number;
  /** deferred_budget + ai_unavailable + failed — never a judgement on the target. */
  operational: number;
  listingIds: string[];
  /** Scores of deals this run activated, where known. */
  dealScores: number[];
  /**
   * Price & Market Intelligence signals for the run's candidates (absent on outcomes recorded before Stage 11):
   * how verifiable the target's products are. Evidence COVERAGE, deliberately separate from demand/product quality.
   */
  intelligence?: { candidates: number; covered: number; highConfidence: number; historicalLow: number };
}

export interface DiscoverySelection {
  id: string;
  targetId: string | null;
  keyword: string;
  category: string;
  status: SelectionStatus;
  mode: SelectionMode;
  reason: string | null;
  strategy: AiStrategy | null;
  deterministicScore: number | null;
  ranking: RankingSnapshotEntry[];
  plannedAt: string;
  consumedAt: string | null;
  importRunId: string | null;
  outcome: DiscoveryOutcome | null;
}

export interface RankingSnapshotEntry {
  targetId: string;
  keyword: string;
  category: string;
  score: number;
}

export interface TargetStats {
  /** Selections that actually ran (consumed), inside the history window. */
  searches: number;
  /** Searches that reached a commercial conclusion (outcome.kind === "evaluated"). */
  evaluatedSearches: number;
  listingsDiscovered: number;
  prefilterPasses: number;
  verified: number;
  activated: number;
  weakOrRejected: number;
  insufficientMarketEvidence: number;
  operationalOutcomes: number;
  /** Evaluated searches that produced nothing usable (no listing passed the prefilter). */
  emptySearches: number;
  averageDealScore: number | null;
  /** Capped, windowed clicks on listings this target discovered. */
  clicks: number;
  clickedListings: number;
  /** Candidates that reached price-intelligence analysis, and how many of those had credible (MEDIUM/HIGH) evidence / HIGH deal confidence / a historical-low position. */
  intelligenceCandidates: number;
  intelligenceCovered: number;
  intelligenceHighConfidence: number;
  intelligenceHistoricalLow: number;
  lastSearchedAt: string | null;
  daysSinceLastSearch: number | null;
  recentSearchCount: number;
}

export interface ScoreComponents {
  performance: number;
  opportunity: number;
  exploration: number;
  recencyPenalty: number;
  failurePenalty: number;
  diversityPenalty: number;
}

export interface RankedTarget {
  target: DiscoveryTarget;
  stats: TargetStats;
  components: ScoreComponents;
  score: number;
}
