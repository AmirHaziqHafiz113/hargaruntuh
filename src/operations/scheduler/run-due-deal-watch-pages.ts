/**
 * The deal-watcher scheduler pass — the one entry point a Cloudflare
 * Cron Trigger tick calls to advance the continuous deal watcher
 * (src/watcher/*). Server-only.
 *
 *   loadDueWatchTargets() -> processOneWatchTarget() per due target,
 *   oldest-due-first, sequentially, bounded by BOTH MAX_WATCH_PAGES_PER_TICK
 *   and WATCHER_WORK_BUDGET_MS (config.ts) -> hand off any qualifying
 *   candidates for that target -> typed per-target + aggregate summary.
 *
 * Deliberately mirrors run-queued-manual-collections.ts's own shape: a
 * bounded, budget-checked loop over a due-ordered candidate list, never
 * concurrent fetches, never throws (every failure mode is caught and
 * surfaced as a typed outcome). The one structural difference: due watch
 * targets can belong to DIFFERENT retailers within the same tick (the
 * due query spans every active web-crawl source at once), so this pass
 * calls processOneWatchTarget() directly per target rather than
 * runDealWatchCheck() (which exhausts one source's full watch-page list
 * before returning) — see process-watch-target.ts's own doc.
 *
 * NEVER invokes the 50-page batch collector (collectProductPreview /
 * collectProductPageChunk) — this pass's only product-page fetches are the
 * bounded, delta-only ones processOneWatchTarget() itself performs via
 * inspectCandidateProductPage.
 */

import "server-only";

import { createNoOpDealJudge } from "@/watcher/deal-judge";
import { loadDueWatchTargets, type DueWatchTarget } from "@/watcher/due-watch-targets";
import { handOffDealWatchCandidates } from "@/watcher/handoff";
import { processOneWatchTarget } from "@/watcher/process-watch-target";
import type { DealJudgeVerdictLabel } from "@/watcher/types";

import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";
import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine } from "./deal-watch-log-summary";

export interface DealWatchTargetOutcome {
  sourceSlug: string;
  watchUrl: string;
  status: "unchanged" | "baseline" | "changed" | "error";
  linksAdded: number;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  judged: Record<DealJudgeVerdictLabel, number>;
  handedOff: number;
  durationMs: number;
  failureReason?: string;
}

export interface DealWatchTickSummary {
  checked: number;
  unchanged: number;
  baselined: number;
  changed: number;
  errors: number;
  candidatesInspected: number;
  candidatesFilteredOut: number;
  handedOff: number;
  results: DealWatchTargetOutcome[];
}

export type RunDueDealWatchPagesResult = { status: "ok"; summary: DealWatchTickSummary } | { status: "error" };

async function processDueTarget(due: DueWatchTarget): Promise<DealWatchTargetOutcome> {
  console.log(formatDealWatchStartLogLine(due.context.sourceSlug, due.target.normalizedUrl));

  const startedAt = Date.now();
  const judge = createNoOpDealJudge();
  const result = await processOneWatchTarget(due.context, due.target, judge);
  const durationMs = Date.now() - startedAt;

  if (result.handedOffListings.length > 0) {
    await handOffDealWatchCandidates({ sourceSlug: due.context.sourceSlug }, result.handedOffListings);
  }

  const { checkResult } = result;
  const linksAdded =
    checkResult.status === "baseline" ? checkResult.productCount : checkResult.status === "changed" ? checkResult.newProductUrls.length : 0;

  const outcome: DealWatchTargetOutcome = {
    sourceSlug: due.context.sourceSlug,
    watchUrl: due.target.normalizedUrl,
    status: checkResult.status,
    linksAdded,
    candidatesInspected: result.candidatesInspected,
    candidatesFilteredOut: result.candidatesFilteredOut,
    judged: result.judged,
    handedOff: result.handedOffListings.length,
    durationMs,
    ...(checkResult.status === "error" ? { failureReason: checkResult.reason } : {}),
  };

  console.log(
    formatDealWatchTargetLogLine({
      sourceSlug: outcome.sourceSlug,
      watchUrl: outcome.watchUrl,
      status: outcome.status,
      linksAdded: outcome.linksAdded,
      candidatesInspected: outcome.candidatesInspected,
      candidatesFilteredOut: outcome.candidatesFilteredOut,
      handedOff: outcome.handedOff,
      durationMs: outcome.durationMs,
      failureReason: outcome.failureReason,
    })
  );

  return outcome;
}

function summarize(results: DealWatchTargetOutcome[]): DealWatchTickSummary {
  const summary: DealWatchTickSummary = {
    checked: results.length,
    unchanged: 0,
    baselined: 0,
    changed: 0,
    errors: 0,
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    handedOff: 0,
    results,
  };

  for (const result of results) {
    switch (result.status) {
      case "unchanged":
        summary.unchanged += 1;
        break;
      case "baseline":
        summary.baselined += 1;
        break;
      case "changed":
        summary.changed += 1;
        break;
      case "error":
        summary.errors += 1;
        break;
    }

    summary.candidatesInspected += result.candidatesInspected;
    summary.candidatesFilteredOut += result.candidatesFilteredOut;
    summary.handedOff += result.handedOff;
  }

  return summary;
}

/**
 * Sequential, budget-checked loop — see this module's own doc. Both caps
 * are checked BEFORE starting a new target's check, never used to
 * interrupt one already in flight (same authoritative-budget posture as
 * WEBSITE_WORK_BUDGET_MS's own doc in config.ts). One target's failure
 * (a caught, typed "error" outcome — processOneWatchTarget/
 * checkDealWatchPage never throw) never stops the loop over the remaining
 * due targets.
 */
export async function runDueDealWatchPages(now: Date = new Date()): Promise<RunDueDealWatchPagesResult> {
  const dueTargets = await loadDueWatchTargets(now, MAX_WATCH_PAGES_PER_TICK);
  const results: DealWatchTargetOutcome[] = [];
  const tickStartedAt = Date.now();

  for (const due of dueTargets) {
    if (results.length >= MAX_WATCH_PAGES_PER_TICK || Date.now() - tickStartedAt >= WATCHER_WORK_BUDGET_MS) {
      break;
    }

    try {
      results.push(await processDueTarget(due));
    } catch (error) {
      // processOneWatchTarget/checkDealWatchPage are documented to never
      // throw — defensive backstop only, mirroring the same defensive
      // catch every other scheduler pass in this codebase has around its
      // own per-item work.
      console.error("[watcher] processDueTarget threw unexpectedly:", error);
      results.push({
        sourceSlug: due.context.sourceSlug,
        watchUrl: due.target.normalizedUrl,
        status: "error",
        linksAdded: 0,
        candidatesInspected: 0,
        candidatesFilteredOut: 0,
        judged: { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 },
        handedOff: 0,
        durationMs: 0,
        failureReason: "unexpected_error",
      });
    }
  }

  return { status: "ok", summary: summarize(results) };
}
