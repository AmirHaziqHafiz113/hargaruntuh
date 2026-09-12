/**
 * Public product catalog for /products — deal-first: every product returned
 * here currently has at least one active deal on at least one active
 * listing. Cheapskit is a deal-discovery surface, not a general product
 * catalogue, so there is no "browse every tracked product" mode; a product
 * that loses its only active deal simply stops appearing (its detail page
 * at /products/[slug] is unaffected — see public-product.ts).
 *
 * Uses the browser/public-safe `supabase` client (the publishable key), never
 * `supabaseAdmin` — same RLS-constrained posture as every other file in this
 * module.
 *
 * -----------------------------------------------------------------------------
 * MVP query strategy — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * PostgREST cannot sort/paginate parent `products` rows by an aggregate
 * (MIN/MAX) over child `listings.current_price`, nor by "this product's
 * highest deal score" — both are per-product DERIVED values, not plain
 * columns, and expressing either at the database level would need a view, a
 * materialized column, or an RPC, none of which this task allows.
 *
 * Instead: category/marketplace filters and the "has at least one active
 * listing with an active deal" eligibility rule ARE pushed down to the
 * database (via `!inner` joins — see buildCatalogSelect), bounding the
 * candidate set to at most MAX_CATALOG_CANDIDATES matching products (ordered
 * `created_at DESC`, so if that cap is ever hit, the NEWEST matching
 * products are the ones kept, not an arbitrary cut). Price aggregation,
 * sorting and pagination all then happen in application code over that
 * already-fetched, bounded set — reusing buildSearchResultItem/
 * compareForCatalogSort from search-query.ts, the exact same helpers
 * /search itself uses.
 *
 * This means: a catalog matching more than MAX_CATALOG_CANDIDATES distinct
 * deal-qualifying products will silently only rank/paginate over the newest
 * MAX_CATALOG_CANDIDATES of them. At today's fixture scale this cap is
 * nowhere close to being reached; it exists so this endpoint never scans the
 * entire table as the catalog grows. Revisit with a proper materialized
 * "best active deal score" column/view or an RPC if the real catalog ever
 * approaches this limit.
 */

import { supabase } from "@/lib/supabase";

import { mapProduct, type RawProductRow } from "./public-product";
import { buildSearchResultItem, compareForCatalogSort } from "./search-query";
import type {
  ProductCatalogFilters,
  ProductSearchResultItem,
  PublicProduct,
  PublicProductCatalogPageResult,
} from "./types";

export const CATALOG_PAGE_SIZE = 24;

/** See the module doc above — the bounded candidate cap, not a true row limit on the whole catalog. */
const MAX_CATALOG_CANDIDATES = 500;

/**
 * PRODUCTION INCIDENT FIX (public-site timeouts/524s) — read before
 * changing. This query's `listings` embed was UNBOUNDED per product: fine
 * when canonical identity matching didn't exist and a product had ~1
 * listing, but after that feature shipped, one canonical product can
 * legitimately carry MANY listings (every retailer/seller selling the same
 * real-world item). With up to MAX_CATALOG_CANDIDATES=500 parent product
 * rows and an unbounded nested `listings` (each with its own
 * marketplace/merchant/deals sub-embeds), a handful of heavily-merged
 * products was enough to balloon this single query's payload/scan far
 * past what a catalog "card" or "related products" list actually needs —
 * and this exact query runs on EVERY /products/[slug] page load (twice,
 * for the same-category and fallback related-products pools) plus /products
 * itself, per src/app/(public)/products/[slug]/page.tsx.
 *
 * Fix: bound the number of listings embedded PER PRODUCT to the cheapest
 * few — a card/related-product tile only ever needs "identity, best/
 * current listing, image, price, discount" (task's own wording), never a
 * product's full offer list. `listingCount`/`marketplaceCount` on the
 * resulting card become an accurate count of at most this many listings
 * rather than the product's true total when a product exceeds the cap —
 * an honest, minor, and clearly worthwhile trade-off for the ability to
 * navigate here at all. The full, uncapped offer list is still exactly
 * what /products/[slug]'s OWN primary query (getPublicProductBySlug,
 * public-product.ts) returns for that one specific product — this cap
 * only applies to the bounded MULTI-product candidate pool this file
 * queries, never to a single product's own detail page.
 */
const MAX_LISTINGS_PER_CATALOG_CARD = 8;

/**
 * Same columns/nesting as PRODUCT_SELECT (public-product.ts) — same
 * RawProductRow/mapProduct on the other end — with two deliberate
 * differences from the product-detail page's own select:
 *
 * 1. `listings:listings!inner` (the product page keeps this a plain embed so
 *    a product with zero active listings still renders its identity).
 * 2. `deals!inner`, nested inside that already-`!inner` `listings` embed.
 *    PostgREST turns a nested `!inner` embed's `.eq()` into a genuine
 *    parent-row-restricting filter, not merely a narrowing of the returned
 *    array — the same "!inner makes a nested filter behave like a WHERE, not
 *    just a JOIN condition" convention already documented in
 *    src/lib/deals/public-deals.ts. Combined with
 *    `.eq("listings.deals.status", "active")` below, this is what makes the
 *    catalog deal-first AT THE DATABASE LEVEL: a listing with no active deal
 *    is dropped from the embed entirely, and a product left with zero
 *    listings as a result never comes back as a row at all (same `!inner`
 *    propagation `listings!inner` already relies on for "no active
 *    listing = not returned"). A candidate, expired, rejected or hidden deal
 *    never reaches this query in the first place — the exact same
 *    `status = 'active'` gate every other public deal read in this codebase
 *    uses, not a reimplementation of deal validity.
 *
 * `category` toggles inner/plain exactly like buildDealSelect() in
 * public-deals.ts, for the identical reason: filtering `category.slug`
 * without `!inner` narrows the embed, not the parent rows.
 *
 * `affiliate_url` is selected only to compute a MERCHANDISING tie-break in
 * sorting (see buildAffiliateAvailabilityMap/compareForCatalogSort) — it is
 * never returned to the client and never factors into whether a product
 * qualifies for this page. The product page's own CTAs resolve through
 * /go/{listingId} rather than trusting a client-visible affiliate URL; this
 * file reads the column server-side for the same reason but never exposes
 * it, for the same reason documented in public-product.ts.
 */
