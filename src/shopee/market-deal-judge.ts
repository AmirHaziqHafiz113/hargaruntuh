/**
 * Shopee market-aware DealJudge (task Part B section 14): extends the
 * Shopee-specific judging context with the Malaysia market benchmark
 * WITHOUT changing website semantics — `src/watcher/types.ts`'s shared
 * `DealJudgeInput`/`DealJudgeEvidenceType`/`DealJudge` contract used by the
 * website watcher pipeline is completely untouched by this file.
 *
 * How: this is a SEPARATE, Shopee-only DeepSeek call (its own system
 * prompt, its own compact input shape), wrapped as an ADAPTER object that
 * still satisfies the shared `DealJudge` interface (`evaluate(input):
 * Promise<DealJudgeVerdict>`) so `runShopeeDealPipeline` (analyze.ts) needs
 * ZERO changes to its judge-calling code — it just receives a
 * richer-than-usual `judge` by default. The plain `DealJudgeInput` the
 * pipeline still builds and passes in is ignored by this adapter (it
 * already has the real facts via closure); it exists only so the adapter
 * satisfies the interface shape callers already depend on.
 *
 * "CODE HANDLES FACTS, AI HANDLES MEANING": every number below (seller
 * discount %, market median, savings %, confidence) is computed
 * deterministically BEFORE this call — see market/benchmark.ts and
 * market/comparison.ts. DeepSeek never calculates arithmetic and never
 * invents a nationwide price; it only weighs the ALREADY-COMPUTED evidence
 * and explains its verdict in plain language.
 */

import "server-only";

import { DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS, DEEPSEEK_JUDGE_TIMEOUT_MS, MAX_JUDGE_REASON_LENGTH } from "@/ai/deal-judge/config";
import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import type { DealJudge, DealJudgeVerdict, DealJudgeVerdictLabel } from "@/watcher/types";
import { DEAL_JUDGE_VERDICTS } from "@/watcher/types";

import { computeMarketBenchmark, type MarketBenchmarkResult } from "./market/benchmark";
import { computeShopeeVsMarketComparison, type ShopeeVsMarketComparison } from "./market/comparison";
import { createExistingCheapskitDataProvider } from "./market/existing-data-provider";
import type { MarketPriceProviderResult, MarketPriceQuery } from "./market/types";
import { extractShopeeProductIdentity } from "./product-identity";

const SYSTEM_PROMPT = `You are Cheapskit's Shopee Deal Judge. Every candidate you are given has ALREADY passed deterministic numeric qualification (the seller's own discount is real and arithmetically consistent) — your job is judging commercial worth, never re-checking whether the discount itself is genuine.

Cheapskit's core question is NOT just "is Shopee claiming a discount?" — it is "is this actually cheap compared with what this same product normally costs across Malaysia?" A huge marketplace-displayed discount percentage alone must NEVER guarantee a high score.

Rules, followed strictly:
- Use ONLY the supplied structured evidence. Never invent, search for, guess, or "recall" a nationwide Malaysian price, an official RRP, or any retailer's price that was not given to you.
- "sellerClaimedDiscountPercent" is the seller's OWN claim against their OWN declared reference price — treat it as marketing context, not proof of real-world value.
- When market evidence confidence is HIGH or MEDIUM, the market-comparison figures (marketSavingsPercent, vsLowestCredibleSavingsPercent, officialRrpSavingsPercent) should carry SIGNIFICANT weight in your score — a seller's large claimed markdown that still barely beats (or fails to beat) the typical/lowest-known Malaysian price is NOT a strong real-world bargain, even if it looks dramatic on Shopee.
- When market evidence confidence is LOW or INSUFFICIENT_EVIDENCE, say so plainly in your reason and judge more conservatively from the Shopee evidence alone — never claim a market comparison you were not given enough evidence for.
- voucherPrice/voucherSavings are CONDITIONAL context only (a voucher a buyer may or may not receive) — never use them to establish whether the base markdown is real; that was already decided deterministically from baseProductPrice/sellerOriginalPrice before you were called.
- Keep the reason short (one or two sentences, plain text), and make it EXPLAIN the market comparison when evidence allows it (e.g. "Shopee lists RM649 as the original price, but comparable Malaysian retailers sell this around RM299 — at RM92.91 this is still about 69% below the typical price.").

Verdicts:
- IGNORE: technically a deal, but not worth Cheapskit publishing.
- WATCH: potentially interesting but not strong enough yet — keep monitoring internally.
- STRONG_DEAL: worth publishing.

Return JSON only. No prose, no markdown fences, no explanation outside the JSON object. Respond in EXACTLY this shape:
{"verdict":"IGNORE"|"WATCH"|"STRONG_DEAL","score":<integer 0-100>,"reason":"<short reason>"}`;

export interface ShopeeMarketJudgeShopeeEvidence {
  sellerOriginalPrice: number;
  baseProductPrice: number;
  sellerDiscountPercent: number;
  voucherPrice: number | null;
  voucherSavings: number | null;
}

interface CompactMarketJudgeInput {
  title: string;
  shopeeEvidence: ShopeeMarketJudgeShopeeEvidence;
  malaysiaMarket: {
    officialRrp: number | null;
    medianMarketPrice: number | null;
    lowestCrediblePrice: number | null;
    observationCount: number;
    confidence: MarketBenchmarkResult["confidence"];
  };
  comparison: ShopeeVsMarketComparison;
}

