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
 *
 * V2 note (WATCHER V2 — qualified deal hubs + product-card change
 * detection): once a page is disqualified (`not_watchable`), due-watch-targets.ts's
 * own `page_type = 'sale'` query naturally stops selecting it on every
 * later tick — this pass does not need to remember/skip anything itself.
 */

import "server-only";

import { createNoOpDealJudge } from "@/watcher/deal-judge";
import { loadDueWatchTargets, type DueWatchTarget } from "@/watcher/due-watch-targets";
import { handOffDealWatchCandidates } from "@/watcher/handoff";
import { processOneWatchTarget } from "@/watcher/process-watch-target";
import type { DealJudgeVerdictLabel } from "@/watcher/types";

import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";
import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine } from "./deal-watch-log-summary";

export type DealWatchTargetStatus = "unchanged" | "baseline" | "changed" | "not_watchable" | "error";

/**
 * Task item 12: replaces the old, ambiguous "changed linksAdded=0
 * candidatesInspected=0" summary with what a production reader actually
 * needs to know happened to ONE target this check.
 */
export interface DealWatchTargetOutcome {
  sourceSlug: string;
  watchUrl: string;
  status: DealWatchTargetStatus;
  /** Distinct product-card signals found on the page this check (0 for not_watchable/error, since the page was never fully processed). */
  productsSeen: number;
  productsNew: number;
  pricesChanged: number;
  /** Known, still-present product URLs whose card-local discount% differs from the last observed value (task item 7C / v3 fingerprint) — the fix for a price-hidden deal hub (e.g. Senheng, whose cards carry no parseable price at all). */
  discountsChanged: number;
  productsRemoved: number;
  candidatesInspected: number;
  filteredOut: number;
  /** Of candidatesInspected, how many came from the BOUNDED PERIODIC RECHECK fallback (task item 4/6) rather than an explicit new/price/discount delta — always <= MAX_DEAL_PRODUCT_RECHECKS_PER_TICK. */
  periodicRechecks: number;
  judged: Record<DealJudgeVerdictLabel, number>;
  handedOff: number;
  durationMs: number;
  /** Set for status === "error" (safeFetchText's own short reason, or "snapshot_lookup_failed"/"unexpected_error") OR status === "not_watchable" (assessDealWatchTarget's own reason). */
  reason?: string;
}

export interface DealWatchTickSummary {
  checked: number;
  unchanged: number;
  baselined: number;
  changed: number;
  notWatchable: number;
  errors: number;
  productsSeen: number;
  productsNew: number;
  pricesChanged: number;
  discountsChanged: number;
  productsRemoved: number;
  candidatesInspected: number;
  filteredOut: number;
  periodicRechecks: number;
  handedOff: number;
  results: DealWatchTargetOutcome[];
}

export type RunDueDealWatchPagesResult = { status: "ok"; summary: DealWatchTickSummary } | { status: "error" };

function emptyOutcome(due: DueWatchTarget, status: DealWatchTargetStatus, durationMs: number, reason?: string): DealWatchTargetOutcome {
  return {
    sourceSlug: due.context.sourceSlug,
    watchUrl: due.target.normalizedUrl,
    status,
    productsSeen: 0,
    productsNew: 0,
    pricesChanged: 0,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 0,
    filteredOut: 0,
    periodicRechecks: 0,
    judged: { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 },
    handedOff: 0,
    durationMs,
    ...(reason ? { reason } : {}),
  };
}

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

  let outcome: DealWatchTargetOutcome;

  switch (checkResult.status) {
    case "unchanged":
      // Periodic recheck (task item 4) still runs on an unchanged
      // fingerprint — the exact gap it exists to close — so, unlike V2,
      // this branch is NOT necessarily all-zero anymore.
      outcome = emptyOutcome(due, "unchanged", durationMs);
      outcome.productsSeen = checkResult.productsSeen;
      outcome.candidatesInspected = result.candidatesInspected;
      outcome.filteredOut = result.candidatesFilteredOut;
      outcome.periodicRechecks = result.periodicRechecks;
      outcome.judged = result.judged;
      outcome.handedOff = result.handedOffListings.length;
      break;
    case "baseline":
      outcome = emptyOutcome(due, "baseline", durationMs);
      outcome.productsSeen = checkResult.productsSeen;
      break;
    case "not_watchable":
      outcome = emptyOutcome(due, "not_watchable", durationMs, checkResult.reason);
      break;
    case "error":
      outcome = emptyOutcome(due, "error", durationMs, checkResult.reason);
      break;
    case "changed":
      outcome = {
        sourceSlug: due.context.sourceSlug,
        watchUrl: due.target.normalizedUrl,
        status: "changed",
        productsSeen: checkResult.productsSeen,
        productsNew: checkResult.newUrls.length,
        pricesChanged: checkResult.priceChangedUrls.length,
        discountsChanged: checkResult.discountChangedUrls.length,
        productsRemoved: checkResult.removedUrls.length,
        candidatesInspected: result.candidatesInspected,
        filteredOut: result.candidatesFilteredOut,
        periodicRechecks: result.periodicRechecks,
        judged: result.judged,
        handedOff: result.handedOffListings.length,
        durationMs,
      };
      break;
  }

  console.log(formatDealWatchTargetLogLine(outcome));

  return outcome;
}

function summarize(results: DealWatchTargetOutcome[]): DealWatchTickSummary {
  const summary: DealWatchTickSummary = {
    checked: results.length,
    unchanged: 0,
    baselined: 0,
    changed: 0,
    notWatchable: 0,
    errors: 0,
    productsSeen: 0,
    productsNew: 0,
    pricesChanged: 0,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 0,
    filteredOut: 0,
    periodicRechecks: 0,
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
      case "not_watchable":
        summary.notWatchable += 1;
        break;
      case "error":
        summary.errors += 1;
        break;
    }

    summary.productsSeen += result.productsSeen;
    summary.productsNew += result.productsNew;
    summary.pricesChanged += result.pricesChanged;
    summary.discountsChanged += result.discountsChanged;
    summary.productsRemoved += result.productsRemoved;
    summary.candidatesInspected += result.candidatesInspected;
    summary.filteredOut += result.filteredOut;
    summary.periodicRechecks += result.periodicRechecks;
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
      results.push(emptyOutcome(due, "error", 0, "unexpected_error"));
    }
  }

  return { status: "ok", summary: summarize(results) };
}
