/**
 * Retail candidate product-identity matching — task's "Product matching
 * (critical)" section. Deterministic first, always; DeepSeek is consulted
 * ONLY to resolve a genuinely ambiguous case (deterministic confidence
 * MEDIUM), and only ever answers SAME_PRODUCT / DIFFERENT_PRODUCT /
 * UNCERTAIN from the two titles it is given — it never sees a price, never
 * invents one, and an UNCERTAIN or unavailable AI call always REJECTS the
 * candidate (never accepted on uncertain evidence).
 *
 * Reuses existing-data-provider.ts's `classifyIdentityConfidence` for the
 * brand/model/color-variant checks it already performs — never a second,
 * independently-written copy of that logic. This module adds exactly one
 * thing that logic does not check: SIZE/CAPACITY/SPEC conflicts ("30L"
 * compressor must not match "20L"/"50L" — task's own example), which no
 * existing matcher in this codebase checks at all.
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";

import { logCostOptimization } from "../cost-optimization-log";
import { computeCandidateIdentityFingerprint, computeSourceIdentityFingerprint } from "./identity-fingerprint";
import { extractSizeTokens, type SizeToken } from "./size-tokens";
import type { IdentityConfidence, MarketPriceQuery } from "./types";
import { candidateNamesModelCode, classifyIdentityConfidence } from "./existing-data-provider";
import type { RetailAcquisitionQuery } from "./retail-types";

const DEEPSEEK_MATCH_TIMEOUT_MS = 12_000;
const DEEPSEEK_MATCH_MAX_OUTPUT_TOKENS = 200;

export { extractSizeTokens, type SizeToken } from "./size-tokens";

/**
 * True when the candidate title mentions the SAME unit as a query token but
 * a DIFFERENT value — e.g. query "30L" vs candidate "20L". A candidate that
 * simply doesn't restate a given unit at all is never treated as conflicting
 * (absence of a size mention is not evidence of a different product).
 */
function hasSizeConflict(queryTokens: SizeToken[], candidateTokens: SizeToken[]): boolean {
  for (const queryToken of queryTokens) {
    const sameUnit = candidateTokens.filter((token) => token.unit === queryToken.unit);

    if (sameUnit.length > 0 && !sameUnit.some((token) => token.value === queryToken.value)) {
      return true;
    }
  }

  return false;
}

export interface DeterministicMatchResult {
  confidence: IdentityConfidence;
  /** Set only when confidence is LOW due to a detected size/capacity conflict — surfaced separately from a plain brand mismatch for diagnostics. */
  sizeConflict: boolean;
}

/**
 * Deterministic-only classification: reuses classifyIdentityConfidence for
 * brand/model/color-variant, then layers the size-conflict check on top.
 * HIGH/MEDIUM/LOW here follow the SAME semantics as market/types.ts's
 * IdentityConfidence — LOW must never be sent to AI (task: AI resolves
 * AMBIGUOUS meaning only, never overrides a clear brand/variant mismatch).
 */
export function classifyRetailCandidateMatch(candidateTitle: string, query: RetailAcquisitionQuery): DeterministicMatchResult {
  const baseQuery: MarketPriceQuery = { brand: query.brand, model: query.model, modelNumber: query.modelNumber ?? null, variant: query.variant ?? null, category: query.category ?? null };
  const base = classifyIdentityConfidence(candidateTitle, baseQuery);

  if (base === "LOW") {
    return { confidence: "LOW", sizeConflict: false };
  }

  const queryTokens = extractSizeTokens(`${query.model ?? ""} ${query.searchName}`);
  const candidateTokens = extractSizeTokens(candidateTitle);

  if (hasSizeConflict(queryTokens, candidateTokens)) {
    return { confidence: "LOW", sizeConflict: true };
  }

  return { confidence: base, sizeConflict: false };
}

/**
 * WHY a deterministic LOW happened, as a fixed word for logs — observational only, it never changes a decision. Lets
 * production tell "retailer title omits the brand" from "different capacity" from "model code not on the page".
 */