function buildCatalogSelect(filterByCategory: boolean): string {
  const categoryRelation = filterByCategory
    ? "category:categories!inner ( name, slug )"
    : "category:categories ( name, slug )";

  return `
    id,
    slug,
    name,
    brand,
    description,
    image_url,
    created_at,
    ${categoryRelation},
    listings:listings!inner (
      id,
      external_variant_id,
      title,
      current_price,
      original_price,
      currency,
      image_url,
      rating,
      review_count,
      stock_status,
      last_seen_at,
      affiliate_url,
      marketplace:marketplaces!inner ( name, slug ),
      merchant:merchants ( name ),
      deals!inner ( id, score, current_price, reference_price, savings_amount, discount_percent, detected_at )
    )
  `;
}

interface RawAffiliateListingRow {
  affiliate_url: string | null;
}

interface RawAffiliateProductRow {
  id: string;
  listings: RawAffiliateListingRow[] | null;
}

/**
 * Whether each product has at least one listing with an affiliate URL — a
 * separate, narrow read off the same already-fetched rows, kept out of
 * RawProductRow/mapProduct/PublicProduct so the shared /products/[slug]
 * shape never carries affiliate_url. Merchandising-only, per
 * compareForCatalogSort's own doc: it can only break a tie, never decide
 * whether a product appears.
 */
function buildAffiliateAvailabilityMap(rows: RawAffiliateProductRow[]): Map<string, boolean> {
  return new Map(
    rows.map((row) => [
      row.id,
      (row.listings ?? []).some((listing) => Boolean(listing.affiliate_url)),
    ])
  );
}

/**
 * The deal-first public catalog, filtered/sorted/paginated per `filters`.
 * Every returned item has at least one currently active deal — see
 * buildCatalogSelect's doc for how that's enforced at the query level.
 *
 * `filters.marketplaceSlug`, when given, also scopes which of a product's
 * listings feed its summary (lowest price / listing count / marketplace
 * count / active deal) — showing "Shopee products" with a price or listing
 * count that quietly includes non-Shopee listings would be misleading in
 * that filtered view. Without a marketplace filter, every active,
 * deal-bearing listing across every marketplace counts.
 */
export async function getPublicProductsPage(
  filters: ProductCatalogFilters
): Promise<PublicProductCatalogPageResult> {
  try {
    const filterByCategory = filters.categorySlug !== undefined;
    const select = buildCatalogSelect(filterByCategory);

    let query = supabase
      .from("products")
      .select(select)
      // Admin product lifecycle (Hide/Archive) — never listed publicly.
      .eq("status", "active")
      .eq("listings.is_active", true)
      .eq("listings.deals.status", "active")
      .order("created_at", { ascending: false })
      .limit(MAX_CATALOG_CANDIDATES)
      // See MAX_LISTINGS_PER_CATALOG_CARD's own doc — bounds the nested
      // `listings` embed PER PRODUCT so a heavily-merged canonical product
      // can never balloon this query's payload/scan. Cheapest-first so the
      // capped set is the most relevant one for a "best price" card.
      .order("current_price", { ascending: true, referencedTable: "listings" })
      .limit(MAX_LISTINGS_PER_CATALOG_CARD, { referencedTable: "listings" });

    if (filters.categorySlug !== undefined) {
      query = query.eq("category.slug", filters.categorySlug);
    }

    if (filters.marketplaceSlug !== undefined) {
      query = query.eq("listings.marketplace.slug", filters.marketplaceSlug);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[public-product-catalog] catalog query failed:", error.message);

      return { status: "error" };
    }

    const rawRows = data ?? [];
    const rows = rawRows as unknown as RawProductRow[];
    const products = rows.map(mapProduct);

    const productsById = new Map<string, PublicProduct>(
      products.map((product) => [product.id, product])
    );

    const affiliateAvailableByProductId = buildAffiliateAvailabilityMap(
      rawRows as unknown as RawAffiliateProductRow[]
    );

    // buildCatalogSelect's `deals!inner` already makes the database itself
    // only return products with a currently active deal; this filter is a
    // defense-in-depth invariant check (the same posture mapListing already
    // takes on `listing.marketplace` in public-product.ts), not the primary
    // qualification mechanism — a no-deal product should never reach this
    // line, but /products must never show one even if it did.
    const items = products
      .map(buildSearchResultItem)
      .filter((item): item is ProductSearchResultItem => item !== null && item.activeDeal !== null)
      .sort((a, b) =>
        compareForCatalogSort(a, b, filters.sort, productsById, affiliateAvailableByProductId)
      );

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE));
    // Never negative, never beyond the last real page — same clamping
    // philosophy as getPublicDealsPage (src/lib/deals/public-deals.ts).
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * CATALOG_PAGE_SIZE;

    return {
      status: "ok",
      items: items.slice(from, from + CATALOG_PAGE_SIZE),
      page,
      pageSize: CATALOG_PAGE_SIZE,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[public-product-catalog] catalog query threw:", error);

    return { status: "error" };
  }
}
