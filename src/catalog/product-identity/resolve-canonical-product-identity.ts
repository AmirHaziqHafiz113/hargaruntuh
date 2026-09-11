/**
 * The ONE shared canonical product identity resolver (task Part C section
 * 3) — every production path that may create a `products` row calls this
 * BEFORE creating one. Source-independent by construction: the input type
 * below has no marketplace/source/hostname field, so this module has no
 * way to treat two sources as inherently different products (task section
 * 8 — verified structurally by no-source-specific-identity.test.ts).
 *
 * Deterministic-first (task section 5): GTIN (Level 1) -> exact
 * brand+model (Level 2) -> variant-conflict-gated normalized tokens
 * (Level 3/4) -> AI only for a genuinely small ambiguous set. AI can never
 * override a hard variant conflict — detectVariantConflict always runs
 * first and permanently excludes a conflicting candidate before AI is ever
 * consulted for it.
 */

import "server-only";

import {
  computeIdentityPairFingerprint,
  getCachedAiIdentityDecision,
  resolveAmbiguousCanonicalIdentityWithAI,
  setCachedAiIdentityDecision,
  type CanonicalAiOutcome,
  type CanonicalIdentityEvidence,
} from "./ai-identity-match";
import { modelTokenOverlap, normalizeProductIdentity, type NormalizedProductIdentity } from "./tokens";
import { detectVariantConflict } from "./variant-conflict";

export const CANONICAL_MATCH_RESULTS = ["EXACT_MATCH", "HIGH_CONFIDENCE_MATCH", "AMBIGUOUS", "CONFLICT", "NO_MATCH"] as const;
export type CanonicalMatchResult = (typeof CANONICAL_MATCH_RESULTS)[number];

export type CanonicalMatchBasis =
  | "gtin"
  | "brand_model_exact"
  | "normalized_tokens"
  | "ai_same_product"
  | "variant_conflict"
  | "ambiguous_candidates"
  | "no_candidates";

/** A bounded, pre-narrowed candidate — never the whole catalogue (task section 7). */
export interface CanonicalProductCandidate {
  id: string;
  name: string;
  brand: string | null;
  /** Optional — no schema column exists today (see the audit); forward-compatible for when one does. */
  gtin?: string | null;
}

export interface ResolveCanonicalProductIdentityInput {
  title: string;
  brand?: string | null;
  /** Optional — validated/normalized by the caller; malformed arbitrary numbers must never reach here as a GTIN (task section 4 Level 1). */
  gtin?: string | null;
  candidates: readonly CanonicalProductCandidate[];
}

export interface ResolveCanonicalProductIdentityResult {
  result: CanonicalMatchResult;
  matchedProductId: string | null;
  confidence: "EXACT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
  basis: CanonicalMatchBasis;
  /** Human-readable reasons a candidate was rejected — never merged silently. */
  conflicts: string[];
  candidateCount: number;
  normalized: NormalizedProductIdentity;
}

/** Above this token-overlap ratio, a non-conflicting candidate is worth an AI check; below it, two titles just don't share enough real content to justify one (task section 5: "small ambiguous candidate set", never every candidate). */
const AI_CONSIDERATION_MIN_OVERLAP = 0.34;
/** Never send more than this many candidates to DeepSeek for one resolution — bounds cost regardless of how large the narrowed candidate set is. */
const MAX_AI_CANDIDATES = 3;

interface ScoredCandidate {
  candidate: CanonicalProductCandidate;
  normalized: NormalizedProductIdentity;
  overlap: number;
}

export interface ResolveCanonicalProductIdentityOptions {
  /** Injectable for tests — defaults to the real DeepSeek resolver. */
  resolveAmbiguous?: typeof resolveAmbiguousCanonicalIdentityWithAI;
}

