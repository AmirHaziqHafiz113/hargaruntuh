/**
 * Pure, safe-to-log formatting for the website deal verification scheduler
 * pass (Step 1 Part 32/33) — mirrors deal-watch-log-summary.ts's own "pure
 * formatter, caller logs it" split. One line per CANDIDATE
 * (formatWebsiteDealVerificationLogLine) plus one aggregate line per TICK
 * (formatWebsiteDealVerificationTickSummaryLine). Never logs raw HTML, a
 * stack trace, or an AI prompt/response — `reason` here is always the
 * SHORT, human-safe string verifyWebsiteDealCandidate() itself already
 * produces (task item 10), and `judgeReason` is the DeepSeek Deal Judge's
 * own short reason, already length-capped by src/ai/deal-judge/deepseek-judge.ts.
 */

import type { WebsiteDealVerificationOutcome, WebsiteDealVerificationTickSummary } from "./run-due-website-deal-verifications";

export function formatWebsiteDealVerificationLogLine(outcome: WebsiteDealVerificationOutcome): string {
  const base =
    `[deal-verification] dealId=${outcome.dealId} outcome=${outcome.outcome} ` +
    `judgeVerdict=${outcome.judgeVerdict ?? "none"} judgeScore=${outcome.judgeScore ?? "none"} durationMs=${outcome.durationMs}`;

  return outcome.reason ? `${base} reason=${outcome.reason}` : base;
}

export function formatWebsiteDealVerificationTickSummaryLine(summary: WebsiteDealVerificationTickSummary): string {
  return (
    `Cheapskit website deal verification: checked=${summary.checked} watch=${summary.watch} ` +
    `rejected=${summary.rejected} failed=${summary.failed} inconclusive=${summary.inconclusive} ` +
    `notEligible=${summary.notEligible} errors=${summary.errors} aiJudgeCalls=${summary.aiJudgeCalls} ` +
    `aiJudgeStrong=${summary.aiJudgeStrong} aiJudgeWatch=${summary.aiJudgeWatch} aiJudgeIgnore=${summary.aiJudgeIgnore} ` +
    `dealsActivated=${summary.dealsActivated} dealsExpired=${summary.dealsExpired}`
  );
}
