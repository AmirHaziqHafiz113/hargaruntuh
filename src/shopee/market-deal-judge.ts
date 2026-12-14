/**
 * Shopee market-aware DealJudge: judges commercial worth from
 * ALREADY-COMPUTED Malaysia-retail-benchmark evidence, WITHOUT changing
 * website semantics — `src/watcher/types.ts`'s shared `DealJudgeInput`/
 * `DealJudgeEvidenceType`/`DealJudge` contract used by the website watcher
 * pipeline is completely untouched by this file.
 *
 * How: this is a SEPARATE, Shopee-only DeepSeek call (its own system
 * prompt, its own compact input shape), wrapped as an ADAPTER object that
 * still satisfies the shared `DealJudge` interface (`evaluate(input):
 * Promise<DealJudgeVerdict>`) so `runShopeeDealPipeline` (analyze.ts) needs
 * ZERO changes to its judge-calling code. The plain `DealJudgeInput` the
 * pipeline still builds and passes in is ignored by this adapter (it
 * already has the real facts via closure); it exists only so the adapter
 * satisfies the interface shape callers already depend on.
 *
 * "CODE HANDLES FACTS, AI HANDLES MEANING": every number below (seller
 * discount %, retail median, real discount %, confidence) is computed
 * deterministically BEFORE this call — see market-qualify.ts,
 * market/benchmark.ts, and market/comparison.ts. DeepSeek never calculates
 * arithmetic and never invents a nationwide price; it only weighs the
 * ALREADY-COMPUTED evidence and explains its verdict in plain language.
 */

import "server-only";

import { DEEPSEEK_JUDGE_MAX_OUTPUT_TOKENS, DEEPSEEK_JUDGE_TIMEOUT_MS, MAX_JUDGE_REASON_LENGTH } from "@/ai/deal-judge/config";
import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import type { DealJudge, DealJudgeVerdict, DealJudgeVerdictLabel } from "@/watcher/types";
import { DEAL_JUDGE_VERDICTS } from "@/watcher/types";

import type { MarketBenchmarkResult } from "./market/benchmark";
import type { ShopeeVsMarketComparison } from "./market/comparison";
import type { ShopeeMarketQualification } from "./market-qualify";

const SYSTEM_PROMPT = `You are Cheapskit's Shopee Deal Judge. Every candidate you are given has ALREADY passed deterministic numeric qualification — your job is judging commercial worth, never re-checking whether a discount itself is genuine.

Cheapskit's core question is NOT "is Shopee claiming a discount?" — it is "how cheap is this Shopee offer compared with what this exact product actually costs from credible retailers in Malaysia?" The Malaysia retail comparison is the PRIMARY signal; Shopee's own seller-claimed discount is optional, secondary context only.

Rules, followed strictly:
- Use ONLY the supplied structured evidence. Never invent, search for, guess, or "recall" a nationwide Malaysian price, an official RRP, or any retailer's price that was not given to you. If a price is missing, treat it as missing — never fill it in.
- "sellerClaimedDiscountPercent" (when present at all — Shopee's own reference price is OPTIONAL and may be entirely absent) is the seller's OWN claim against their OWN declared reference price. It must NEVER determine your score by itself — a huge seller-claimed markdown with a weak or absent real-market saving is NOT a strong deal, and a modest or absent seller claim alongside a large real-market saving CAN still be a strong deal.
- The nationwide retail comparison (realDiscountPercent, vsLowestRetailDiscountPercent, vsRrpDiscountPercent) should carry MAJOR weight in your score whenever market confidence is HIGH or MEDIUM — this is Cheapskit's primary value proposition.
- "qualifier": "AFTER_VOUCHER" means the Shopee price shown is CONDITIONAL on a voucher the buyer may or may not receive — you may still judge worth from it, but your reason must make this conditionality explicit (e.g. "with an applicable voucher"), never state it as an unconditional price.
- When market confidence is LOW, say so plainly and describe the evidence as "limited" rather than "typical" — still usable, just weaker. When market confidence is MARKET_MATCH_UNCERTAIN or INSUFFICIENT_EVIDENCE, there is no usable market comparison at all: reduce your confidence in the verdict accordingly, judge conservatively from whatever Shopee-side evidence exists, and say plainly that no reliable market comparison exists — never claim one anyway.
- When an "intelligence" object is present it is Cheapskit's own deterministic evidence summary (reference price and source, confidence, historical position such as a 90-day low, retailer count). Treat its numbers as facts: you may weigh commercial attractiveness and context, but never contradict them or claim evidence it does not state (for example never call something a historical low unless historicalPosition says so).
- Keep the reason short (one or two sentences, plain text), and EXPLAIN the market comparison when evidence allows it (e.g. "Shopee shows RM88.91 with an applicable voucher, and comparable Malaysian retailers sell this around RM259 — that is about 66% below the typical retail price.").

Verdicts:
- IGNORE: technically a deal, but not worth Cheapskit publishing.
- WATCH: potentially interesting but not strong enough yet — keep monitoring internally.
- STRONG_DEAL: worth publishing.

Return JSON only. No prose, no markdown fences, no explanation outside the JSON object. Respond in EXACTLY this shape:
{"verdict":"IGNORE"|"WATCH"|"STRONG_DEAL","score":<integer 0-100>,"reason":"<short reason>"}`;

