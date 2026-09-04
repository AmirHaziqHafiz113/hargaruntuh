/**
 * The website deal verification scheduler pass — Step 1 Part 9/31: the
 * automatic counterpart to the admin's manual "Verify Deal" action, both
 * calling the SAME verifyWebsiteDealCandidate() (src/deals/verify-website-candidate.ts)
 * — one verification engine, never two.
 *
 *   loadDueWebsiteDealCandidates() (WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS,
 *   src/deals/config.ts — never verified from the SAME fetch that first
 *   discovered it) -> verifyWebsiteDealCandidate() per due candidate,
 *   oldest-due-first, sequentially, bounded by BOTH
 *   MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK and
 *   WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS (config.ts) -> typed
 *   per-candidate + aggregate summary.
 *
 * Deliberately mirrors run-due-deal-watch-pages.ts's own shape: a bounded,
 * budget-checked loop over a due-ordered candidate list, never concurrent
 * fetches, never throws (every failure mode is caught and surfaced as a
 * typed outcome).
 *
 * This pass is the ONLY automatic caller of verifyWebsiteDealCandidate() —
 * it never re-implements eligibility/deterministic-requalification/AI-judge
 * logic itself, and never writes to `deals`/`listings`/`price_history`
 * directly.
 */

import "server-only";

import { WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS } from "@/deals/config";
import { verifyWebsiteDealCandidate, type VerificationOutcome } from "@/deals/verify-website-candidate";
import { loadDueWebsiteDealCandidates } from "@/deals/website-repository";
import type { DealJudgeVerdictLabel } from "@/watcher/types";

import { MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK, WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS } from "./config";
import {
  createScheduledInvocationBudget,
  WEBSITE_DEAL_VERIFICATION_RESERVED_COST,
  type ScheduledInvocationBudget,
} from "./scheduled-invocation-budget";
import { formatWebsiteDealVerificationLogLine } from "./website-deal-verification-log-summary";

export type WebsiteDealVerificationStatus = VerificationOutcome | "not_eligible" | "error";

export interface WebsiteDealVerificationOutcome {
  dealId: string;
  outcome: WebsiteDealVerificationStatus;
  judgeVerdict: DealJudgeVerdictLabel | null;
  judgeScore: number | null;
  durationMs: number;
  /** Short, human-safe explanation — see verifyWebsiteDealCandidate's own VerificationResult.reason doc. */
  reason?: string;
}

export interface WebsiteDealVerificationTickSummary {
  checked: number;
  watch: number;
  rejected: number;
  failed: number;
  inconclusive: number;
  notEligible: number;
  errors: number;
  /** Step 1 Part 32 observability — how many candidates actually reached the AI Deal Judge, broken down by its verdict. */
  aiJudgeCalls: number;
  aiJudgeStrong: number;
  aiJudgeWatch: number;
  aiJudgeIgnore: number;
  /** How many candidates this pass ACTUALLY activated/expired (a subset of aiJudgeStrong for dealsActivated — a STRONG_DEAL below the score threshold, or one that lost the promotion race, never counts here). */
  dealsActivated: number;
  dealsExpired: number;
  results: WebsiteDealVerificationOutcome[];
}

export type RunDueWebsiteDealVerificationsResult = { status: "ok"; summary: WebsiteDealVerificationTickSummary };

async function processDueCandidate(dealId: string): Promise<WebsiteDealVerificationOutcome> {
  const startedAt = Date.now();

  try {
    const outcome = await verifyWebsiteDealCandidate(dealId);
    const durationMs = Date.now() - startedAt;

    if (outcome.status === "not_eligible") {
      return { dealId, outcome: "not_eligible", judgeVerdict: null, judgeScore: null, durationMs, reason: outcome.reason };
    }

    return {
      dealId,
      outcome: outcome.result.outcome,
      judgeVerdict: outcome.result.facts.judgeVerdict,
      judgeScore: outcome.result.facts.judgeScore,
      durationMs,
      reason: outcome.result.reason,
    };
  } catch (error) {
    // verifyWebsiteDealCandidate is documented to never throw — defensive
    // backstop only, mirroring run-due-deal-watch-pages.ts's own posture
    // around processOneWatchTarget.
    console.error("[scheduler] verifyWebsiteDealCandidate threw unexpectedly:", error);

    return { dealId, outcome: "error", judgeVerdict: null, judgeScore: null, durationMs: Date.now() - startedAt, reason: "unexpected_error" };
  }
}

