/**
 * runDealWatchCheck — checks EVERY watch page for one retailer source, in
 * one call: `loadWatchTargets(dataSourceId)` -> processOneWatchTarget()
 * per page -> hand off every qualifying candidate across the whole source
 * in one ingestion batch.
 *
 * Server-only. This is the per-SOURCE entry point (e.g. a future "check
 * this retailer's deal pages now" admin action) — the scheduler's own
 * per-tick pass (src/operations/scheduler/run-due-deal-watch-pages.ts)
 * calls processOneWatchTarget() directly instead, since it needs to
 * interleave due targets ACROSS different retailers in one shared,
 * budget-capped loop, not exhaust one source's full page list before
 * moving to the next.
 */

import "server-only";

import type { NormalizedListing } from "@/ingestion/types";

import { createNoOpDealJudge } from "./deal-judge";
import { handOffDealWatchCandidates } from "./handoff";
import { processOneWatchTarget } from "./process-watch-target";
import type { DealJudge, DealJudgeVerdictLabel, DealWatchRetailerContext } from "./types";
import { loadWatchTargets } from "./watch-page-repository";

export interface RunDealWatchCheckOptions {
  /** Defaults to createNoOpDealJudge() — see deal-judge.ts. Overridable so a future real AI provider (or a test double) can be substituted without touching this orchestration. */
  judge?: DealJudge;
}

export interface DealWatchCheckSummary {
  watchPagesChecked: number;
  watchPagesChanged: number;
  /** First-ever checks that established a baseline (task item 5) — never counted as "changed". */
  watchPagesBaselined: number;
  /** Disqualified this check (task item 2/3) — flipped to page_type='other', never selected as a watch target again. */
  watchPagesNotWatchable: number;
  candidatesInspected: number;
  /** Failed deal-filter.ts's cheap deterministic screen — never reached the DealJudge. */
  candidatesFilteredOut: number;
  /** Of candidatesInspected, how many came from the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta. */
  periodicRechecks: number;
  judged: Record<DealJudgeVerdictLabel, number>;
  /** How many candidates were actually handed off to the existing ingestion pipeline (WATCH + STRONG_DEAL with an ingestible listing). */
  handedOff: number;
}

function emptySummary(): DealWatchCheckSummary {
  return {
    watchPagesChecked: 0,
    watchPagesChanged: 0,
    watchPagesBaselined: 0,
    watchPagesNotWatchable: 0,
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    periodicRechecks: 0,
    judged: { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 },
    handedOff: 0,
  };
}

export async function runDealWatchCheck(
  context: DealWatchRetailerContext,
  options: RunDealWatchCheckOptions = {}
): Promise<DealWatchCheckSummary> {
  const judge = options.judge ?? createNoOpDealJudge();
  const summary = emptySummary();
  const listingsToHandOff: NormalizedListing[] = [];

  const targets = await loadWatchTargets(context.dataSourceId);

  for (const target of targets) {
    summary.watchPagesChecked += 1;

    const result = await processOneWatchTarget(context, target, judge);

    if (result.checkResult.status === "changed") {
      summary.watchPagesChanged += 1;
    } else if (result.checkResult.status === "baseline") {
      summary.watchPagesBaselined += 1;
    } else if (result.checkResult.status === "not_watchable") {
      summary.watchPagesNotWatchable += 1;
    }

    summary.candidatesInspected += result.candidatesInspected;
    summary.candidatesFilteredOut += result.candidatesFilteredOut;
    summary.periodicRechecks += result.periodicRechecks;
    summary.judged.IGNORE += result.judged.IGNORE;
    summary.judged.WATCH += result.judged.WATCH;
    summary.judged.STRONG_DEAL += result.judged.STRONG_DEAL;
    listingsToHandOff.push(...result.handedOffListings);
  }

  if (listingsToHandOff.length > 0) {
    await handOffDealWatchCandidates({ sourceSlug: context.sourceSlug }, listingsToHandOff);
    summary.handedOff = listingsToHandOff.length;
  }

  return summary;
}
