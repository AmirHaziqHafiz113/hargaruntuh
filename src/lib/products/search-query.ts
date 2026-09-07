/**
 * Pure logic shared by /search and /products: text normalization/escaping,
 * deriving one product's summary (lowest price, listing/marketplace counts,
 * best active deal) from a full PublicProduct, and ranking. No database, no
 * clock — the Supabase access that feeds this lives in
 * public-product-search.ts (/search) and public-product-catalog.ts
 * (/products).
 *
 * `buildSearchResultItem` and `ProductSearchResultItem` are named for their
 * original caller (/search) but are genuinely generic product summaries —
 * /products reuses both directly rather than duplicating this logic under a
 * second name.
 */

import { selectProductImageCandidates } from "./selection";
import type {
  ProductCatalogSort,
  ProductSearchActiveDeal,
  ProductSearchResultItem,
  ProductSearchSort,
  PublicProduct,
  PublicProductListing,
} from "./types";

const MAX_QUERY_LENGTH = 100;

/**
 * Trims, collapses repeated whitespace to one space, and caps length. An
 * empty result is a valid, meaningful outcome — see ProductSearchFilters.
 * Never throws, never produces anything that could be malformed input to a
 * later query.
 */
export function normalizeSearchQuery(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, MAX_QUERY_LENGTH);
}

/** The normalized query, split into individual words — the unit a "contains all these words" candidate search matches on. */
export function splitSearchWords(normalizedQuery: string): string[] {
  return normalizedQuery.length === 0 ? [] : normalizedQuery.split(" ");
}

/**
 * Escapes a word for safe use inside a `%...%` ILIKE pattern passed through
 * the Supabase query BUILDER (`.ilike(column, pattern)`), never through a
 * hand-built PostgREST filter string.
 *
 * This is not about SQL injection (the builder already parameterizes the
 * value) — it is about `%` and `_` being LIKE/ILIKE WILDCARDS. A user
 * literally searching for `50%` or `product_name` must match that literal
 * text, not have `%`/`_` reinterpreted as pattern wildcards. Postgres's
 * default LIKE escape character is `\`, so `\` itself is escaped first.
 */
