/**
 * View models for /admin/products and /admin/listings. Pure types only — no
 * database, no network. Reuses `MetricValue` from the overview dashboard's
 * own type module (src/lib/admin/types.ts) rather than redeclaring the same
 * "queried fine vs. the query failed" distinction.
 */

import type { MetricValue } from "@/lib/admin/types";

// -----------------------------------------------------------------------------
// Products
// -----------------------------------------------------------------------------

export const ADMIN_PRODUCT_DEAL_FILTERS = ["all", "active", "none"] as const;
export type AdminProductDealFilter = (typeof ADMIN_PRODUCT_DEAL_FILTERS)[number];

export const ADMIN_PRODUCT_AVAILABILITY_FILTERS = [
  "all",
  "active-listings",
  "no-active-listings",
] as const;
export type AdminProductAvailabilityFilter = (typeof ADMIN_PRODUCT_AVAILABILITY_FILTERS)[number];

/**
 * Product-level lifecycle status (migration 0025_product_lifecycle_status.sql)
 * — independent of a listing's `is_active` or a deal's `status`. "active" is
 * the normal admin view default and includes "hidden" products (an admin
 * must still see a hidden product in the normal list — only "archived" is
 * excluded from the default view, per this task's Hide vs. Archive
 * distinction).
 */
export const ADMIN_PRODUCT_VISIBILITY_FILTERS = ["active", "archived", "all"] as const;
export type AdminProductVisibilityFilter = (typeof ADMIN_PRODUCT_VISIBILITY_FILTERS)[number];
export const DEFAULT_ADMIN_PRODUCT_VISIBILITY: AdminProductVisibilityFilter = "active";

export const PRODUCT_STATUSES = ["active", "hidden", "archived"] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

export const ADMIN_PRODUCT_SORT_MODES = [
  "newest",
  "name",
  "most-listings",
  "lowest-price",
  "highest-price",
  "best-deal",
] as const;
export type AdminProductSort = (typeof ADMIN_PRODUCT_SORT_MODES)[number];
export const DEFAULT_ADMIN_PRODUCT_SORT: AdminProductSort = "newest";

/** Default `?pageSize=` — re-exported from products.ts alongside the actual query logic. Kept here (not there) so filters.ts stays pure/DB-free — see the analogous split already established for src/lib/admin/deals/{types,queries}.ts. */
export const ADMIN_PRODUCTS_PAGE_SIZE = 25;
/** Allowed values for `?pageSize=` — validated by src/lib/admin/query's parsePageSize, which falls back to ADMIN_PRODUCTS_PAGE_SIZE for anything else. */
export const ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminProductFilters {
  /** Trimmed, whitespace-collapsed, length-capped. Empty means "no search". */
  query: string;
  categorySlug?: string;
  marketplaceSlug?: string;
  deal: AdminProductDealFilter;
  availability: AdminProductAvailabilityFilter;
  visibility: AdminProductVisibilityFilter;
  sort: AdminProductSort;
  page: number;
  /** One of ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS. Applied as a JS array slice size against the bounded candidate set — see products.ts's own architecture doc; this does not change how many candidates are FETCHED (still capped at MAX_PRODUCT_CANDIDATES), only how many of them are shown per page. */
  pageSize: number;
}

/**
 * One row in the admin products table — unlike the public catalog, a
 * product with zero active listings is still fully inspectable here (never
 * excluded), so `listingCount` (ALL listings) and `activeListingCount` are
 * tracked separately.
 */
export interface AdminProductRow {
  productId: string;
  productSlug: string;
  productName: string;
  brand: string | null;
  imageUrl: string | null;
  status: ProductStatus;
  categoryName: string | null;
  categorySlug: string | null;
  /** Every listing regardless of is_active. */
  listingCount: number;
  activeListingCount: number;
  /** Distinct marketplaces across ALL listings (active or not) — "which marketplaces have we ever tracked this on". */
  marketplaceCount: number;
  /** Lowest current_price among ACTIVE listings only. Null when there are none — never inferred from an inactive listing's price. */
  lowestActivePrice: number | null;
  highestActivePrice: number | null;
  hasActiveDeal: boolean;
  bestActiveDealDiscountPercent: number | null;
  bestActiveDealScore: number | null;
  createdAt: string;
}

