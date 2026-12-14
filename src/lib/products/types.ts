/**
 * View models for the public product page (/products/[slug]).
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the one module that populates them (public-product.ts) only ever reads
 * through the public/publishable Supabase client, never `supabaseAdmin`.
 */

import type { RawPriceObservation } from "@/pricing/types";

/** One retailer's observed price, from the Malaysia retail benchmark evidence already stored in `deals.reason.marketBenchmark` (Shopee-manual deals only). */
export interface PublicMarketBenchmarkObservation {
  merchantName: string;
  price: number;
  url: string;
  /** Null when the stored observation didn't carry one — never fabricated. */
  observedAt: string | null;
  identityConfidence: string;
}

/**
 * Malaysia retail-price comparison evidence for one listing's active deal —
 * parsed defensively from the already-stored `deals.reason.marketBenchmark`/
 * `.comparison` JSONB (see parseMarketBenchmark, public-product.ts). Never
 * fetched live, never a new schema column. Null on the containing
 * `PublicProductActiveDeal` whenever this evidence is absent or malformed —
 * the product page must fall back to its existing behavior in that case,
 * never render an empty comparison.
 */
export interface PublicMarketBenchmark {
  /** Official Malaysia RRP, when independently found — render "Official Malaysia RRP" ONLY when this is non-null, never fabricated. */
  officialRrp: number | null;
  officialRrpUrl: string | null;
  /** The "Typical Malaysia Retail Price" — never to be conflated with Shopee's own seller-listed "Original Price" (listing.originalPrice, a completely different, seller-claimed figure). */
  medianRetailPrice: number | null;
  lowestRetailPrice: number | null;
  retailerCount: number;
  confidence: string;
  observations: PublicMarketBenchmarkObservation[];
  /** vs medianRetailPrice — the primary "real savings"/"real discount %" metric, reusing src/shopee/market/comparison.ts's own canonical arithmetic (never reimplemented on this page). */
  realSavings: number | null;
  realDiscountPercent: number | null;
  vsRrpSavings: number | null;
  vsRrpDiscountPercent: number | null;
  vsLowestRetailSavings: number | null;
  vsLowestRetailDiscountPercent: number | null;
}

/** A listing's currently active deal, if it has one. Figures are taken as-is from the deal engine — never recalculated here. */
export interface PublicProductActiveDeal {
  dealId: string;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  score: number;
  detectedAt: string;
  /** Null whenever no usable Malaysia retail benchmark evidence is stored for this deal — most deals (non-Shopee, or Shopee deals predating this evidence) will have this null. */
  marketBenchmark: PublicMarketBenchmark | null;
  /**
   * Which evidence `referencePrice`/`savingsAmount`/`discountPercent` were
   * actually computed against (`deals.reason.marketEvidenceType`) —
   * "MALAYSIA_RETAIL_BENCHMARK" means `referencePrice` IS the independent
   * Malaysia retail median, never a price-history fact about this Shopee
   * listing itself; "RETAILER_REFERENCE" means it's Shopee's own
   * seller-declared original price. Null for a deal predating this field
   * (defaults to the legacy RETAILER_REFERENCE-shaped display). Product
   * pages must NEVER label a MALAYSIA_RETAIL_BENCHMARK-derived
   * `referencePrice` as "before this price" — that phrasing claims price
   * history, not a cross-retailer comparison.
   */
  marketEvidenceType: "MALAYSIA_RETAIL_BENCHMARK" | "RETAILER_REFERENCE" | "CHEAPSKIT_PRICE_HISTORY" | null;
  /** Deterministic Price Intelligence snapshot stored with the deal (absent for deals predating it). Display only — never recomputed on the page. */
  priceIntelligence?: import("@/intelligence/snapshot").PriceIntelligenceSnapshot | null;
  /**
   * When the MARKET BENCHMARK (not the Shopee deal/price in general) was
   * last genuinely verified — `deals.reason.marketBenchmarkVerifiedAt`, or
   * (for a legacy deal predating that marker) the most recent stored
   * observation's `observedAt`. Deliberately NEVER `deals.last_evaluated_at`
   * or `deals.updated_at` — both can be touched by a cheap Shopee price
   * recheck that skips the market benchmark entirely, which would make the
   * public page falsely claim a fresher comparison than actually exists
   * (production semantic fix: "Separate SHOPEE/DEAL LAST EVALUATED from
   * MARKET BENCHMARK LAST VERIFIED"). Null when neither source exists —
   * the product page must show no fabricated date in that case.
   */
  marketVerifiedAt: string | null;
}