export function explainLowIdentity(candidateTitle: string, query: RetailAcquisitionQuery): "brand_missing" | "variant_conflict" | "size_conflict" | "model_code_missing" | "other" {
  const name = candidateTitle.toLowerCase();
  const brand = query.brand?.toLowerCase().trim();

  if (!brand || !name.includes(brand)) return "brand_missing";

  const withoutCode = classifyIdentityConfidence(candidateTitle, { brand: query.brand, model: query.model, variant: query.variant ?? null, category: query.category ?? null });

  if (withoutCode === "LOW") return "variant_conflict";
  if (hasSizeConflict(extractSizeTokens(`${query.model ?? ""} ${query.searchName}`), extractSizeTokens(candidateTitle))) return "size_conflict";
  if (query.modelNumber && !candidateNamesModelCode(name, query.modelNumber)) return "model_code_missing";

  return "other";
}

/**
 * `UNAVAILABLE` is a LOCAL sentinel this module adds — DeepSeek itself never
 * returns it (its own JSON contract is 3-valued, see isAiMatchOutcome
 * below); it distinguishes "the AI call itself failed/wasn't configured"
 * from "the AI genuinely responded but couldn't decide" (UNCERTAIN) for
 * diagnostics — both still reject identically, this is a logging-precision
 * distinction only, never a behavior difference.
 */
export type AiMatchOutcome = "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN" | "UNAVAILABLE";

const AI_MATCH_SYSTEM_PROMPT = `You resolve whether two e-commerce product titles refer to the EXACT SAME sellable product (same model, same capacity/variant) — never a similar or related one.

Rules:
- You are given ONLY two titles and a structured product identity. You are never given, and must never infer, a price.
- Judge SAME_PRODUCT only when you are confident the titles describe the identical model and variant (e.g. same capacity, same color line, same generation).
- A different model number, different capacity/size, or a materially different variant (e.g. "V2 X" vs "V2 Pro", "30L" vs "20L") is DIFFERENT_PRODUCT.
- If you cannot tell confidently either way, answer UNCERTAIN — never guess.

Return JSON only, in EXACTLY this shape: {"outcome":"SAME_PRODUCT"|"DIFFERENT_PRODUCT"|"UNCERTAIN","reason":"<short reason>"}`;

function isAiMatchOutcome(value: unknown): value is AiMatchOutcome {
  return value === "SAME_PRODUCT" || value === "DIFFERENT_PRODUCT" || value === "UNCERTAIN";
}

function parseAiMatchContent(content: string): AiMatchOutcome | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") {
    return null;
  }

  const outcome = (parsed as Record<string, unknown>).outcome;

  return isAiMatchOutcome(outcome) ? outcome : null;
}

/**
 * Resolves an AMBIGUOUS (deterministic MEDIUM) candidate via DeepSeek.
 * Deliberately receives no prices — the model judges title meaning only
 * (task: "AI HANDLES MEANING", never arithmetic, never prices). A
 * not-configured/failed/malformed AI call resolves to UNCERTAIN, which the
 * caller must treat as a reject (never accept on unproven evidence).
 */
export async function resolveAmbiguousRetailMatchWithAI(shopeeTitle: string, candidateTitle: string, query: RetailAcquisitionQuery): Promise<AiMatchOutcome> {
  const userPrompt = JSON.stringify({
    shopeeTitle,
    candidateTitle,
    queriedIdentity: { brand: query.brand, model: query.model, modelNumber: query.modelNumber ?? null, variant: query.variant ?? null },
  });

  const result = await callDeepSeekChatJSON({
    systemPrompt: AI_MATCH_SYSTEM_PROMPT,
    userPrompt,
    maxOutputTokens: DEEPSEEK_MATCH_MAX_OUTPUT_TOKENS,
    timeoutMs: DEEPSEEK_MATCH_TIMEOUT_MS,
    thinking: { type: "disabled" },
    operation: "shopee_retail_candidate_match",
  });

  if (result.status !== "ok" || !result.content) {
    return "UNAVAILABLE";
  }

  return parseAiMatchContent(result.content) ?? "UNCERTAIN";
}