export async function resolveCanonicalProductIdentity(
  input: ResolveCanonicalProductIdentityInput,
  options: ResolveCanonicalProductIdentityOptions = {}
): Promise<ResolveCanonicalProductIdentityResult> {
  const normalized = normalizeProductIdentity(input.title, input.brand);
  const gtin = normalizeGtin(input.gtin);

  if (input.candidates.length === 0) {
    return {
      result: "NO_MATCH",
      matchedProductId: null,
      confidence: "NONE",
      basis: "no_candidates",
      conflicts: [],
      candidateCount: 0,
      normalized,
    };
  }

  // -------------------------------------------------------------------
  // Level 1 — GLOBAL IDENTIFIER (GTIN/EAN/UPC/ISBN)
  // -------------------------------------------------------------------
  if (gtin) {
    const gtinMatch = input.candidates.find((candidate) => normalizeGtin(candidate.gtin) === gtin);

    if (gtinMatch) {
      return {
        result: "EXACT_MATCH",
        matchedProductId: gtinMatch.id,
        confidence: "EXACT",
        basis: "gtin",
        conflicts: [],
        candidateCount: input.candidates.length,
        normalized,
      };
    }
  }

  // -------------------------------------------------------------------
  // Levels 2/3 — brand+exact model, gated by hard variant conflicts
  // -------------------------------------------------------------------
  const scored: ScoredCandidate[] = [];
  const exactMatches: ScoredCandidate[] = [];
  const conflictReasons: string[] = [];

  for (const candidate of input.candidates) {
    const candidateNormalized = normalizeProductIdentity(candidate.name, candidate.brand);
    const variantConflict = detectVariantConflict(normalized, candidateNormalized);

    if (variantConflict.conflict) {
      conflictReasons.push(...variantConflict.reasons.map((reason) => `${candidate.id}: ${reason}`));
      continue;
    }

    const sameBrand = normalized.brand !== null && normalized.brand === candidateNormalized.brand;

    if (sameBrand && normalized.normalizedModel.length > 0 && normalized.normalizedModel === candidateNormalized.normalizedModel) {
      exactMatches.push({ candidate, normalized: candidateNormalized, overlap: 1 });
      continue;
    }

    const overlap = modelTokenOverlap(normalized, candidateNormalized);

    if ((sameBrand || (normalized.brand === null && candidateNormalized.brand === null)) && overlap >= AI_CONSIDERATION_MIN_OVERLAP) {
      scored.push({ candidate, normalized: candidateNormalized, overlap });
    }
  }

  const exactModelMatchCount = exactMatches.length;
  const exactModelMatch = exactMatches[0]?.candidate ?? null;

  // Exactly one non-conflicting exact brand+model match -> HIGH_CONFIDENCE_MATCH.
  // More than one (rare — two existing products share the same normalized
  // model, itself a pre-existing duplicate) is deliberately downgraded to
  // AMBIGUOUS rather than guessing which one is "correct" (task section 6:
  // "prefer false-negative matching over false-positive merging").
  if (exactModelMatchCount === 1 && exactModelMatch) {
    return {
      result: "HIGH_CONFIDENCE_MATCH",
      matchedProductId: exactModelMatch.id,
      confidence: "HIGH",
      basis: "brand_model_exact",
      conflicts: conflictReasons,
      candidateCount: input.candidates.length,
      normalized,
    };
  }

  const ambiguousPool = exactModelMatchCount > 1 ? [...exactMatches, ...scored] : scored;

  if (exactModelMatchCount > 1 || ambiguousPool.length > 0) {
    // -------------------------------------------------------------------
    // Level 5 (task section 5) — AI only for a small, genuinely ambiguous set
    // -------------------------------------------------------------------
    const topCandidates = [...ambiguousPool].sort((a, b) => b.overlap - a.overlap).slice(0, MAX_AI_CANDIDATES);

    if (topCandidates.length > 0 && topCandidates.length <= MAX_AI_CANDIDATES) {
      const evidenceA: CanonicalIdentityEvidence = { title: input.title, brand: normalized.brand, modelTokens: normalized.modelTokens };
      const resolveAmbiguous = options.resolveAmbiguous ?? resolveAmbiguousCanonicalIdentityWithAI;

      for (const entry of topCandidates) {
        const evidenceB: CanonicalIdentityEvidence = {
          title: entry.candidate.name,
          brand: entry.normalized.brand,
          modelTokens: entry.normalized.modelTokens,
        };

        const fingerprint = computeIdentityPairFingerprint(evidenceA, evidenceB);
        const cached = getCachedAiIdentityDecision(fingerprint);
        // Fail-closed (production-safety hardening pass, task section 5):
        // resolveAmbiguousCanonicalIdentityWithAI's own contract is "never
        // throws" (a DeepSeek timeout/malformed-output/not-configured call
        // resolves to UNAVAILABLE), but this try/catch is a defensive
        // second layer against a caller-supplied `options.resolveAmbiguous`
        // (or a future change to that contract) throwing — ingestion must
        // never fail, and identity must never be guessed, just because
        // identity AI broke. A thrown/unavailable outcome degrades to
        // AMBIGUOUS for this candidate, same as an explicit UNCERTAIN.
        let outcome: CanonicalAiOutcome;

        if (cached) {
          outcome = cached;
        } else {
          try {
            outcome = await resolveAmbiguous(evidenceA, evidenceB);
          } catch {
            outcome = "UNAVAILABLE";
          }

          // Never cache a failure/unavailable outcome — it reflects a
          // transient AI-side problem, not a real identity decision, and
          // caching it would keep every later comparison of this same pair
          // pinned to AMBIGUOUS for the rest of the process's lifetime even
          // after DeepSeek recovers.
          if (outcome !== "UNAVAILABLE") {
            setCachedAiIdentityDecision(fingerprint, outcome);
          }
        }

        if (outcome === "SAME_PRODUCT") {
          return {
            result: "HIGH_CONFIDENCE_MATCH",
            matchedProductId: entry.candidate.id,
            confidence: "HIGH",
            basis: "ai_same_product",
            conflicts: conflictReasons,
            candidateCount: input.candidates.length,
            normalized,
          };
        }
      }
    }

    return {
      result: "AMBIGUOUS",
      matchedProductId: null,
      confidence: "MEDIUM",
      basis: "ambiguous_candidates",
      conflicts: conflictReasons,
      candidateCount: input.candidates.length,
      normalized,
    };
  }

  if (conflictReasons.length > 0) {
    return {
      result: "NO_MATCH",
      matchedProductId: null,
      confidence: "NONE",
      basis: "variant_conflict",
      conflicts: conflictReasons,
      candidateCount: input.candidates.length,
      normalized,
    };
  }

  return {
    result: "NO_MATCH",
    matchedProductId: null,
    confidence: "NONE",
    basis: "no_candidates",
    conflicts: [],
    candidateCount: input.candidates.length,
    normalized,
  };
}

/** Validates a GTIN/EAN/UPC-shaped code — digits only, 8/12/13/14 characters (the real standard lengths). Anything else (an arbitrary numeric string, a SKU) is never treated as a GTIN (task section 4: "do not treat malformed arbitrary numbers as GTINs"). */
export function normalizeGtin(raw: string | null | undefined): string | null {
  if (!raw) return null;

  const digitsOnly = raw.replace(/[\s-]/g, "");

  if (!/^\d+$/.test(digitsOnly)) return null;
  if (![8, 12, 13, 14].includes(digitsOnly.length)) return null;

  return digitsOnly;
}