function summarize(results: WebsiteDealVerificationOutcome[]): WebsiteDealVerificationTickSummary {
  const summary: WebsiteDealVerificationTickSummary = {
    checked: results.length,
    watch: 0,
    rejected: 0,
    failed: 0,
    inconclusive: 0,
    notEligible: 0,
    errors: 0,
    aiJudgeCalls: 0,
    aiJudgeStrong: 0,
    aiJudgeWatch: 0,
    aiJudgeIgnore: 0,
    dealsActivated: 0,
    dealsExpired: 0,
    results,
  };

  for (const result of results) {
    switch (result.outcome) {
      case "activated":
        summary.dealsActivated += 1;
        break;
      case "watch":
        summary.watch += 1;
        break;
      case "rejected":
        summary.rejected += 1;
        break;
      case "expired":
        summary.dealsExpired += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "inconclusive":
        summary.inconclusive += 1;
        break;
      case "not_eligible":
        summary.notEligible += 1;
        break;
      case "error":
        summary.errors += 1;
        break;
    }

    if (result.judgeVerdict !== null) {
      summary.aiJudgeCalls += 1;

      switch (result.judgeVerdict) {
        case "STRONG_DEAL":
          summary.aiJudgeStrong += 1;
          break;
        case "WATCH":
          summary.aiJudgeWatch += 1;
          break;
        case "IGNORE":
          summary.aiJudgeIgnore += 1;
          break;
      }
    }
  }

  return summary;
}

/**
 * Sequential, budget-checked loop — see this module's own doc. Both caps
 * are checked BEFORE starting a new candidate's verification, never used
 * to interrupt one already in flight (same authoritative-budget posture as
 * WATCHER_WORK_BUDGET_MS's own doc in config.ts). One candidate's failure
 * never stops the loop over the remaining due candidates.
 */
export async function runDueWebsiteDealVerifications(
  /**
   * Whole-invocation subrequest budget (subrequest-exhaustion hardening,
   * whole-invocation follow-up) — shared with every OTHER scheduled-work
   * subsystem this SAME cron invocation runs; see cloudflare-scheduled-
   * handler.ts's own doc. Defaults to a fresh, unshared instance so every
   * OTHER existing caller/test keeps its current behavior unchanged. A
   * candidate this budget cannot afford is simply never verified this
   * tick — loadDueWebsiteDealCandidates' own age-ordered query means it
   * stays due and is picked up again on a later tick; never marked
   * failed/expired/inconclusive because of it.
   */
  scheduledBudget: ScheduledInvocationBudget = createScheduledInvocationBudget()
): Promise<RunDueWebsiteDealVerificationsResult> {
  const due = await loadDueWebsiteDealCandidates(WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS, MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK);
  const results: WebsiteDealVerificationOutcome[] = [];
  const tickStartedAt = Date.now();

  for (const candidate of due) {
    if (
      results.length >= MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK ||
      Date.now() - tickStartedAt >= WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS ||
      !scheduledBudget.canReserve(WEBSITE_DEAL_VERIFICATION_RESERVED_COST)
    ) {
      break;
    }

    scheduledBudget.reserve(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);

    const outcome = await processDueCandidate(candidate.dealId);

    console.log(formatWebsiteDealVerificationLogLine(outcome));
    results.push(outcome);
  }

  return { status: "ok", summary: summarize(results) };
}
