/**
 * Content-based product confirmation (task item 5) — the distinction
 * between "the URL LOOKS like it might be a product" (discovery/classify.ts,
 * evidence-free of page content) and "extraction found CREDIBLE evidence
 * this page actually IS a product" (this module, reusing the Phase 3
 * extractor's own result).
 *
 * A page is a CONFIRMED PRODUCT only when extraction succeeded via the
 * `json-ld` tier — the one tier that, by extract.ts's own construction,
 * only ever succeeds when a schema.org/JSON-LD `Product` node AND a valid
 * `Offer` price were both found (see extract.ts's tier-1 logic). SKU is
 * NOT required for confirmation (extract.ts's json-ld tier already falls
 * back to a canonical-URL identity without one) — but a confirmation DOES
 * carry the same confidence tiering extract.ts already computes (0.9 with
 * a SKU/productID, 0.6 without one), so a confirmed product's caller can
 * still tell which evidence backed it.
 *
 * `meta`/`heuristic` tier extractions are deliberately NOT confirmations —
 * OpenGraph tags and microdata are real signals (Phase 3 still extracts
 * from them), but they are not the schema.org Product+Offer evidence this
 * task's confirmation bar specifically requires. An article that merely
 * mentions a product/price in its text, with no JSON-LD Product node, is
 * exactly the case this is designed to keep OUT of "confirmed".
 */

import type { ExtractPageResult } from "./types";

export interface ProductConfirmation {
  confirmed: boolean;
  reason: string;
}

export function confirmProductExtraction(extraction: ExtractPageResult): ProductConfirmation {
  if (!extraction.ok) {
    return { confirmed: false, reason: "Extraction failed — no reliable title/price evidence found" };
  }

  if (extraction.item.extractionMethod !== "json-ld") {
    return {
      confirmed: false,
      reason: `Extraction used the "${extraction.item.extractionMethod}" tier, not a schema.org/JSON-LD Product + Offer — not confident enough to confirm`,
    };
  }

  return {
    confirmed: true,
    reason: extraction.item.sku
      ? "JSON-LD Product node with a valid Offer price and a retailer SKU"
      : "JSON-LD Product node with a valid Offer price (identity fell back to the canonical URL)",
  };
}