export type ShopeePriceQualifier = "NORMAL" | "AFTER_VOUCHER" | "UNKNOWN";

export interface ShopeeMarketJudgeShopeeEvidence {
  price: number;
  qualifier: ShopeePriceQualifier;
  /** Optional (task: "Shopee seller Original Price is OPTIONAL information only") — secondary context, never the primary discount driver. */
  sellerOriginalPrice: number | null;
}

interface CompactMarketJudgeInput {
  title: string;
  shopee: ShopeeMarketJudgeShopeeEvidence;
  malaysia: {
    officialRrp: number | null;
    medianRetail: number | null;
    lowestRetail: number | null;
    retailerCount: number;
    confidence: MarketBenchmarkResult["confidence"];
  };
  /** Merchant names + prices ONLY — judgment context, never a citation DeepSeek can echo as if it found the source itself. */
  sources: Array<{ merchant: string; price: number }>;
  intelligence?: JudgeIntelligenceSummary;
  derived: {
    sellerClaimedDiscountPercent: number | null;
    realDiscountPercent: number | null;
    realSavings: number | null;
    vsLowestRetailDiscountPercent: number | null;
    vsLowestRetailSavings: number | null;
    vsRrpDiscountPercent: number | null;
    vsRrpSavings: number | null;
  };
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

/** Deterministic evidence summary handed to the judge. The judge may weigh qualitative context; it cannot change these numbers or the safety gate (the pipeline never reaches the judge when the gate is false). */
export interface JudgeIntelligenceSummary {
  referencePrice: number | null;
  referenceSource: string;
  confidence: string;
  dealConfidence: string;
  discountVsReferencePct: number | null;
  historicalPosition: string;
  marketRetailerCount: number;
  median90d: number | null;
  historicalLow90d: number | null;
  historyQuality: string;
}

export interface ShopeeMarketJudgeInput {
  productTitle: string;
  priceIntelligence?: JudgeIntelligenceSummary;
  shopeeEvidence: ShopeeMarketJudgeShopeeEvidence;
  marketEvidence: MarketBenchmarkResult;
  comparison: ShopeeVsMarketComparison;
}

/**
 * Calls DeepSeek once with the compact Shopee + Malaysia-retail evidence
 * bundle. The low-level call — see buildShopeeMarketJudge below for the
 * DealJudge-conforming adapter runShopeeDealPipeline actually uses.
 */
export async function judgeShopeeDealWithMarketContext(input: ShopeeMarketJudgeInput): Promise<DealJudgeVerdict> {
  const compact: CompactMarketJudgeInput = {
    title: input.productTitle,
    shopee: input.shopeeEvidence,
    malaysia: {
      officialRrp: input.marketEvidence.officialRrp,
      medianRetail: input.marketEvidence.medianRetailPrice,
      lowestRetail: input.marketEvidence.lowestRetailPrice,
      retailerCount: input.marketEvidence.retailerCount,
      confidence: input.marketEvidence.confidence,
    },
    sources: input.marketEvidence.observations
      .filter((observation) => observation.sourceType !== "OFFICIAL_MY_RRP")
      .map((observation) => ({ merchant: observation.merchantName, price: observation.price })),
    ...(input.priceIntelligence ? { intelligence: input.priceIntelligence } : {}),
    derived: {
      sellerClaimedDiscountPercent: input.comparison.sellerClaimedDiscountPercent,
      realDiscountPercent: input.comparison.realDiscountPercent,
      realSavings: input.comparison.realSavings,
      vsLowestRetailDiscountPercent: input.comparison.vsLowestRetailDiscountPercent,
      vsLowestRetailSavings: input.comparison.vsLowestRetailSavings,
      vsRrpDiscountPercent: input.comparison.vsRrpDiscountPercent,
      vsRrpSavings: input.comparison.vsRrpSavings,
    },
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

/**
 * Wraps an ALREADY-COMPUTED qualification (market-qualify.ts) plus the
 * Shopee-side evidence into a `DealJudge`-conforming adapter —
 * `runShopeeDealPipeline` (analyze.ts) computes `qualification` exactly
 * ONCE (needed regardless, to decide the qualification reference price)
 * and reuses it here, so this NEVER triggers a second market-data fetch.
 */
export function buildShopeeMarketJudge(
  productTitle: string,
  shopeeEvidence: ShopeeMarketJudgeShopeeEvidence,
  qualification: Pick<ShopeeMarketQualification, "marketEvidence" | "comparison">,
  priceIntelligence?: JudgeIntelligenceSummary
): DealJudge {
  return {
    async evaluate(): Promise<DealJudgeVerdict> {
      return judgeShopeeDealWithMarketContext({
        productTitle,
        shopeeEvidence,
        marketEvidence: qualification.marketEvidence,
        comparison: qualification.comparison,
        ...(priceIntelligence ? { priceIntelligence } : {}),
      });
    },
  };
}
