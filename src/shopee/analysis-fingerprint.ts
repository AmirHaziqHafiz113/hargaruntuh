/**
 * Deterministic fingerprint over the FACTS that influence DealJudge's
 * verdict — task Part B section 10. Two analyses whose fingerprints match
 * are, by construction, asking DeepSeek to judge the exact same commercial
 * situation twice; that second call is pure waste ("CODE HANDLES FACTS, AI
 * HANDLES MEANING — do not pay AI to re-judge identical facts").
 *
 * Deliberately EXCLUDES anything that can change without the underlying
 * facts changing: timestamps (observedAt/judgedAt/verifiedAt), captureId,
 * queue item ids, Tavily snippets, HTML, logging metadata. Including any of
 * those would make the fingerprint change on every call regardless of
 * whether the judge's INPUT actually changed, defeating the cache entirely.
 *
 * Canonicalization is a plain recursive key-sort + stable array ordering
 * (observations sorted by url) before JSON-stringifying and hashing — no
 * external dependency, no library-specific stable-stringify needed for this
 * shape.
 */

import { createHash } from "node:crypto";

export interface AnalysisFingerprintObservation {
  merchantName: string;
  url: string;
  price: number;
  identityConfidence: string;
}

export interface AnalysisFingerprintInput {
  /** Canonical product identity — marketplace + external ids + variant, never a display title (a title can be re-worded without the product changing). */
  marketplaceSlug: string;
  externalProductId: string;
  externalMerchantId: string;
  variantId: string;
  currentPrice: number;
  availability: string | null;
  medianRetailPrice: number | null;
  lowestRetailPrice: number | null;
  sellerListedOriginalPrice: number | null;
  marketConfidence: string;
  /** Accepted retailer evidence — order-independent by design (sorted internally). */
  acceptedRetailerEvidence: AnalysisFingerprintObservation[];
  cheaperElsewhere: boolean;
  discountPercent: number | null;
  savingsAmount: number | null;
}

function sortObservations(observations: AnalysisFingerprintObservation[]): AnalysisFingerprintObservation[] {
  return [...observations]
    .map((o) => ({ merchantName: o.merchantName, url: o.url, price: o.price, identityConfidence: o.identityConfidence }))
    .sort((a, b) => a.url.localeCompare(b.url));
}

/** Recursively sorts object keys so two structurally-identical-but-differently-ordered inputs hash identically. */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }

  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const result: Record<string, unknown> = {};

    for (const key of sortedKeys) {
      result[key] = canonicalize(record[key]);
    }

    return result;
  }

  return value;
}

/**
 * Same meaningful facts -> same fingerprint, regardless of call order or
 * incidental formatting. Pure, synchronous, never throws.
 */
export function computeAnalysisFingerprint(input: AnalysisFingerprintInput): string {
  const canonicalInput = {
    marketplaceSlug: input.marketplaceSlug,
    externalProductId: input.externalProductId,
    externalMerchantId: input.externalMerchantId,
    variantId: input.variantId,
    currentPrice: input.currentPrice,
    availability: input.availability,
    medianRetailPrice: input.medianRetailPrice,
    lowestRetailPrice: input.lowestRetailPrice,
    sellerListedOriginalPrice: input.sellerListedOriginalPrice,
    marketConfidence: input.marketConfidence,
    acceptedRetailerEvidence: sortObservations(input.acceptedRetailerEvidence),
    cheaperElsewhere: input.cheaperElsewhere,
    discountPercent: input.discountPercent,
    savingsAmount: input.savingsAmount,
  };

  const canonicalJson = JSON.stringify(canonicalize(canonicalInput));

  return createHash("sha256").update(canonicalJson).digest("hex");
}