export function escapeLikePattern(word: string): string {
  return word.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

/** A `%word%` "contains" ILIKE pattern, with the word already escaped. */
export function buildContainsPattern(word: string): string {
  return `%${escapeLikePattern(word)}%`;
}

/**
 * Sums up a product's active listings into the summary a search card needs:
 * lowest CURRENT price (never `original_price`), how many active listings
 * and distinct marketplaces it has, and its single best active deal.
 *
 * Returns null when the product has no active listing at all — per the
 * task, such a product is omitted from search results entirely, and this is
 * the function that decides that.
 */
export function buildSearchResultItem(
  product: PublicProduct
): ProductSearchResultItem | null {
  if (product.listings.length === 0) {
    return null;
  }

  const lowestActiveListingPrice = Math.min(
    ...product.listings.map((listing) => listing.currentPrice)
  );

  const marketplaceCount = new Set(
    product.listings.map((listing) => listing.marketplaceSlug)
  ).size;

  return {
    productId: product.id,
    productSlug: product.slug,
    productName: product.name,
    brand: product.brand,
    // Ordered candidate list, not one winning URL — never just
    // product.imageUrl, which can be permanently null (or permanently
    // broken) for a product whose listings still have a usable image (see
    // selectProductImageCandidates' own doc).
    imageUrls: selectProductImageCandidates(product),
    categoryName: product.categoryName,
    categorySlug: product.categorySlug,
    lowestActiveListingPrice,
    listingCount: product.listings.length,
    marketplaceCount,
    activeDeal: selectBestActiveDeal(product.listings),
  };
}

/** The highest-scoring active deal among a product's listings, or null. Ties break on `listingId` ascending — never marketplace identity (mirrors src/lib/products/selection.ts's own tiebreak rule). */
function selectBestActiveDeal(
  listings: PublicProductListing[]
): ProductSearchActiveDeal | null {
  const withDeal = listings.filter((listing) => listing.activeDeal !== null);

  if (withDeal.length === 0) {
    return null;
  }

  const best = [...withDeal].sort((a, b) => {
    const scoreDiff = (b.activeDeal?.score ?? 0) - (a.activeDeal?.score ?? 0);

    return scoreDiff !== 0 ? scoreDiff : a.listingId.localeCompare(b.listingId);
  })[0];

  // Non-null: `best` was drawn from `withDeal`, which is filtered to
  // listings whose `activeDeal` is not null.
  const deal = best.activeDeal!;

  return {
    dealId: deal.dealId,
    currentPrice: best.currentPrice,
    referencePrice: deal.referencePrice,
    discountPercent: deal.discountPercent,
    savingsAmount: deal.savingsAmount,
    score: deal.score,
  };
}

/**
 * Relevance ranking tier for one product against the search query —
 * `Number.MAX_SAFE_INTEGER` would rank last were it ever reached, but every
 * candidate reaching this function was already found via an
 * AND-of-every-word DB match (see public-product-search.ts), so
 * `AND_OF_WORDS_ONLY` is always the realistic worst case, not "no match at
 * all".
 *
 * This is a documented MVP tradeoff, not real relevance scoring: it is five
 * plain, explainable tiers evaluated with case-insensitive substring checks
 * against text already fetched into memory, per the task's own suggested
 * algorithm. It does not weigh word frequency, field importance beyond this
 * fixed tier order, or edit distance/typo tolerance.
 */
const RELEVANCE_TIER = {
  NAME_EXACT_OR_PREFIX: 0,
  NAME_CONTAINS: 1,
  BRAND_CONTAINS: 2,
  LISTING_OR_MERCHANT_CONTAINS: 3,
  AND_OF_WORDS_ONLY: 4,
} as const;

function relevanceTier(
  product: PublicProduct,
  normalizedQuery: string
): number {
  const query = normalizedQuery.toLowerCase();
  const name = product.name.toLowerCase();

  if (name === query || name.startsWith(query)) {
    return RELEVANCE_TIER.NAME_EXACT_OR_PREFIX;
  }

  if (name.includes(query)) {
    return RELEVANCE_TIER.NAME_CONTAINS;
  }

  if (product.brand && product.brand.toLowerCase().includes(query)) {
    return RELEVANCE_TIER.BRAND_CONTAINS;
  }

  const matchesListingOrMerchant = product.listings.some(
    (listing) =>
      listing.title.toLowerCase().includes(query) ||
      (listing.merchantName?.toLowerCase().includes(query) ?? false)
  );

  if (matchesListingOrMerchant) {
    return RELEVANCE_TIER.LISTING_OR_MERCHANT_CONTAINS;
  }

  return RELEVANCE_TIER.AND_OF_WORDS_ONLY;
}

/**
 * Deterministic comparator for the given sort mode. Every branch ends in the
 * same `productId` tiebreaker, so two products that are otherwise equal
 * always land in the same order across requests/pages.
 */
export function compareForSort(
  a: ProductSearchResultItem,
  b: ProductSearchResultItem,
  sort: ProductSearchSort,
  products: Map<string, PublicProduct>,
  normalizedQuery: string
): number {
  switch (sort) {
    case "lowest-price": {
      const diff = priceOrInfinity(a) - priceOrInfinity(b);

      if (diff !== 0) return diff;
      break;
    }
    case "highest-price": {
      const diff = priceOrNegativeInfinity(b) - priceOrNegativeInfinity(a);

      if (diff !== 0) return diff;
      break;
    }
    case "newest": {
      const aCreatedAt = products.get(a.productId)?.createdAt ?? "";
      const bCreatedAt = products.get(b.productId)?.createdAt ?? "";
      const diff = Date.parse(bCreatedAt) - Date.parse(aCreatedAt);

      if (diff !== 0) return diff;
      break;
    }
    case "relevance": {
      const aProduct = products.get(a.productId);
      const bProduct = products.get(b.productId);
      const diff =
        (aProduct ? relevanceTier(aProduct, normalizedQuery) : RELEVANCE_TIER.AND_OF_WORDS_ONLY) -
        (bProduct ? relevanceTier(bProduct, normalizedQuery) : RELEVANCE_TIER.AND_OF_WORDS_ONLY);

      if (diff !== 0) return diff;
      break;
    }
  }

  const nameDiff = a.productName.localeCompare(b.productName);

  return nameDiff !== 0 ? nameDiff : a.productId.localeCompare(b.productId);
}

function priceOrInfinity(item: ProductSearchResultItem): number {
  return item.lowestActiveListingPrice ?? Number.POSITIVE_INFINITY;
}

function priceOrNegativeInfinity(item: ProductSearchResultItem): number {
  return item.lowestActiveListingPrice ?? Number.NEGATIVE_INFINITY;
}

/**
 * Deterministic comparator for /products' sort modes. Same tiebreak
 * philosophy as compareForSort above (always ends in a `productId`
 * tiebreaker), just without a text query to rank relevance against — there
 * is no "relevance" mode here, and "best-deal" (highest score first; every
 * item reaching this comparator already has an active deal, see
 * public-product-catalog.ts) is unique to the catalog.
 *
 * `affiliateAvailableByProductId` is an optional MERCHANDISING-only
 * tie-break: when two products are otherwise equal under the chosen sort
 * (e.g. the same deal score), the one with an affiliate-monetizable listing
 * sorts first. It never runs before the sort's own primary comparison and
 * never affects which products qualify for the page — that qualification
 * happens earlier, at the query/filter level.
 */
export function compareForCatalogSort(
  a: ProductSearchResultItem,
  b: ProductSearchResultItem,
  sort: ProductCatalogSort,
  products: Map<string, PublicProduct>,
  affiliateAvailableByProductId?: Map<string, boolean>
): number {
  switch (sort) {
    case "name": {
      const diff = a.productName.localeCompare(b.productName);

      if (diff !== 0) return diff;
      break;
    }
    case "lowest-price": {
      const diff = priceOrInfinity(a) - priceOrInfinity(b);

      if (diff !== 0) return diff;
      break;
    }
    case "highest-price": {
      const diff = priceOrNegativeInfinity(b) - priceOrNegativeInfinity(a);

      if (diff !== 0) return diff;
      break;
    }
    case "best-deal": {
      const aHasDeal = a.activeDeal !== null;
      const bHasDeal = b.activeDeal !== null;

      if (aHasDeal !== bHasDeal) {
        return aHasDeal ? -1 : 1;
      }

      if (aHasDeal && bHasDeal) {
        const diff = b.activeDeal!.score - a.activeDeal!.score;

        if (diff !== 0) return diff;
      }
      break;
    }
    case "newest": {
      const aCreatedAt = products.get(a.productId)?.createdAt ?? "";
      const bCreatedAt = products.get(b.productId)?.createdAt ?? "";
      const diff = Date.parse(bCreatedAt) - Date.parse(aCreatedAt);

      if (diff !== 0) return diff;
      break;
    }
  }

  if (affiliateAvailableByProductId) {
    const aAffiliate = affiliateAvailableByProductId.get(a.productId) ?? false;
    const bAffiliate = affiliateAvailableByProductId.get(b.productId) ?? false;

    if (aAffiliate !== bAffiliate) {
      return aAffiliate ? -1 : 1;
    }
  }

  const nameDiff = a.productName.localeCompare(b.productName);

  return nameDiff !== 0 ? nameDiff : a.productId.localeCompare(b.productId);
}
