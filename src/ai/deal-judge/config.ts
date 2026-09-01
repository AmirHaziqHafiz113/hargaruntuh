/**
 * The ONE place every Deal Judge limit is defined — mirrors
 * src/ai/retailer-scout/config.ts's own "one budget module" convention.
 */

export const MAX_JUDGE_REASON_LENGTH = 240;

/**
 * Minimum DeepSeek score required, ON TOP OF verdict === "STRONG_DEAL",
 * before a website deal candidate is allowed to activate (Part 15).
 * Env-overridable.
 */
export function getAiDealJudgeMinScore(
  env: { AI_DEAL_JUDGE_MIN_SCORE?: string; [key: string]: string | undefined } = process.env
): number {
  const raw = env.AI_DEAL_JUDGE_MIN_SCORE;
  const parsed = raw ? Number(raw) : NaN;

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : 70;
}

export const DEEPSEEK_JUDGE_TIMEOUT_MS = 20_000;
export const DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS = 500;
