/**
 * DealJudge result cache — task Part B section 11/12/20.
 *
 * Storage: piggybacks on the EXISTING `deals.reason.aiJudge` JSONB object
 * (deal-write.ts) rather than any new column/table — two fields are added
 * to that already-existing object: `inputFingerprint` (analysis-fingerprint.ts)
 * and `judgeVersion` (this module). No migration.
 *
 * `JUDGE_CACHE_VERSION` exists specifically so a FUTURE DealJudge prompt/
 * threshold change can invalidate every previously-cached verdict simply by
 * bumping this constant — a stored `aiJudge` written under an older version
 * (or one written before this cache existed at all, which has no
 * `judgeVersion`/`inputFingerprint` fields whatsoever) is NEVER reused,
 * failing safely toward "call the judge for real" rather than risking a
 * silently-incompatible reuse (task section 20: "A future DealJudge version
 * must not silently reuse an incompatible old result").
 */

import { DEAL_JUDGE_VERDICTS, type DealJudgeVerdictLabel } from "@/watcher/types";

export const JUDGE_CACHE_VERSION = "v1";

export interface StoredJudgeCache {
  verdict: DealJudgeVerdictLabel;
  score: number;
  reason: string;
  inputFingerprint: string;
  judgeVersion: string;
}

function isDealJudgeVerdictLabel(value: unknown): value is DealJudgeVerdictLabel {
  return typeof value === "string" && (DEAL_JUDGE_VERDICTS as readonly string[]).includes(value);
}

/**
 * Pure parse of a deal's stored `reason` JSONB. Returns null for anything
 * that doesn't carry a COMPLETE, versioned cache entry — including a
 * pre-cache `aiJudge` object (verdict/score/reason only, no fingerprint) —
 * so an old row never accidentally satisfies a fingerprint comparison.
 */
export function extractStoredJudgeCache(reason: unknown): StoredJudgeCache | null {
  if (typeof reason !== "object" || reason === null) {
    return null;
  }

  const aiJudge = (reason as Record<string, unknown>).aiJudge;

  if (typeof aiJudge !== "object" || aiJudge === null) {
    return null;
  }

  const record = aiJudge as Record<string, unknown>;
  const { verdict, score, reason: judgeReason, inputFingerprint, judgeVersion } = record;

  if (
    !isDealJudgeVerdictLabel(verdict) ||
    typeof score !== "number" ||
    typeof judgeReason !== "string" ||
    typeof inputFingerprint !== "string" ||
    typeof judgeVersion !== "string"
  ) {
    return null;
  }

  return { verdict, score, reason: judgeReason, inputFingerprint, judgeVersion };
}

export type JudgeCacheDecision =
  | { reuse: true; verdict: DealJudgeVerdictLabel; score: number; reason: string }
  | { reuse: false };

/**
 * Reuse only when BOTH the fingerprint (facts) and the judge version
 * (prompt/threshold compatibility) match exactly. Any mismatch — including
 * a stored cache from before this feature existed (extractStoredJudgeCache
 * already returns null for that) — falls safely back to calling the judge
 * for real.
 */
export function resolveJudgeCache(previous: StoredJudgeCache | null, currentFingerprint: string): JudgeCacheDecision {
  if (!previous) {
    return { reuse: false };
  }

  if (previous.judgeVersion !== JUDGE_CACHE_VERSION) {
    return { reuse: false };
  }

  if (previous.inputFingerprint !== currentFingerprint) {
    return { reuse: false };
  }

  return { reuse: true, verdict: previous.verdict, score: previous.score, reason: previous.reason };
}
