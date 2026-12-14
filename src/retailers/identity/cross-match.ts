/**
 * Cross-retailer product identity — a pure, deterministic CLASSIFICATION built on the existing identity primitives
 * (catalog/product-identity tokens + variant-conflict, and Stage 11's model-code extraction). It does not merge anything:
 * persistence still goes through resolveCanonicalProductIdentity. This answers "are these two retailer titles the same
 * sellable product?" for comparison and evidence.
 *
 *   MATCH           same brand AND the same exact model code, no variant conflict
 *   POSSIBLE_MATCH  compatible and similar but not provable (e.g. only one side names the code, or titles only)
 *   AMBIGUOUS       similar but under-determined — never merged, never used as evidence
 *   NO_MATCH        different brand / model code / capacity / generation / pack / colour
 *
 * An exact model code dominates title similarity in BOTH directions: a different code is NO_MATCH however similar the
 * titles, and similar titles alone can never reach MATCH.
 */

import { detectVariantConflict } from "@/catalog/product-identity/variant-conflict";
import { modelTokenOverlap, normalizeProductIdentity } from "@/catalog/product-identity/tokens";
import { extractModelCode, extractShopeeProductIdentity, normalizeModelCode } from "@/shopee/product-identity";

export type CrossMatchResult = "MATCH" | "POSSIBLE_MATCH" | "AMBIGUOUS" | "NO_MATCH";

export type CrossMatchBasis =
  | "model_code_exact"
  | "model_code_differs"
  | "model_code_missing_one_side"
  | "brand_differs"
  | "variant_conflict"
  | "colour_differs"
  | "title_similarity_high"
  | "title_similarity_medium"
  | "title_similarity_low"
  | "no_brand";

export interface CrossMatchInput {
  title: string;
  brand?: string | null;
}

export interface CrossMatchOutcome {
  result: CrossMatchResult;
  basis: CrossMatchBasis;
  reasons: string[];
  /** Title token overlap 0..1 (informational; never decisive for MATCH). */
  overlap: number;
}

const HIGH_OVERLAP = 0.8;
const MEDIUM_OVERLAP = 0.5;
const MIN_SHARED_TOKENS = 2;

export function classifyCrossRetailerMatch(a: CrossMatchInput, b: CrossMatchInput): CrossMatchOutcome {
  const ia = normalizeProductIdentity(a.title, a.brand);
  const ib = normalizeProductIdentity(b.title, b.brand);
  const overlap = modelTokenOverlap(ia, ib);

  if (ia.brand && ib.brand && ia.brand !== ib.brand) return { result: "NO_MATCH", basis: "brand_differs", reasons: [`brand ${ia.brand} vs ${ib.brand}`], overlap };

  const conflict = detectVariantConflict(ia, ib);

  if (conflict.conflict) return { result: "NO_MATCH", basis: "variant_conflict", reasons: conflict.reasons, overlap };

  const colourA = extractShopeeProductIdentity(a.title).variant;
  const colourB = extractShopeeProductIdentity(b.title).variant;

  if (colourA && colourB && colourA !== colourB) return { result: "NO_MATCH", basis: "colour_differs", reasons: [`${colourA} vs ${colourB}`], overlap };

  const codeA = extractModelCode(a.title);
  const codeB = extractModelCode(b.title);

  if (codeA && codeB) {
    if (normalizeModelCode(codeA) !== normalizeModelCode(codeB)) return { result: "NO_MATCH", basis: "model_code_differs", reasons: [`${codeA} vs ${codeB}`], overlap };

    // Same exact code. Brand must be KNOWN and equal to call it a MATCH; otherwise the code alone is only a strong hint.
    return ia.brand && ib.brand
      ? { result: "MATCH", basis: "model_code_exact", reasons: [`model code ${codeA}`], overlap }
      : { result: "POSSIBLE_MATCH", basis: "no_brand", reasons: ["same model code but the brand is not established on both sides"], overlap };
  }

  if (codeA || codeB) {
    // One title names an exact code, the other does not: similar at best, never provable.
    return overlap >= MEDIUM_OVERLAP
      ? { result: "POSSIBLE_MATCH", basis: "model_code_missing_one_side", reasons: ["only one title carries the exact model code"], overlap }
      : { result: "NO_MATCH", basis: "title_similarity_low", reasons: ["only one title carries a model code and the titles barely overlap"], overlap };
  }

  const shared = ia.modelTokens.filter((token) => ib.modelTokens.includes(token)).length;

  if (!ia.brand || !ib.brand) return { result: overlap >= HIGH_OVERLAP && shared >= MIN_SHARED_TOKENS ? "AMBIGUOUS" : "NO_MATCH", basis: "no_brand", reasons: ["brand not established on both sides"], overlap };
  if (overlap >= HIGH_OVERLAP && shared >= MIN_SHARED_TOKENS) return { result: "POSSIBLE_MATCH", basis: "title_similarity_high", reasons: ["no exact model code on either side; titles are very similar"], overlap };
  if (overlap >= MEDIUM_OVERLAP) return { result: "AMBIGUOUS", basis: "title_similarity_medium", reasons: ["titles overlap but cannot be told apart"], overlap };

  return { result: "NO_MATCH", basis: "title_similarity_low", reasons: ["titles share too little"], overlap };
}

/** The listings of one retailer-comparison group may only use MATCH (and, for display, POSSIBLE_MATCH) members. */
export function isEvidenceGradeMatch(result: CrossMatchResult): boolean {
  return result === "MATCH";
}
