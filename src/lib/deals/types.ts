/**
 * View model for a homepage deal card — only what the public UI needs, never
 * raw database rows and never the deal engine's internal `reason` payload.
 */
export interface HomepageDeal {
  dealId: string;
  listingId: string;
  productId: string;
  /**
   * The listing's own title (marketplace-specific — e.g. includes a variant
   * name like "(Midnight Black)"), not the shared `products.name`. This is
   * what a shopper would actually see advertised for sale.
   */
  title: string;
  /** Permanent, unique slug for /products/[slug] (see src/lib/slug.ts). Null only for a pre-migration row that somehow still lacks one — DealCard falls back to a non-linked card in that case. */
  productSlug: string | null;
  /** Canonical live price — `listings.current_price`, never the deal's evaluation-time snapshot. */
  currentPrice: number;
  /** The genuine historical price Cheapskit compared against (`deals.reference_price`), not a marketplace "was" price. */
  referencePrice: number;
  savingsAmount: number;
  discountPercent: number;
  /** 0–100, from the deal engine. Formatting/labeling is a UI concern. */
  score: number;
  /** Ordered, deduplicated image candidates: canonical product image, then this deal's own listing image. Empty when neither exists — see src/lib/products/selection.ts's dedupeImageUrls. */
  imageUrls: string[];
  marketplaceName: string;
  marketplaceSlug: string;
  merchantName: string | null;
  categoryName: string | null;
  categorySlug: string | null;
  detectedAt: string;
  isFeatured: boolean;
}

/**
 * Outcome of a public deal query. Distinguishes "queried fine, nothing
 * qualifies" from "the query itself failed" so the UI can show the right copy
 * for each — see src/components/home/DealSectionFallback.tsx.
 */
export type PublicDealsResult =
  | { status: "ok"; deals: HomepageDeal[] }
  | { status: "error" };

/** Sort modes supported by the /deals browse page. */
export const DEAL_SORT_MODES = [
  "trending",
  "price-drop",
  "lowest-price",
  "highest-price",
  "newest",
] as const;

export type DealSortMode = (typeof DEAL_SORT_MODES)[number];

/** Newest-first by default (`deals.detected_at`) — matches the homepage's own "Load More Deals"/"All Trending"/"All Price Drops" links landing on a specific `sort=`, and gives a first-time visitor to a bare `/deals` the most current inventory rather than an ML-scored ranking. An unrecognized/missing `sort` value always falls back to this (see filters.ts's readSort). */
export const DEFAULT_DEAL_SORT: DealSortMode = "newest";

/**
 * A fully validated, safe-to-query set of browse filters — the output of
 * src/lib/deals/filters.ts, never raw `searchParams` strings. Every field
 * here is already in-range; there is no "invalid" state left to represent.
 */
export interface PublicDealFilters {
  marketplaceSlug?: string;
  categorySlug?: string;
  /** 0–100 inclusive. */
  minDiscount?: number;
  /** >= 0, finite. */
  minPrice?: number;
  /** >= 0, finite, >= minPrice when both are present. */
  maxPrice?: number;
  sort: DealSortMode;
  /** >= 1. May still exceed the true last page — getPublicDealsPage clamps it. */
  page: number;
}

/**
 * Outcome of a paginated, filtered deal query. `page` in a successful result
 * is the EFFECTIVE page actually served (clamped to `totalPages`), which may
 * differ from the page requested in `PublicDealFilters` when that page was
 * beyond the end of the results.
 */
export type PublicDealsPageResult =
  | {
      status: "ok";
      deals: HomepageDeal[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

/**
 * Active-deal counts keyed by category slug. Categories with zero active
 * deals are simply absent — callers looking up a specific slug should fall
 * back to 0 rather than treating a missing key as an error.
 */
export type CategoryDealCounts = Record<string, number>;

export type PublicCategoryDealCountsResult =
  | { status: "ok"; counts: CategoryDealCounts }
  | { status: "error" };
