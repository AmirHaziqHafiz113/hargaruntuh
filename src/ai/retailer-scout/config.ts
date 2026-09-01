/**
 * The ONE place every Retailer Scout limit is defined (Part E/H/I) — mirrors
 * discovery/config.ts's own "one budget module" convention.
 */

/** Hard ceiling on candidate pages sent to DeepSeek in one Scout run (Part E). */
export const MAX_AI_SCOUT_CANDIDATES = 20;

/** Sample arrays in the evidence sent to AI are capped at this length (Part E). */
export const MAX_SAMPLE_PRODUCT_TITLES = 5;
export const MAX_SAMPLE_DISCOUNTS = 5;

/** Bounded string lengths — never an unbounded page title/reason reaching AI input or admin display. */
export const MAX_PAGE_TITLE_LENGTH = 200;
export const MAX_SCOUT_REASON_LENGTH = 240;

/**
 * Minimum DeepSeek confidence required, ON TOP OF the deterministic
 * assessDealWatchTarget gate, before a WATCH verdict is allowed to register
 * a watch target (Part H). Env-overridable so this can be tuned without a
 * code change; never read directly by anything outside
 * run-retailer-scout.ts.
 *
 * Lowered from 75 to 70 (Step 0, Part 4): a real ASUS /my/ scan produced
 * several legitimate `WATCH — 70%` verdicts that a 75 floor rejected before
 * the deterministic `assessDealWatchTarget` gate ever got a chance to run
 * on them at all — i.e. real deal hubs were silently dropped by the AI
 * threshold alone, upstream of the safety gate this threshold exists
 * alongside. Safety is unchanged: confidence >= 70 is still only ONE of two
 * AND-ed conditions (see run-retailer-scout.ts) — DeepSeek confidence alone
 * can never register a page.
 */
export function getAiScoutMinConfidence(
  env: { AI_SCOUT_MIN_CONFIDENCE?: string; [key: string]: string | undefined } = process.env
): number {
  const raw = env.AI_SCOUT_MIN_CONFIDENCE;
  const parsed = raw ? Number(raw) : NaN;

  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 100 ? parsed : 70;
}

export const DEEPSEEK_SCOUT_TIMEOUT_MS = 20_000;
export const DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS = 2_500;