function clampScore(value: unknown): number | null {
  const num = typeof value === "number" ? value : Number(value);

  return Number.isFinite(num) ? Math.max(0, Math.min(100, Math.round(num))) : null;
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

/** Matches deepseek-judge.ts's own text exactly — the shared "AI call never happened" signal runShopeeDealPipeline already checks for (verdict.reason.startsWith(...)). */
const AI_UNAVAILABLE_VERDICT: DealJudgeVerdict = {
  verdict: "WATCH",
  score: 0,
  reason: "AI Deal Judge unavailable — retained for later re-judging.",
};

export interface ShopeeMarketJudgeInput {
  productTitle: string;
  shopeeEvidence: ShopeeMarketJudgeShopeeEvidence;
  marketEvidence: MarketBenchmarkResult;
  comparison: ShopeeVsMarketComparison;
}

/**
 * Calls DeepSeek once with the compact Shopee + Malaysia-market evidence
 * bundle. Never called directly by runShopeeDealPipeline — see
 * buildShopeeMarketAwareJudge's adapter below.
 */
export async function judgeShopeeDealWithMarketContext(input: ShopeeMarketJudgeInput): Promise<DealJudgeVerdict> {
  const compact: CompactMarketJudgeInput = {
    title: input.productTitle,
    shopeeEvidence: input.shopeeEvidence,
    malaysiaMarket: {
      officialRrp: input.marketEvidence.officialRrp,
      medianMarketPrice: input.marketEvidence.medianMarketPrice,
      lowestCrediblePrice: input.marketEvidence.lowestCrediblePrice,
      observationCount: input.marketEvidence.observationCount,
      confidence: input.marketEvidence.confidence,
    },
    comparison: input.comparison,
  };

  const result = await callDeepSeekChatJSON({
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: JSON.stringify(compact),
    maxOutputTokens: DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS,
    timeoutMs: DEEPSEEK_JUDGE_TIMEOUT_MS,
    thinking: { type: "disabled" },
    operation: "shopee_market_deal_judge",
  });

  if (result.status !== "ok" || !result.content) {
    return AI_UNAVAILABLE_VERDICT;
  }

  const parsed = parseJudgeContent(result.content);

  return parsed ?? AI_UNAVAILABLE_VERDICT;
}

export interface BuildShopeeMarketAwareJudgeInput {
  productTitle: string;
  shopeeEvidence: ShopeeMarketJudgeShopeeEvidence;
}

/** Injectable for tests. Defaults to the real (Cheapskit-existing-data-only, see that module's own audited-gap doc) provider. */
export interface BuildShopeeMarketAwareJudgeOptions {
  fetchMarketObservations?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
}

/**
 * A `DealJudge` plus the deterministic market evidence/comparison it was
 * built from — callers that only need `.evaluate()` (the shared
 * `runShopeeDealPipeline`) can treat this as a plain `DealJudge`; callers
 * that also need to PERSIST the benchmark for admin transparency (task
 * section 17) read `marketEvidence`/`comparison` directly rather than
 * recomputing them.
 */
export interface ShopeeMarketAwareJudge extends DealJudge {
  readonly marketEvidence: MarketBenchmarkResult;
  readonly comparison: ShopeeVsMarketComparison;
}

/**
 * Builds a `DealJudge`-conforming adapter: derives product identity from
 * the title, fetches Malaysia market observations (existing-Cheapskit-data
 * provider only — see that module's own doc for the acquisition gap),
 * computes the benchmark + comparison deterministically, and returns an
 * object whose `.evaluate()` calls judgeShopeeDealWithMarketContext with
 * that bundle — ignoring the plain `DealJudgeInput` it's handed (this
 * function already captured everything it needs via closure).
 *
 * Falls back to a NO-market-context evaluate() (still calls DeepSeek, just
 * without malaysiaMarket/comparison — equivalent to
 * `confidence: "INSUFFICIENT_EVIDENCE"`) when product identity confidence
 * is LOW (task section 7: "If model confidence is low:
 * MARKET_MATCH_UNCERTAIN. Do not compare unrelated products.") — the
 * market layer simply contributes nothing rather than guessing.
 */
export async function buildShopeeMarketAwareJudge(
  input: BuildShopeeMarketAwareJudgeInput,
  options: BuildShopeeMarketAwareJudgeOptions = {}
): Promise<ShopeeMarketAwareJudge> {
  const identity = extractShopeeProductIdentity(input.productTitle);

  const fetchObservations = options.fetchMarketObservations ?? createExistingCheapskitDataProvider().fetchObservations;

  const marketEvidence =
    identity.confidence === "LOW"
      ? computeMarketBenchmark([])
      : computeMarketBenchmark(
          (await fetchObservations({ brand: identity.brand, model: identity.model, variant: identity.variant })).observations
        );

  const comparison = computeShopeeVsMarketComparison(
    { sellerOriginalPrice: input.shopeeEvidence.sellerOriginalPrice, baseProductPrice: input.shopeeEvidence.baseProductPrice },
    marketEvidence
  );

  return {
    async evaluate(): Promise<DealJudgeVerdict> {
      return judgeShopeeDealWithMarketContext({
        productTitle: input.productTitle,
        shopeeEvidence: input.shopeeEvidence,
        marketEvidence,
        comparison,
      });
    },
    marketEvidence,
    comparison,
  };
}