export interface RetailMatchDecision {
  accepted: boolean;
  identityConfidence: IdentityConfidence;
  /**
   * The FINAL matching signal, explicit rather than re-derivable — a
   * downstream gate (e.g. unknown-retailer-verification.ts) must never
   * infer "was this AI-confirmed" from `identityConfidence` alone.
   * "NOT_USED" means the deterministic layer alone decided (HIGH or LOW,
   * AI never consulted).
   */
  aiOutcome: AiMatchOutcome | "NOT_USED";
  reason: string;
}

export interface MatchRetailCandidateOptions {
  /** Injectable for tests. Defaults to the real DeepSeek resolver. */
  resolveAmbiguous?: (shopeeTitle: string, candidateTitle: string, query: RetailAcquisitionQuery) => Promise<AiMatchOutcome>;
  /**
   * Cost-optimization (task Part B section 16): given THIS call's own
   * source+candidate identity fingerprints, return a previously-observed
   * DeepSeek outcome to reuse, or null for "no cached decision — call
   * DeepSeek normally." Only ever consulted for the MEDIUM/ambiguous tier —
   * a deterministic HIGH or LOW result never reaches this at all, matching
   * the task's own "Keep that" instruction for the deterministic gate.
   */
  matchCache?: (sourceIdentityFingerprint: string, candidateIdentityFingerprint: string) => AiMatchOutcome | null;
}

function decisionFromOutcome(outcome: AiMatchOutcome): RetailMatchDecision {
  if (outcome === "SAME_PRODUCT") {
    // MEDIUM + AI-confirmed SAME_PRODUCT is an explicit, successful identity
    // verification — accepted here, and this SAME signal (identityConfidence
    // "MEDIUM" + aiOutcome "SAME_PRODUCT") must be honored by every
    // downstream gate, never re-rejected merely because the ORIGINAL
    // deterministic confidence was MEDIUM.
    return { accepted: true, identityConfidence: "MEDIUM", aiOutcome: "SAME_PRODUCT", reason: "AI-resolved ambiguous title match (SAME_PRODUCT)." };
  }

  const reason =
    outcome === "DIFFERENT_PRODUCT"
      ? "AI-resolved ambiguous title match: DIFFERENT_PRODUCT."
      : outcome === "UNAVAILABLE"
        ? "AI unavailable — rejected, never accepted without proof."
        : "AI match UNCERTAIN — rejected, never accepted on unproven evidence.";

  return { accepted: false, identityConfidence: "LOW", aiOutcome: outcome, reason };
}

/**
 * Full matching decision for one retail candidate: deterministic first
 * (HIGH accepts, LOW rejects, both without ever calling AI); MEDIUM
 * (ambiguous) is the ONLY case that consults DeepSeek, and only
 * SAME_PRODUCT accepts — DIFFERENT_PRODUCT and UNCERTAIN both reject.
 */
export async function matchRetailCandidate(
  shopeeTitle: string,
  candidateTitle: string,
  query: RetailAcquisitionQuery,
  options: MatchRetailCandidateOptions = {}
): Promise<RetailMatchDecision> {
  const deterministic = classifyRetailCandidateMatch(candidateTitle, query);

  if (deterministic.confidence === "HIGH") {
    return { accepted: true, identityConfidence: "HIGH", aiOutcome: "NOT_USED", reason: "Deterministic brand+model match." };
  }

  if (deterministic.confidence === "LOW") {
    return {
      accepted: false,
      identityConfidence: "LOW",
      aiOutcome: "NOT_USED",
      reason: deterministic.sizeConflict ? "Rejected: conflicting capacity/size token (e.g. different L/W/V variant)." : "Rejected: brand or variant mismatch.",
    };
  }

  if (options.matchCache) {
    const sourceFingerprint = computeSourceIdentityFingerprint(query);
    const candidateFingerprint = computeCandidateIdentityFingerprint(candidateTitle);
    const cached = options.matchCache(sourceFingerprint, candidateFingerprint);

    if (cached !== null) {
      logCostOptimization("product-match", "IDENTITY_CACHE_HIT");

      return decisionFromOutcome(cached);
    }
  }

  const resolveAmbiguous = options.resolveAmbiguous ?? resolveAmbiguousRetailMatchWithAI;
  const outcome = await resolveAmbiguous(shopeeTitle, candidateTitle, query);

  return decisionFromOutcome(outcome);
}
