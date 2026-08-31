/**
 * Product-page confirmation (task item A/2) — pure, multi-signal, and
 * DELIBERATELY independent of price: a page is (or isn't) a real product
 * based on structural evidence alone. This is what fixes the root problem
 * a real cross-retailer test exposed — see extract.ts's own doc for the
 * full story — where "no valid price" used to mean "not a product" even
 * for a genuine, confirmed out-of-stock listing.
 *
 * Every signal here is STRUCTURAL (a type declaration, a URL shape, a
 * presence/absence check) — never raw price text. "Article containing a
 * product name/price" and "category page containing many product prices"
 * both correctly fail to confirm here, because price is never one of the
 * inputs at all.
 *
 * Confidence tiers (task item 2's own worked examples):
 *
 *   0.85–0.95  confirmed_product — an explicit STRUCTURED product-type
 *              declaration (JSON-LD `@type: Product` or schema.org
 *              microdata `itemtype=".../Product"`) was found. +0.1 when a
 *              SKU/productID also exists, capped at 0.95 — this is the
 *              strongest evidence a static page can offer, but even this
 *              is never asserted as certain.
 *   0.7        confirmed_product — no structured type declaration, but a
 *              WEAKER type signal (`og:type=product`) or a strong
 *              `/product/`-shaped URL is corroborated by at least one
 *              supporting signal (availability known, SKU present, or a
 *              product image found) alongside a title. Task's own worked
 *              example: "Product URL + og:type=product + product title +
 *              availability -> potentially strong enough".
 *   0.4        probable_product — a weak type signal or strong product URL
 *              with a title, but NO corroborating signal at all. Not
 *              confident enough to confirm, not nothing either.
 *   0          not_product — no title at all, OR no type/URL signal
 *              whatsoever. Task's own examples: "Product URL alone -> NOT
 *              enough" (no title); "article mentioning a product ->
 *              NOT enough" (title present, but no type/URL signal).
 */

import type { ProductConfirmation, ProductOutcome } from "./types";

export interface ConfirmationSignals {
  titlePresent: boolean;
  /** JSON-LD `@type: Product` or schema.org microdata `itemtype=".../Product"` — an explicit, structured "this IS a product" declaration. */
  structuredProductType: boolean;
  /** `<meta property="og:type" content="product">` — a real but weaker type declaration than structured data. */
  ogTypeProduct: boolean;
  /** discovery/classify.ts's own strong `/product/`, `/products/`, `/p/` URL evidence for this exact page. */
  strongProductUrl: boolean;
  availabilityKnown: boolean;
  skuPresent: boolean;
  imagePresent: boolean;
}

const STRUCTURED_BASE_CONFIDENCE = 0.85;
const STRUCTURED_WITH_SKU_CONFIDENCE = 0.95;
const CORROBORATED_WEAK_SIGNAL_CONFIDENCE = 0.7;
const PROBABLE_CONFIDENCE = 0.4;

function result(outcome: ProductOutcome, confidence: number, evidence: string[]): ProductConfirmation {
  return { outcome, confirmedProduct: outcome === "confirmed_product", confirmationConfidence: confidence, confirmationEvidence: evidence };
}

export function confirmProduct(signals: ConfirmationSignals): ProductConfirmation {
  if (!signals.titlePresent) {
    return result("not_product", 0, ["No product title could be determined"]);
  }

  if (signals.structuredProductType) {
    const evidence = ["Explicit structured Product type declaration (JSON-LD or schema.org microdata)"];

    if (signals.skuPresent) {
      evidence.push("SKU/productID present");

      return result("confirmed_product", STRUCTURED_WITH_SKU_CONFIDENCE, evidence);
    }

    return result("confirmed_product", STRUCTURED_BASE_CONFIDENCE, evidence);
  }

  const weakTypeSignal = signals.ogTypeProduct || signals.strongProductUrl;

  if (weakTypeSignal) {
    const evidence: string[] = [];

    if (signals.ogTypeProduct) evidence.push("og:type=product declared");
    if (signals.strongProductUrl) evidence.push("Strong /product/-shaped URL");

    const supporting: string[] = [];

    if (signals.availabilityKnown) supporting.push("availability signal present");
    if (signals.skuPresent) supporting.push("SKU present");
    if (signals.imagePresent) supporting.push("product image present");

    if (supporting.length > 0) {
      return result("confirmed_product", CORROBORATED_WEAK_SIGNAL_CONFIDENCE, [...evidence, ...supporting]);
    }

    return result("probable_product", PROBABLE_CONFIDENCE, [...evidence, "no corroborating signal (availability/SKU/image) found"]);
  }

  return result("not_product", 0, ["No structured product-type, og:type=product, or strong product-URL evidence found"]);
}
