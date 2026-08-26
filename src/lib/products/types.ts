/**
 * View models for the public product page (/products/[slug]).
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the one module that populates them (public-product.ts) only ever reads
 * through the public/publishable Supabase client, never `supabaseAdmin`.
 */

import type { RawPriceObservation } from "@/pricing/types";

/** A listing's currently active deal, if it has one. Figures are taken as-is from the deal engine — never recalculated here. */
export interface PublicProductActiveDeal {
  dealId: string;
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  score: number;
  detectedAt: string;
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
  imageUrl: string | null;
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
 * View models for /products (the full catalog — every currently available
 * tracked product, not just active deals). Query/ranking logic lives in
 * src/lib/products/search-query.ts (pure, shared with /search) and
 * src/lib/products/public-product-catalog.ts (Supabase access).
 */

export const PRODUCT_CATALOG_SORT_MODES = [
  "newest",
  "name",
  "lowest-price",
  "highest-price",
  "best-deal",
] as const;

export type ProductCatalogSort = (typeof PRODUCT_CATALOG_SORT_MODES)[number];

export const DEFAULT_PRODUCT_CATALOG_SORT: ProductCatalogSort = "newest";

export const PRODUCT_DEAL_FILTER_MODES = ["all", "active", "none"] as const;

export type ProductDealFilter = (typeof PRODUCT_DEAL_FILTER_MODES)[number];

export const DEFAULT_PRODUCT_DEAL_FILTER: ProductDealFilter = "all";

/**
 * A fully validated, safe-to-query set of catalog filters — the output of
 * src/lib/products/catalog-filters.ts, never raw `searchParams` strings.
 */
export interface ProductCatalogFilters {
  categorySlug?: string;
  marketplaceSlug?: string;
  dealFilter: ProductDealFilter;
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
