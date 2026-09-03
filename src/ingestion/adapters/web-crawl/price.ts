/**
 * Price-observation eligibility (task item C/3) — pure, and DELIBERATELY
 * independent of ProductConfirmation: whether a product is real and
 * whether its CURRENT price can be trusted right now are two different
 * questions. A confirmed, out-of-stock product with no listed price is
 * exactly the case this keeps out of "unavailable-because-broken" — see
 * `status: "unavailable"`'s own doc below.
 *
 * Three states (task item 4):
 *   - `observable`  — a valid, parseable current price was found.
 *   - `unavailable` — no price evidence at all, OR the product is
 *                     explicitly out of stock (expected to have no
 *                     current price — not a failure, not fabricated as
 *                     zero).
 *   - `ambiguous`   — a price-shaped field EXISTED (e.g. an Offer's
 *                     `price` key, or a `product:price:amount` meta tag)
 *                     but its value could not be parsed as a real amount
 *                     (e.g. "Call for price"). Worth surfacing distinctly
 *                     from "no signal at all" for debugging, even though
 *                     neither is ingestible.
 *
 * Price safety (task items 9/10) is enforced upstream, in extract.ts's own
 * strategies — this module only classifies whatever price facts it is
 * handed; it never itself scans text for numbers.
 */

import type { AvailabilityStatus, CurrentPriceEvidence, PriceObservation, PriceStatus, ReferencePriceEvidence } from "./types";

export interface PriceFacts {
  /** A successfully parsed current price, or null if none was found/parseable. */
  currentPrice: number | null;
  /** True when a price-shaped field existed in the structured data but did not parse to a valid amount — distinguishes "ambiguous" from "unavailable". Ignored when `currentPrice` is non-null. */
  priceFieldPresentButUnparseable: boolean;
  referencePrice: number | null;
  currency: string;
  availability: AvailabilityStatus;
  /** Which mechanism supplied `currentPrice` — see types.ts's own doc. Null when currentPrice is null. Passed through verbatim, never derived here (price.ts only classifies observability, extract.ts owns provenance). */
  currentPriceEvidence: CurrentPriceEvidence | null;
  /** Which mechanism supplied `referencePrice`. Null when referencePrice is null. */
  referencePriceEvidence: ReferencePriceEvidence | null;
}

export function assessPriceObservability(facts: PriceFacts): PriceObservation {
  if (facts.currentPrice !== null) {
    return {
      status: "observable",
      priceObservable: true,
      currentPrice: facts.currentPrice,
      referencePrice: facts.referencePrice,
      currency: facts.currency,
      priceReason: "A valid current price was found from structured evidence",
      currentPriceEvidence: facts.currentPriceEvidence,
      referencePriceEvidence: facts.referencePrice !== null ? facts.referencePriceEvidence : null,
    };
  }

  const base = (status: PriceStatus, priceReason: string): PriceObservation => ({
    status,
    priceObservable: false,
    currentPrice: null,
    referencePrice: facts.referencePrice,
    currency: facts.currency,
    priceReason,
    currentPriceEvidence: null,
    referencePriceEvidence: facts.referencePrice !== null ? facts.referencePriceEvidence : null,
  });

  if (facts.availability === "out_of_stock") {
    return base("unavailable", "Product is out of stock — no current price is expected right now");
  }

  if (facts.priceFieldPresentButUnparseable) {
    return base("ambiguous", "A price field was present but could not be parsed as a valid amount");
  }

  return base("unavailable", "No price evidence was found on this page");
}
