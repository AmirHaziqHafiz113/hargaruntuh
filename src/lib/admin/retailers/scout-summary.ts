/**
 * Pure view-model logic for the compact "Find Deal Pages" admin summary
 * (Part F/G) — separated from FindDealPagesButton.tsx so this is unit-
 * testable without a React renderer (this codebase's vitest config has no
 * jsdom/testing-library; every other admin action follows the same
 * "logic lives in a plain .ts, the component just renders it" split).
 *
 * Before this, a source with ~19 analyzed pages rendered every single
 * WATCH/IGNORE verdict inline in the Sources table, making one row several
 * screens tall. This trims what's shown inline to a small, useful digest;
 * the full list (both WATCH and IGNORE, for debugging) stays available via
 * the component's own "View Scout Results" disclosure, driven directly by
 * `FindDealPagesSummary.verdicts` — no separate data shape needed for that.
 */

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";

import type { FindDealPagesSummary } from "./scout-types";

/** At most this many WATCH results are ever shown inline in the Sources table row. */
export const MAX_INLINE_WATCH_RESULTS = 3;

export interface FindDealPagesInlineSummary {
  candidatesAnalyzed: number;
  registered: number;
  /** Highest-confidence WATCH verdicts first, capped at MAX_INLINE_WATCH_RESULTS. IGNORE verdicts are never included here. */
  topWatch: RetailerScoutCandidateVerdict[];
  /** True whenever the full result set (state.summary.verdicts) has anything worth a "View Scout Results" disclosure — i.e. the run actually analyzed at least one candidate. */
  hasResults: boolean;
}

export function buildFindDealPagesInlineSummary(summary: FindDealPagesSummary): FindDealPagesInlineSummary {
  const topWatch = summary.verdicts
    .filter((verdict) => verdict.verdict === "WATCH")
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_INLINE_WATCH_RESULTS);

  return {
    candidatesAnalyzed: summary.candidatesAnalyzed,
    registered: summary.registered,
    topWatch,
    hasResults: summary.verdicts.length > 0,
  };
}
