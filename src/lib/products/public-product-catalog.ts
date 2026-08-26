/**
 * Public product catalog for /products — every currently available tracked
 * canonical product (not just ones with an active deal), optionally filtered
 * by category/marketplace/deal-status.
 *
 * Uses the browser/public-safe `supabase` client (the publishable key), never
 * `supabaseAdmin` — same RLS-constrained posture as every other file in this
 * module.
 *
 * -----------------------------------------------------------------------------
 * MVP query strategy — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * PostgREST cannot sort/paginate parent `products` rows by an aggregate
 * (MIN/MAX) over child `listings.current_price`, nor by "does this product
 * have an active deal, and if so, its highest score" — both are per-product
 * DERIVED values, not plain columns, and expressing either at the database
 * level would need a view, a materialized column, or an RPC, none of which
 * this task allows.
 *
 * Instead: category/marketplace filters and the "has at least one active
 * listing" eligibility rule ARE pushed down to the database (via `!inner`
 * joins — see buildCatalogSelect), bounding the candidate set to at most
 * MAX_CATALOG_CANDIDATES matching products (ordered `created_at DESC`, so if
 * that cap is ever hit, the NEWEST matching products are the ones kept, not
 * an arbitrary cut). Deal-status filtering, price aggregation, sorting and
 * pagination all then happen in application code over that already-fetched,
 * bounded set — reusing buildSearchResultItem/compareForCatalogSort from
 * search-query.ts, the exact same helpers /search itself uses.
 *
 * This means: a catalog matching more than MAX_CATALOG_CANDIDATES distinct
 * products will silently only rank/filter/paginate over the newest
 * MAX_CATALOG_CANDIDATES of them. At today's fixture scale (~19 products)
 * this cap is nowhere close to being reached; it exists so this endpoint
 * never scans the entire table as the catalog grows. Revisit with a proper
 * materialized "lowest active price" column/view or an RPC if the real
 * catalog ever approaches this limit.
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
 * Same columns/nesting as PRODUCT_SELECT (public-product.ts) — same
 * RawProductRow/mapProduct on the other end — but `listings:listings!inner`
 * instead of a plain embed. The product PAGE deliberately keeps `listings`
 * non-inner so a product with zero active listings still renders its
 * identity (see public-product.ts); the CATALOG deliberately does the
 * opposite, per this task's eligibility rule: a product with no active
 * listing must not appear at all. `!inner` is what turns
 * `.eq("listings.is_active", true)` (and, when given,
 * `.eq("listings.marketplace.slug", ...)`) from a mere JOIN condition into a
 * real per-PRODUCT filter — the same "!inner makes a nested filter behave
 * like a WHERE, not just a JOIN condition" caveat already documented in
 * src/lib/deals/public-deals.ts.
 *
 * `category` toggles inner/plain exactly like buildDealSelect() in
 * public-deals.ts, for the identical reason: filtering `category.slug`
 * without `!inner` narrows the embed, not the parent rows.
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
      marketplace:marketplaces!inner ( name, slug ),
      merchant:merchants ( name ),
      deals ( id, score, current_price, reference_price, savings_amount, discount_percent, detected_at )
    )
  `;
}

/**
 * The full public catalog, filtered/sorted/paginated per `filters`.
 *
 * `filters.marketplaceSlug`, when given, also scopes which of a product's
 * listings feed its summary (lowest price / listing count / marketplace
 * count / active deal) — showing "Shopee products" with a price or listing
 * count that quietly includes non-Shopee listings would be misleading in
 * that filtered view. Without a marketplace filter, every active listing
 * across every marketplace counts, exactly like the product page.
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
      .eq("listings.is_active", true)
      .eq("listings.deals.status", "active")
      .order("created_at", { ascending: false })
      .limit(MAX_CATALOG_CANDIDATES);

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

    const rows = (data ?? []) as unknown as RawProductRow[];
    const products = rows.map(mapProduct);

    const productsById = new Map<string, PublicProduct>(
      products.map((product) => [product.id, product])
    );

    let items = products
      .map(buildSearchResultItem)
      .filter((item): item is ProductSearchResultItem => item !== null);

    // Deal-status filtering happens here, in application code, rather than
    // at the database level: PostgREST has no clean way to express "this
    // product has NO row matching X" (an anti-join) through the embed-filter
    // mechanism used everywhere else in this file, and `activeDeal` is
    // already computed above regardless — reusing it for both directions
    // (active/none) is simpler and more consistent than special-casing one
    // of them with a join trick and the other with this filter.
    if (filters.dealFilter === "active") {
      items = items.filter((item) => item.activeDeal !== null);
    } else if (filters.dealFilter === "none") {
      items = items.filter((item) => item.activeDeal === null);
    }

    items = [...items].sort((a, b) =>
      compareForCatalogSort(a, b, filters.sort, productsById)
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
