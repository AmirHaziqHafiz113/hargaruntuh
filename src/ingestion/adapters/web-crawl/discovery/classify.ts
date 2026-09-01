/**
 * Pure page classification — URL/path evidence only (task's own explicit
 * Phase 2 scope: "Do NOT parse product data"). Never fetches anything.
 *
 * Hardened after a real Senheng Malaysia test run exposed a false-positive
 * problem: a weak "trailing hyphenated word" heuristic was classifying
 * ordinary content pages (`/tips-jimat-elektrik/`, `/manage-profile/`,
 * `/plusone-extra-warranty/`, ...) as `product` at 30% confidence — and the
 * Phase 3 collector only ever reads `page_type: 'product'` rows, so those
 * false positives were silently reaching extraction. That heuristic is
 * REMOVED entirely (see the module history / the task this hardening
 * shipped under) — weak URL evidence now always resolves to `unknown`,
 * never `product`. `unknown` is a legitimate, expected result for most
 * paths this sees, not an error case.
 *
 * `product` is reserved for STRUCTURALLY product-specific path shapes
 * only (`/product/<slug>`, `/products/<slug>`, `/p/<id>`, ...) — never an
 * "ordinary descriptive slug looks product-ish" guess.
 */

import type { PageClassification } from "./types";

/**
 * Product/category stay literal, slash-bounded PATH SEGMENT matches
 * (never a bare word-boundary scan) — the task's own "do not consider
 * ordinary descriptive slugs product evidence" requirement. A word like
 * "product" appearing mid-slug in an article title must never qualify.
 */
const PRODUCT_SEGMENTS = ["/product/", "/products/", "/p/", "/item/", "/dp/"];
const PRODUCT_CONFIDENCE = 0.8;

const CATEGORY_SEGMENTS = ["/category/", "/categories/", "/collections/", "/collection/", "/shop/", "/c/"];
const CATEGORY_CONFIDENCE = 0.7;

/**
 * Sale/promo pages, by contrast, use a WORD-BOUNDARY token match rather
 * than a fixed literal segment list — real retailer promo paths are
 * one-segment compounds ("/hot-deals/", "/special-deals/") that a literal
 * "/deals/" segment match would miss entirely. `\b` correctly treats the
 * hyphen in "hot-deals" as a boundary, so "deals" still matches as its own
 * token without requiring the whole segment to be exactly "deals".
 */
const SALE_TOKEN_PATTERN = /\b(?:sale|sales|clearance|promo|promotion|promotions|offer|offers|deal|deals)\b/i;
const SALE_CONFIDENCE = 0.7;

/**
 * Conservative, generic negative route signals (task item 3) — obvious
 * non-commerce page shapes common to most retailer websites, not a
 * retailer-specific blacklist. A match here means "this is clearly SOME
 * kind of informational/utility page", classified as `other` rather than
 * left at a bare `unknown` — still never `product`, `category`, or `sale`.
 * Checked only after every positive structural rule above has already had
 * its chance, so an explicit `/product/...` path still wins even if a
 * later slug segment happens to contain one of these words.
 */
const NEGATIVE_ROUTE_TOKENS = [
  "blog",
  "article",
  "tips",
  "guide",
  "learn-more",
  "learnmore",
  "faq",
  "privacy",
  "terms",
  "contact",
  "about",
  "warranty",
  "installation",
  "trade-in",
  "manage-profile",
  "wishlist",
  "compare",
];
const NEGATIVE_ROUTE_PATTERN = new RegExp(`\\b(?:${NEGATIVE_ROUTE_TOKENS.join("|")})\\b`, "i");

/**
 * The SAME negative-route token check `classifyPageUrl` itself uses below,
 * exposed independently for src/watcher/assess-watch-target.ts.
 *
 * Why a separate export instead of just calling classifyPageUrl(): inside
 * classifyPageUrl, the sale-token check runs BEFORE this negative check, so
 * a URL matching BOTH (e.g. a `/promotions/cashback-terms-and-conditions/`
 * page — "promotions" is a sale token, "terms" is a negative one) resolves
 * to `sale`, not `other` — the negative signal never gets a chance to
 * apply. That precedence is correct for Phase 2 discovery's own purpose
 * (classify every URL once, with sale as a stronger/more specific signal
 * than a generic informational-page guess). It is WRONG for the watcher's
 * purpose (task's own "sale page != watch target" instruction): a page
 * that structurally reads as terms/guide/FAQ content must never be treated
 * as a continuously-watched deal hub just because its URL ALSO happens to
 * live under a `/promotions/`-style path. This function lets the watcher
 * apply the same trusted token list independently of that precedence,
 * without changing classifyPageUrl's own behavior or order at all.
 */
export function matchesNegativeRouteSignal(pathname: string): RegExpMatchArray | null {
  return pathSegments(pathname).match(NEGATIVE_ROUTE_PATTERN);
}

function pathSegments(pathname: string): string {
  const lower = pathname.toLowerCase();

  return lower.endsWith("/") ? lower : `${lower}/`;
}

/**
 * Classifies a single normalized URL by path evidence alone.
 *
 * Order: sitemap (structural) -> product (strongest, most specific literal
 * segment) -> sale (generic promo token) -> category (literal segment) ->
 * negative route signal (-> `other`) -> `unknown`. An explicit `/product/`
 * segment always wins even if a later slug segment also contains a sale
 * word (e.g. `/product/mega-sale-tv/`); between sale and category, sale
 * wins for an overlapping path like `/collections/clearance/` — the more
 * specific, more actionable signal for Promo Discovery's own purposes.
 */
export function classifyPageUrl(pathname: string): PageClassification {
  const normalized = pathSegments(pathname);

  if (normalized.endsWith(".xml/") || normalized.includes("sitemap")) {
    return { pageType: "sitemap", confidence: 0.9, reason: "URL structurally identifies a sitemap" };
  }

  const productSegment = PRODUCT_SEGMENTS.find((segment) => normalized.includes(segment));

  if (productSegment) {
    return { pageType: "product", confidence: PRODUCT_CONFIDENCE, reason: `Matched path segment "${productSegment}"` };
  }

  const saleMatch = normalized.match(SALE_TOKEN_PATTERN);

  if (saleMatch) {
    return { pageType: "sale", confidence: SALE_CONFIDENCE, reason: `Matched promo/sale token "${saleMatch[0]}"` };
  }

  const categorySegment = CATEGORY_SEGMENTS.find((segment) => normalized.includes(segment));

  if (categorySegment) {
    return { pageType: "category", confidence: CATEGORY_CONFIDENCE, reason: `Matched path segment "${categorySegment}"` };
  }

  const negativeMatch = normalized.match(NEGATIVE_ROUTE_PATTERN);

  if (negativeMatch) {
    return {
      pageType: "other",
      confidence: 0.6,
      reason: `Matched negative route signal "${negativeMatch[0]}" (informational/utility page, not commerce)`,
    };
  }

  return { pageType: "unknown", confidence: 0, reason: "No matching path indicators" };
}
