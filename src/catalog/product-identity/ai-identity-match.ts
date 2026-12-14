/**
 * DeepSeek "same exact product variant?" resolver for genuinely AMBIGUOUS
 * canonical-identity comparisons only (task Part C section 5: "CODE HANDLES
 * FACTS. AI HANDLES MEANING" — used only once deterministic matching has
 * already narrowed to a small ambiguous candidate set, never as a first
 * pass, and never consulted when a hard variant conflict already exists —
 * enforced by the caller, resolve-canonical-product-identity.ts, which
 * never calls this for a candidate detectVariantConflict already rejected).
 *
 * Reuses this codebase's existing DeepSeek plumbing/prompt shape
 * (src/shopee/market/retail-matching.ts's resolveAmbiguousRetailMatchWithAI)
 * rather than inventing new client code — same 3-valued outcome contract,
 * same "not configured/failed/malformed -> UNCERTAIN -> caller must reject"
 * safety rule. That module stays untouched; this is a separate, canonical-
 * dedup-scoped instance of the same pattern (its own system prompt, its own
 * `operation` log tag), not a source-specific reuse.
 */

import "server-only";

import { createHash } from "node:crypto";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { getEnforcingRequestMeter } from "@/lib/observability/request-meter";

const DEEPSEEK_MATCH_TIMEOUT_MS = 12_000;
const DEEPSEEK_MATCH_MAX_OUTPUT_TOKENS = 200;

export type CanonicalAiOutcome = "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN" | "UNAVAILABLE";

const SYSTEM_PROMPT = `You resolve whether two product titles from possibly different online retailers refer to the EXACT SAME real-world product and variant — never a similar or related one.

Rules:
- You are given only two titles and their structured identity evidence (brand, model tokens). Never prices.
- Judge SAME_PRODUCT only when confident the titles describe the identical model and variant.
- A different model number, or a materially different variant is DIFFERENT_PRODUCT.
- If you cannot tell confidently, answer UNCERTAIN — never guess.

Return JSON only, in EXACTLY this shape: {"outcome":"SAME_PRODUCT"|"DIFFERENT_PRODUCT"|"UNCERTAIN","reason":"<short reason>"}`;

function isOutcome(value: unknown): value is "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN" {
  return value === "SAME_PRODUCT" || value === "DIFFERENT_PRODUCT" || value === "UNCERTAIN";
}

function parseContent(content: string): "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN" | null {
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

  return isOutcome(outcome) ? outcome : null;
}

export interface CanonicalIdentityEvidence {
  title: string;
  brand: string | null;
  modelTokens: string[];
}

/** Never throws. A not-configured/failed/malformed DeepSeek call resolves to UNAVAILABLE, which the caller treats as AMBIGUOUS (never auto-merged). */
/** One identity check = the DeepSeek request + its usage-ledger insert. (A retry is separately gated by the DeepSeek client.) */
export const IDENTITY_AI_REQUEST_COST = 2;

/** On a metered (Workers Free) invocation, at most this many identity checks are made — optional evidence needs the rest. */
export const IDENTITY_AI_MAX_CALLS_PER_INVOCATION = 2;

export async function resolveAmbiguousCanonicalIdentityWithAI(
  a: CanonicalIdentityEvidence,
  b: CanonicalIdentityEvidence
): Promise<CanonicalAiOutcome> {
  // Optional work: on a metered invocation only run it if the capacity reserved for mandatory steps
  // stays intact. Refusal is "UNAVAILABLE", which the resolver already treats as no match (a new
  // product is created — fail closed, mergeable later), and which is never cached.
  const meter = getEnforcingRequestMeter();

  if (meter && !meter.tryOptionalCall("identity_ai", IDENTITY_AI_REQUEST_COST, IDENTITY_AI_MAX_CALLS_PER_INVOCATION)) {
    return "UNAVAILABLE";
  }

  const userPrompt = JSON.stringify({
    titleA: a.title,
    identityA: { brand: a.brand, modelTokens: a.modelTokens },
    titleB: b.title,
    identityB: { brand: b.brand, modelTokens: b.modelTokens },
  });

  const result = await callDeepSeekChatJSON({
    systemPrompt: SYSTEM_PROMPT,
    userPrompt,
    maxOutputTokens: DEEPSEEK_MATCH_MAX_OUTPUT_TOKENS,
    timeoutMs: DEEPSEEK_MATCH_TIMEOUT_MS,
    thinking: { type: "disabled" },
    operation: "canonical_product_identity_match",
  });

  if (result.status !== "ok" || !result.content) {
    return "UNAVAILABLE";
  }

  return parseContent(result.content) ?? "UNCERTAIN";
}

/** Deterministic fingerprint of an identity-comparison pair — order-independent, so A-vs-B and B-vs-A share one cache entry. */
export function computeIdentityPairFingerprint(a: CanonicalIdentityEvidence, b: CanonicalIdentityEvidence): string {
  const canon = (evidence: CanonicalIdentityEvidence) =>
    JSON.stringify({ brand: evidence.brand?.toLowerCase() ?? null, modelTokens: [...evidence.modelTokens].sort() });

  const [first, second] = [canon(a), canon(b)].sort();

  return createHash("sha256").update(`${first}::${second}`).digest("hex");
}

/**
 * Process-local memoization (task section 5: "cache AI identity decisions
 * using a deterministic fingerprint so unchanged identity comparisons do
 * not repeatedly consume DeepSeek"). Deliberately in-memory, not a new DB
 * table — this task's own instruction is to prefer no migration; an
 * in-process cache already removes repeat DeepSeek calls WITHIN one
 * ingestion batch/run (the case that actually matters — re-scanning the
 * same retailer page repeatedly in one process), while a cold restart
 * simply re-asks DeepSeek once more rather than trusting stale disk state.
 */
const aiDecisionCache = new Map<string, CanonicalAiOutcome>();

export function getCachedAiIdentityDecision(fingerprint: string): CanonicalAiOutcome | null {
  return aiDecisionCache.get(fingerprint) ?? null;
}

export function setCachedAiIdentityDecision(fingerprint: string, outcome: CanonicalAiOutcome): void {
  aiDecisionCache.set(fingerprint, outcome);
}

/** Test-only reset so cache state never leaks between test files. */
export function __resetAiIdentityCacheForTests(): void {
  aiDecisionCache.clear();
}
