/**
 * Deal-first monitoring priority — pure logic only, no database, no
 * network. Cheapskit's purpose is discounted-product discovery, not a
 * general product catalogue (task's own "DEAL-FIRST DISCOVERY +
 * MONITORING OPTIMIZATION" framing): the limited per-run page budget
 * (MAX_PRODUCT_PAGES_PER_MONITORING_RUN, spent MAX_WEBSITE_PAGES_PER_CHUNK
 * at a time) should be spent on pages most likely to be — or already
 * known to be — a genuine deal, never spread evenly across an entire
 * catalogue.
 *
 * Two independent, EXISTING-schema-only signals:
 *
 *   1. `isPromoPageProvenance` — was this product URL discovered FROM a
 *      page whose own path reads as a sale/clearance/promo section
 *      (`discovered_pages.discovered_from`)? Reuses classify.ts's own
 *      SALE_TOKEN_PATTERN verbatim (via classifyPageUrl) rather than a
 *      second token list — the exact "the classifier already recognizes
 *      many of these" reuse the task asks for. Available at SELECTION
 *      time, before any page is ever fetched.
 *
 *   2. `hasTrustworthyDiscountSignal` — does an ALREADY-EXTRACTED page's
 *      price data show a genuine, structurally-evidenced discount? Reuses
 *      price.ts's own conservative `currentPrice`/`referencePrice`
 *      extraction (whitelisted `<del>`/`<s>`/explicit was-price markers
 *      only — installment amounts, member pricing, shipping banners, and
 *      vague marketing text were NEVER part of that extraction to begin
 *      with, so this function inherits that guarantee for free rather
 *      than re-implementing it). Only meaningful AFTER a page has been
 *      fetched/extracted at least once — collector.ts's known-deal tier
 *      (loadKnownDealProductUrls) is what actually turns "this page showed
 *      a discount once" into "prioritize it again next run", by checking
 *      Cheapskit's OWN resulting `deals` row rather than re-deriving this
 *      signal from a cached, unverified extraction.
 *
 * Neither signal ever creates or activates a deal — see source-policy.ts
 * (Phase 5) and verify-website-candidate.ts (Phase 6), both untouched.
 * These are exclusively "is this worth spending crawl budget on"
 * questions, never "is this worth publishing" ones.
 */

import { classifyPageUrl } from "./discovery/classify";

/**
 * True when `discoveredFrom`'s own path reads as a sale/clearance/promo
 * section, per classify.ts's existing `sale` page-type rule — the same
 * evidence a retailer's `/hot-deals/`, `/clearance/`, `/warehouse-sale/`
 * page would itself classify as, applied here to the page a PRODUCT was
 * discovered FROM rather than to the product page itself.
 */
export function isPromoPageProvenance(discoveredFrom: string | null): boolean {
  if (discoveredFrom === null) {
    return false;
  }

  let pathname: string;

  try {
    pathname = new URL(discoveredFrom).pathname;
  } catch {
    return false;
  }

  return classifyPageUrl(pathname).pageType === "sale";
}

export interface DiscountSignalInput {
  currentPrice: number | null;
  /** Cheapskit's own extracted "was" price — extract.ts's whitelisted `<del>`/`<s>`/was-price-class evidence only, never installment/member/shipping text. Still re-validated here (> 0, genuinely higher) rather than trusted blindly. */
  referencePrice: number | null;
}

/**
 * True only when BOTH prices are valid, positive numbers AND the current
 * price is genuinely lower — never treats a missing/zero/equal/inverted
 * pair as a signal. This is a SCREENING signal only (task item 4/6): it
 * never substitutes for Phase 5's own observed-price-history deal logic,
 * and on its own can never activate a public deal.
 */
export function hasTrustworthyDiscountSignal(input: DiscountSignalInput): boolean {
  const { currentPrice, referencePrice } = input;

  if (currentPrice === null || referencePrice === null) {
    return false;
  }

  if (!Number.isFinite(currentPrice) || !Number.isFinite(referencePrice)) {
    return false;
  }

  if (currentPrice <= 0 || referencePrice <= 0) {
    return false;
  }

  return currentPrice < referencePrice;
}
