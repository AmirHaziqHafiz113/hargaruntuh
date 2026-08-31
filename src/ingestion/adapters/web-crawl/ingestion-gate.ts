/**
 * The Phase 4 ingestion-readiness gate (task item 18) — a pure predicate,
 * not a trigger. Nothing calls `runIngestion()`/`persistListing()` from
 * here or from anywhere in this module; this only DECIDES which extracted
 * items WOULD be eligible, for collector.ts's preview-only bookkeeping
 * (task item 17's "confirmed product + price observable -> eligible for
 * Phase 4 ingestion" vs. "confirmed product + price unavailable ->
 * monitored inventory only, NOT ingested yet").
 */

const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

/** `productUrl` on a RetailerCatalogItem is already Phase 1/2-normalized http(s)-only by construction (extract.ts) — this is a cheap defensive re-check, not the primary enforcement point. */
function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export interface IngestionReadinessInput {
  confirmedProduct: boolean;
  priceObservable: boolean;
  /** True when a stable identity exists — a SKU/productID, OR the deterministic normalized-URL fallback (task item 13: identity never requires more than that fallback). In practice this is true whenever `productUrl` is a valid URL, since the URL fallback is always available. */
  hasStableIdentity: boolean;
  currency: string;
  productUrl: string;
}

/**
 * Requires: a CONFIRMED product (never merely "probable"), an observable
 * current price, a stable identity, a plausible ISO 4217 currency code,
 * and a safe (http(s), already-validated) product URL. Only items passing
 * this may enter the existing ingestion pipeline in a later phase — this
 * task does not call it from anywhere that actually ingests.
 */
export function isRetailerProductIngestionReady(input: IngestionReadinessInput): boolean {
  return (
    input.confirmedProduct &&
    input.priceObservable &&
    input.hasStableIdentity &&
    CURRENCY_CODE_PATTERN.test(input.currency) &&
    isHttpUrl(input.productUrl)
  );
}
