/**
 * Pure view-model logic for the compact "Scan Now" / auto-scan result
 * (Step 0 Part 20) — mirrors scout-summary.ts's own "at most 3 WATCH
 * results inline, full list behind a disclosure" shape, adapted to
 * ScanSummaryDisplay (Part 3's single combined discovery+Scout action)
 * rather than the old standalone Find-Deal-Pages result.
 */

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";

import type { ScanSummaryDisplay } from "./scan-types";

export const MAX_INLINE_WATCH_RESULTS = 3;

export interface ScanInlineSummary {
  pagesDiscovered: number;
  candidatesAnalyzed: number;
  dealPagesRegistered: number;
  /** Highest-confidence WATCH verdicts first, capped at MAX_INLINE_WATCH_RESULTS. IGNORE verdicts are never included here. */
  topWatch: RetailerScoutCandidateVerdict[];
  /** True whenever the full verdict list (View Details) has anything worth showing. */
  hasResults: boolean;
}

export function buildScanInlineSummary(summary: ScanSummaryDisplay): ScanInlineSummary {
  const topWatch = summary.verdicts
    .filter((verdict) => verdict.verdict === "WATCH")
    .sort((a, b) => b.confidence - a.confidence)
    .slice(0, MAX_INLINE_WATCH_RESULTS);

  return {
    pagesDiscovered: summary.pagesDiscovered,
    candidatesAnalyzed: summary.candidatesAnalyzed,
    dealPagesRegistered: summary.dealPagesRegistered,
    topWatch,
    hasResults: summary.verdicts.length > 0,
  };
}
