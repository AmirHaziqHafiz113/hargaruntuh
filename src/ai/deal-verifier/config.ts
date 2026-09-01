/**
 * The ONE place every Deal Verifier limit is defined — mirrors
 * src/ai/retailer-scout/config.ts's own "one budget module" convention.
 */

/** Bounded arrays/strings in the evidence sent to AI (Part 4: "compact structured facts only"). */
export const MAX_EXTRACTED_LABELS = 5;
export const MAX_LABEL_LENGTH = 60;
export const MAX_VERIFIER_REASON_LENGTH = 240;

/**
 * Minimum DeepSeek confidence required, ON TOP OF verdict === "VERIFIED",
 * before a website deal candidate is created (Part 7/8). Env-overridable.
 */
export function getAiDealVerifierMinConfidence(
  env: { AI_DEAL_VERIFIER_MIN_CONFIDENCE?: string; [key: string]: string | undefined } = process.env
): number {
  const raw = env.AI_DEAL_VERIFIER_MIN_CONFIDENCE;
  const parsed = raw ? Number(raw) : NaN;

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : 75;
}

export const DEEPSEEK_VERIFIER_TIMEOUT_MS = 20_000;
export const DEEPSEEK_VERIFIER_MAX_OUTPUT_TOKENS = 500;
