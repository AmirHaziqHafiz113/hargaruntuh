/**
 * Retailer catalog domain model — Phase 3, hardened after real cross-
 * retailer testing exposed a core modeling flaw: "is this a product page"
 * and "do we have a price to observe" were conflated into one gate
 * (extraction succeeded only when BOTH a title AND a price were found).
 * Real product pages routinely have no price at all (out of stock, hidden
 * pending login, removed pending restock) without stopping being real
 * products. This module now separates three independent concerns:
 *
 *   A. RetailerCatalogItem — product METADATA (title, identity, image,
 *      availability, ...). Never includes price.
 *   B. ProductConfirmation — is this page a real product at all, and how
 *      confident are we, based on STRUCTURAL evidence only (never price
 *      text). See confirm.ts.
 *   C. PriceObservation — is a trustworthy CURRENT price available right
 *      now, independent of whether the product itself is confirmed. See
 *      price.ts.
 *
 * Same three-layer B/C split src/ingestion/adapters/shopee-my/types.ts
 * already established for provider-neutral adapters, so the generic
 * ingestion engine (src/ingestion/) never becomes web-crawl-specific.
 */

/** Which strategy in extract.ts's chain supplied the WINNING metadata (title onward) — see extract.ts's own doc for the priority order and the multi-retailer-platform extension point (task item 6). */
export const EXTRACTION_METHODS = ["json-ld", "microdata", "meta", "embedded-json", "heuristic"] as const;
export type ExtractionMethod = (typeof EXTRACTION_METHODS)[number];

/** Normalized availability — schema.org URLs (`https://schema.org/OutOfStock`) and common generic text equivalents both collapse to these five values (task item 12). */
export const AVAILABILITY_STATUSES = ["in_stock", "out_of_stock", "preorder", "backorder", "unknown"] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

/**
 * One retailer product's METADATA, in Cheapskit's provider-neutral
 * web-crawl shape. Deliberately excludes price — see PriceObservation.
 * Always populated with best-effort values (never null/undefined title —
 * an empty string when nothing was found); `ProductConfirmation.outcome`
 * is the authoritative signal for whether this represents a real product,
 * not whether `title` happens to be non-empty.
 */
export interface RetailerCatalogItem {
  /** Stable product identity — see extract.ts's identity resolution (SKU -> structured productID -> normalized canonical URL, in that order). Task item 13: a confirmed product WITHOUT a SKU is still valid; identity never requires more than the deterministic URL fallback. */
  externalProductId: string;
  /** Null when the page represents a single-variant product (no variant concept detected) — never guessed. */
  externalVariantId: string | null;
  /** The retailer itself, not a per-page value — see normalize.ts's own doc for why this is always the same id for every page of one source. */
  externalMerchantId: string;

  title: string;

  /** The canonical product URL when one was found and validated in-scope; otherwise the original discovered page URL. Always Phase 1/2's own http(s)-only, scope-checked form. */
  productUrl: string;
  imageUrl: string | null;
  sku: string | null;
  availability: AvailabilityStatus;
  brand: string | null;
  /** Free-text category label, when the page states one — not yet mapped to a Cheapskit category slug (no retailer category vocabulary exists to map from today). */
  category: string | null;

  extractionMethod: ExtractionMethod;
}

/** The three-way answer to "is this page a real product?" — task item B. Never depends on price. */
export const PRODUCT_OUTCOMES = ["confirmed_product", "probable_product", "not_product"] as const;
export type ProductOutcome = (typeof PRODUCT_OUTCOMES)[number];

export interface ProductConfirmation {
  outcome: ProductOutcome;
  /** Convenience flag: `outcome === "confirmed_product"`. */
  confirmedProduct: boolean;
  /** 0–1, deliberately capped well below 1 — see confirm.ts's own doc for the exact tiers. */
  confirmationConfidence: number;
  /** Which independent signals contributed (or, for `not_product`, why none did) — never a raw price claim. */
  confirmationEvidence: string[];
}

/** The three-way answer to "do we have a trustworthy CURRENT price right now?" — task item C. Independent of ProductConfirmation. */
export const PRICE_STATUSES = ["observable", "unavailable", "ambiguous"] as const;
export type PriceStatus = (typeof PRICE_STATUSES)[number];

export interface PriceObservation {
  status: PriceStatus;
  /** Convenience flag: `status === "observable"`. */
  priceObservable: boolean;
  currentPrice: number | null;
  /** Former/list/reference price — only ever set from unambiguous evidence (`<del>`/`<s>`/an explicit was-price class). Independent of `status`. */
  referencePrice: number | null;
  currency: string;
  priceReason: string;
}

/**
 * Which price-extraction signals were actually evaluated and what each
 * found — for the bounded "[price-extraction] no-current-price" debug
 * sample (production-diagnosis follow-up Part 16), never logged with raw
 * HTML. A `false` value means EITHER "checked and absent" or "never
 * attempted because an earlier, higher-priority strategy already won" —
 * strategies below the winning one are never run at all (Part 10's own
 * one-pass/no-redundant-scan requirement), so this is honest about what
 * was actually looked at, not an exhaustive whole-document report.
 */
export interface PriceExtractionSignals {
  jsonLdProductFound: boolean;
  jsonLdOfferFound: boolean;
  offerPriceFound: boolean;
  metaPriceFound: boolean;
  platformPriceFound: boolean;
  htmlPriceBlockFound: boolean;
}

/** The full result of extracting one fetched HTML page — always produced, never a thrown error; a page with zero product evidence still gets a full result with `confirmation.outcome === "not_product"`. */
export interface RetailerProductExtractionResult {
  item: RetailerCatalogItem;
  confirmation: ProductConfirmation;
  price: PriceObservation;
  /** Combined diagnostic trail from both confirmation and price evaluation — safe to log/display, never raw HTML. */
  reasons: string[];
  priceSignals: PriceExtractionSignals;
}