export type AdminProductsPageResult =
  | {
      status: "ok";
      products: AdminProductRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminProductMetrics {
  totalProducts: MetricValue;
  productsWithActiveListing: MetricValue;
  productsWithActiveDeal: MetricValue;
  productsWithNoActiveListing: MetricValue;
  archivedProducts: MetricValue;
}

// -----------------------------------------------------------------------------
// Listings
// -----------------------------------------------------------------------------

export const ADMIN_LISTING_ACTIVE_FILTERS = ["all", "active", "inactive"] as const;
export type AdminListingActiveFilter = (typeof ADMIN_LISTING_ACTIVE_FILTERS)[number];

export const ADMIN_LISTING_DEAL_FILTERS = ["all", "active", "none"] as const;
export type AdminListingDealFilter = (typeof ADMIN_LISTING_DEAL_FILTERS)[number];

export const ADMIN_PRICE_HEALTH_FILTERS = ["all", "has-history", "no-history", "stale"] as const;
export type AdminPriceHealthFilter = (typeof ADMIN_PRICE_HEALTH_FILTERS)[number];

export const ADMIN_LISTING_SORT_MODES = [
  "newest",
  "oldest",
  "lowest-price",
  "highest-price",
  "most-reviewed",
  "recently-observed",
  "stale-first",
] as const;
export type AdminListingSort = (typeof ADMIN_LISTING_SORT_MODES)[number];
export const DEFAULT_ADMIN_LISTING_SORT: AdminListingSort = "newest";

/** Default `?pageSize=` — see the analogous ADMIN_PRODUCTS_PAGE_SIZE doc above for why this lives here rather than in listings.ts. */
export const ADMIN_LISTINGS_PAGE_SIZE = 25;
/** Allowed values for `?pageSize=` — see ADMIN_PRODUCTS_PAGE_SIZE_OPTIONS's own doc. */
export const ADMIN_LISTINGS_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminListingFilters {
  query: string;
  marketplaceSlug?: string;
  /** Free-text merchant name match, not an id — see the task's own guidance against a huge merchant dropdown. */
  merchantQuery?: string;
  active: AdminListingActiveFilter;
  deal: AdminListingDealFilter;
  priceHealth: AdminPriceHealthFilter;
  sort: AdminListingSort;
  page: number;
  /** One of ADMIN_LISTINGS_PAGE_SIZE_OPTIONS — same "JS slice over the bounded candidate set" architecture as AdminProductFilters.pageSize. */
  pageSize: number;
}

/**
 * Price-history operational health for one listing — batched, never one
 * query per listing. See src/lib/admin/catalog/price-health.ts.
 */
export interface ListingPriceHealth {
  observationCount: number;
  /** Timestamp of the most recent RAW observation, regardless of whether it changed the price — used for staleness. Null with zero observations. */
  latestObservedAt: string | null;
  previousDistinctPrice: number | null;
  /** Timestamp the CURRENT distinct price state began — null when there is no history, or the current price has never changed. */
  lastPriceChangeAt: string | null;
  /** Whether the latest normalized history state's price equals `listings.current_price` — false is a reportable ingestion inconsistency, never silently hidden. */
  historyMatchesCurrent: boolean;
  /** `latestObservedAt` older than the documented staleness threshold (see price-health.ts). Always false when there are zero observations — "no history" and "stale" are distinct conditions. */
  isStale: boolean;
}

export interface AdminListingRow {
  listingId: string;
  listingTitle: string;
  productName: string;
  productSlug: string | null;
  /** Null for "default" (no real variant concept) — see src/lib/products/labels.ts's same rule, applied here too. */
  variantLabel: string | null;
  /** Raw value, always present, for the subdued technical column. */
  externalVariantId: string;
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  currentPrice: number;
  originalPrice: number | null;
  currency: string;
  isActive: boolean;
  stockStatus: string | null;
  rating: number | null;
  reviewCount: number | null;
  hasActiveDeal: boolean;
  activeDealStatus: "active" | null;
  activeDealDiscountPercent: number | null;
  activeDealScore: number | null;
  priceHealth: ListingPriceHealth;
  updatedAt: string;
}

export type AdminListingsPageResult =
  | {
      status: "ok";
      listings: AdminListingRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminListingMetrics {
  totalListings: MetricValue;
  activeListings: MetricValue;
  inactiveListings: MetricValue;
  staleObservations: MetricValue;
  historyMismatches: MetricValue;
}