/** One marketplace listing for a canonical product. Only currently active listings are ever included — see getPublicProductBySlug. */
export interface PublicProductListing {
  listingId: string;
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  /** Raw marketplace variant id, e.g. "default" or "black". Whether/how to show it is a display concern — see src/lib/products/labels.ts. */
  externalVariantId: string;
  title: string;
  currentPrice: number;
  originalPrice: number | null;
  currency: string;
  imageUrl: string | null;
  rating: number | null;
  reviewCount: number | null;
  stockStatus: string | null;
  /** `listings.last_seen_at` — when this listing's price/stock was last actually re-checked by ingestion. Used for the product page's "freshness" wording (task: "SEO and organic-discovery readiness" section 7) — never fabricated, always the real, already-stored timestamp. */
  lastSeenAt: string;
  /** Null when this listing has no currently active deal. */
  activeDeal: PublicProductActiveDeal | null;
}

export interface PublicProduct {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  description: string | null;
  imageUrl: string | null;
  createdAt: string;
  categoryName: string | null;
  categorySlug: string | null;
  /** Every currently active listing for this canonical product, across every known marketplace. Empty when nothing is active right now — the page must still render product identity in that case. */
  listings: PublicProductListing[];
}

export type PublicProductResult =
  | { status: "ok"; product: PublicProduct }
  | { status: "not_found" }
  | { status: "error" };

export type PublicPriceHistoryResult =
  | { status: "ok"; observations: RawPriceObservation[] }
  | { status: "error" };

/**
 * View models for /search. Same "pure types only" contract as the rest of
 * this file — the query/ranking logic that produces them lives in
 * src/lib/products/search-query.ts (pure) and
 * src/lib/products/public-product-search.ts (Supabase access).
 */

export const PRODUCT_SEARCH_SORT_MODES = [
  "relevance",
  "lowest-price",
  "highest-price",
  "newest",
] as const;

export type ProductSearchSort = (typeof PRODUCT_SEARCH_SORT_MODES)[number];

export const DEFAULT_PRODUCT_SEARCH_SORT: ProductSearchSort = "relevance";

/**
 * A fully validated, safe-to-query set of search filters — the output of
 * src/lib/products/search-filters.ts, never raw `searchParams` strings.
 *
 * `query` is already trimmed, whitespace-collapsed and length-capped. An
 * EMPTY `query` is a valid, meaningful value here — it means "no search
 * submitted yet", and the caller (the /search page) must not run a query at
 * all in that case, per the task's "don't run an expensive broad product
 * query" requirement.
 */
export interface ProductSearchFilters {
  query: string;
  sort: ProductSearchSort;
  /** >= 1. May still exceed the true last page — the query layer clamps it. */
  page: number;
}

/** A product's single best active deal, summarized for a search result card. */
export interface ProductSearchActiveDeal {
  dealId: string;
  /** The current price of the SPECIFIC listing this deal is on — not necessarily the same as the product's overall `lowestActiveListingPrice`. */
  currentPrice: number;
  referencePrice: number;
  discountPercent: number;
  savingsAmount: number;
  score: number;
}

/**
 * One product's public summary — used both by /search results and the
 * /products catalog (src/lib/products/public-product-catalog.ts). Deliberately
 * product-level, not listing-level — a product with 3 matching/active
 * listings still appears exactly once.
 */
export interface ProductSearchResultItem {
  productId: string;
  productSlug: string;
  productName: string;
  brand: string | null;
  /** Ordered, deduplicated image candidates — see selectProductImageCandidates (src/lib/products/selection.ts). Empty when the product has no usable image anywhere. */
  imageUrls: string[];
  categoryName: string | null;
  categorySlug: string | null;
  /** Lowest CURRENT price among the product's active listings. Null only when the product has no active listing (such a product is otherwise omitted from search results entirely — see public-product-search.ts). Never derived from `original_price`. */
  lowestActiveListingPrice: number | null;
  listingCount: number;
  marketplaceCount: number;
  /** Null when the product currently has no active deal on any listing. */
  activeDeal: ProductSearchActiveDeal | null;
}

export type PublicProductSearchPageResult =
  | {
      status: "ok";
      items: ProductSearchResultItem[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

/**
 * View models for /products — deal-first: every item returned by
 * public-product-catalog.ts already has at least one currently active deal,
 * there is no "browse the full catalogue" mode. Query/ranking logic lives in
 * src/lib/products/search-query.ts (pure, shared with /search) and
 * src/lib/products/public-product-catalog.ts (Supabase access).
 */

export const PRODUCT_CATALOG_SORT_MODES = [
  "best-deal",
  "newest",
  "name",
  "lowest-price",
  "highest-price",
] as const;

export type ProductCatalogSort = (typeof PRODUCT_CATALOG_SORT_MODES)[number];

export const DEFAULT_PRODUCT_CATALOG_SORT: ProductCatalogSort = "best-deal";

/**
 * A fully validated, safe-to-query set of catalog filters — the output of
 * src/lib/products/catalog-filters.ts, never raw `searchParams` strings.
 */
export interface ProductCatalogFilters {
  categorySlug?: string;
  marketplaceSlug?: string;
  sort: ProductCatalogSort;
  /** >= 1. May still exceed the true last page — the query layer clamps it. */
  page: number;
}

export type PublicProductCatalogPageResult =
  | {
      status: "ok";
      items: ProductSearchResultItem[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };
