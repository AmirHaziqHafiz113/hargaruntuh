/**
 * DeepSeekDealJudge — the first real DealJudge implementation (Step 1 Part
 * 10/11/12/29), implementing the EXISTING src/watcher/types.ts DealJudge
 * interface (Part 3: "existing interface; connect a real DeepSeek
 * implementation now" — never a competing new contract). Answers "even
 * though this is a valid, verified deal, is it commercially worth
 * publishing?" — deal TRUTH itself was already established upstream by
 * deal-filter.ts + DealVerifier; this stage never re-litigates that.
 *
 * Reuses the SAME hardened DeepSeek client every other AI feature uses
 * (thinking disabled, response_format=json_object, bounded max_tokens, one
 * bounded retry only for transient/empty-content failures) — no response-
 * parsing logic reinvented (Part 37).
 *
 * Sends a DELIBERATELY SMALLER, compact shape than the full DealJudgeInput
 * (Part 10's own example) — productUrl/sourceId/provenance/brand are
 * dropped, never sent to the model; only what's needed to judge commercial
 * worth.
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { getDeepSeekConfig } from "@/ai/deepseek/config";
import type { DealJudge, DealJudgeInput, DealJudgeVerdict, DealJudgeVerdictLabel } from "@/watcher/types";
import { DEAL_JUDGE_VERDICTS } from "@/watcher/types";

import { DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS, DEEPSEEK_JUDGE_TIMEOUT_MS, MAX_JUDGE_REASON_LENGTH } from "./config";

const SYSTEM_PROMPT = `You are Cheapskit's AI Deal Judge. Every candidate you are given has ALREADY passed deterministic numeric qualification and independent AI verification that the discount is genuine — your ONLY job is judging commercial publishing value, never re-checking whether the deal is real.

Rules, followed strictly:
- Use only the supplied data. Never invent demand, popularity, stock scarcity, or trending claims that were not supplied as evidence.
- A high percentage discount alone does not always make a tiny absolute RM saving meaningful (e.g. RM19.90 -> RM17.90 is technically a discount but a trivial saving).
- A large absolute RM saving can make even a moderate percentage discount commercially attractive, especially on a higher-priced product.
- Consider: percentage discount, absolute RM saving, the product's price level, general consumer relevance, product category, whether the reduction is unusually strong, and whether the saving is meaningful relative to the product's own cost.
- affiliateAvailable is commercial CONTEXT ONLY — it must never be treated as evidence the deal itself is real or fake; a deal with no affiliate link can still be a genuine STRONG_DEAL.
- evidenceType tells you which kind of reference price already passed verification: "OBSERVED_DROP" means Cheapskit's own price history supports referencePrice; "RETAILER_REFERENCE" means referencePrice is the retailer's own declared list/reference price rather than Cheapskit's observed history. A candidate must NEVER lose STRONG_DEAL, or be scored lower, merely because evidenceType is "RETAILER_REFERENCE" instead of "OBSERVED_DROP" — that distinction was already weighed by AI verification upstream; a genuine retailer-reference discount is exactly as publishable as an observed price drop when the discount%, savings, and other evidence support it. Judge commercial attractiveness from the actual numbers, never from which evidence path produced them.
- Keep the reason short (one sentence, plain text).

Verdicts:
- IGNORE: technically a deal, but not worth Cheapskit publishing.
- WATCH: potentially interesting but not strong enough yet — keep monitoring internally.
- STRONG_DEAL: worth publishing, subject to Cheapskit's own deterministic safety/verification gates.

Return JSON only. No prose, no markdown fences, no explanation outside the JSON object. Respond in EXACTLY this shape:
{"verdict":"IGNORE"|"WATCH"|"STRONG_DEAL","score":<integer 0-100>,"reason":"<short reason>"}`;

interface CompactJudgeInput {
  title: string;
  retailer: string;
  categoryIfKnown: string | null;
  currentPrice: number;
  referencePrice: number;
  previousObservedPrice: number | null;
  savings: number;
  discountPercent: number;
  retailerDisplayedDiscount: number | null;
  availability: string | null;
  affiliateAvailable: boolean;
  evidenceType: string | null;
  eventType: string | null;
}

function toCompactInput(input: DealJudgeInput): CompactJudgeInput {
  return {
    title: input.product.title,
    retailer: input.retailer.name,
    categoryIfKnown: input.product.categoryIfKnown ?? null,
    currentPrice: input.currentPrice,
    referencePrice: input.referencePrice,
    previousObservedPrice: input.previousObservedPrice ?? null,
    savings: input.savingsAmount,
    discountPercent: input.discountPercent,
    retailerDisplayedDiscount: input.retailerDisplayedDiscount ?? null,
    availability: input.availability,
    affiliateAvailable: input.affiliateAvailable,
    evidenceType: input.evidenceType ?? null,
    eventType: input.eventType ?? null,
  };
}

function clampScore(value: unknown): number | null {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num)) {
    return null;
  }

  return Math.max(0, Math.min(100, Math.round(num)));
}

function truncateReason(value: string): string {
  return value.length > MAX_JUDGE_REASON_LENGTH ? `${value.slice(0, MAX_JUDGE_REASON_LENGTH - 1)}…` : value;
}

function isVerdictLabel(value: unknown): value is DealJudgeVerdictLabel {
  return (DEAL_JUDGE_VERDICTS as readonly string[]).includes(value as string);
}

function parseJudgeContent(content: string): DealJudgeVerdict | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") {
    return null;
  }

  const record = parsed as Record<string, unknown>;

  if (!isVerdictLabel(record.verdict)) {
    return null;
  }

  const score = clampScore(record.score);

  if (score === null) {
    return null;
  }

  const reason = typeof record.reason === "string" && record.reason.trim().length > 0 ? truncateReason(record.reason.trim()) : "No reason given.";

  return { verdict: record.verdict, score, reason };
}

/**
 * DeepSeek unavailability (Part 14/29) resolves to the SAME conservative
 * default the no-op judge already establishes for an out-of-stock product:
 * never activate from uncertainty. `WATCH` at score 0 keeps the candidate
 * alive for a later retry (never IGNORE, which is a semantic "not worth
 * it" verdict this function has no basis to make when the AI call itself
 * failed) and never STRONG_DEAL (never activates from AI unavailability).
 */
const AI_UNAVAILABLE_VERDICT: DealJudgeVerdict = {
  verdict: "WATCH",
  score: 0,
  reason: "AI Deal Judge unavailable — retained for later re-judging.",
};

export function createDeepSeekDealJudge(): DealJudge {
  return {
    async evaluate(input: DealJudgeInput): Promise<DealJudgeVerdict> {
      const config = getDeepSeekConfig();

      if (!config) {
        return AI_UNAVAILABLE_VERDICT;
      }

      const userPrompt = JSON.stringify(toCompactInput(input));

      const result = await callDeepSeekChatJSON({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        maxOutputTokens: DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS,
        timeoutMs: DEEPSEEK_JUDGE_TIMEOUT_MS,
        thinking: { type: "disabled" },
        operation: "deal_judge",
      });

      if (result.status !== "ok" || !result.content) {
        return AI_UNAVAILABLE_VERDICT;
      }

      const parsed = parseJudgeContent(result.content);

      return parsed ?? AI_UNAVAILABLE_VERDICT;
    },
  };
}
