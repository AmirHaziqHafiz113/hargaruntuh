/**
 * Public product search for /search.
 *
 * Uses the browser/public-safe `supabase` client (the publishable key), never
 * `supabaseAdmin` — same RLS-constrained posture as every other file in this
 * module.
 *
 * -----------------------------------------------------------------------------
 * MVP search strategy — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * There is no full-text search index in this schema yet (see task scope: "we
 * will only add database-level FTS/indexing later if this MVP search proves
 * insufficient"). Instead:
 *
 *   1. Four independent, BOUNDED discovery queries each look for products
 *      whose `name`, `brand`, active listings' `title`, or active listings'
 *      merchant `name` contains EVERY word of the query (chained `.ilike()`
 *      calls on the query builder AND together implicitly — never a
 *      hand-built PostgREST filter string, which is what the task's
 *      "don't blindly interpolate search text" warning is about). Each is
 *      capped at PER_SOURCE_CANDIDATE_LIMIT rows.
 *   2. The resulting product ids are merged into one deduplicated set,
 *      capped again at MAX_TOTAL_CANDIDATES.
 *   3. ONE further query fetches full product+listings+deal detail for
 *      exactly that candidate set (reusing the exact same select/mapper as
 *      the product page — see PRODUCT_SELECT/mapProduct in
 *      public-product.ts).
 *   4. Relevance ranking, sorting, and pagination all happen in application
 *      code against that already-fetched, bounded candidate set.
 *
 * This is NOT full-text search and does not rank by linguistic relevance,
 * word frequency, or typo tolerance — it is five plain tiers over substrings
 * already in memory (see relevanceTier in search-query.ts). It is bounded
 * and understandable, not exhaustive: a query matching more than
 * MAX_TOTAL_CANDIDATES distinct products will silently only rank/paginate
 * over the first MAX_TOTAL_CANDIDATES found, which is an explicit, accepted
 * MVP limitation at today's catalog size, not a bug.
 *
 * The four discovery queries below are written out directly rather than
 * through a shared generic helper: this project's Supabase client has no
 * generated `Database` type parameter (see src/lib/supabase.ts), so a
 * query-builder value passed between functions has no stable type to share
 * safely — the existing codebase (e.g. src/lib/deals/public-deals.ts)
 * follows the same "write the chain out directly" convention.
 */

import { supabase } from "@/lib/supabase";

import { mapProduct, PRODUCT_SELECT, type RawProductRow } from "./public-product";
import {
  buildContainsPattern,
  buildSearchResultItem,
  compareForSort,
  splitSearchWords,
} from "./search-query";
import type {
  ProductSearchFilters,
  ProductSearchResultItem,
  PublicProduct,
  PublicProductSearchPageResult,
} from "./types";

export const SEARCH_PAGE_SIZE = 24;

/** Rows considered per discovery source. Deliberately small — this is a bounded candidate search, not a scan of the whole catalog. */
const PER_SOURCE_CANDIDATE_LIMIT = 200;

/** Hard ceiling on the merged, deduplicated candidate set before the detail query runs. */
const MAX_TOTAL_CANDIDATES = 500;
/** See the enrichment query's own doc (searchPublicProducts) — bounds listings embedded PER PRODUCT, not total candidates. */
const MAX_LISTINGS_PER_SEARCH_CARD = 8;

/** Product ids whose `name` contains every word (chained `.ilike()` = implicit AND). */
async function findCandidateIdsByProductName(words: string[]): Promise<string[]> {
  try {
    let query = supabase.from("products").select("id").eq("status", "active").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[public-product-search] candidate query failed (products.name):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[public-product-search] candidate query threw (products.name):", error);

    return [];
  }
}

/** Product ids whose `brand` contains every word. ILIKE against a NULL brand simply never matches — no extra null-check needed. */
async function findCandidateIdsByProductBrand(words: string[]): Promise<string[]> {
  try {
    let query = supabase.from("products").select("id").eq("status", "active").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("brand", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[public-product-search] candidate query failed (products.brand):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[public-product-search] candidate query threw (products.brand):", error);

    return [];
  }
}

/** Product ids (via each matching listing's `product_id`) whose active listing `title` contains every word. */
async function findCandidateIdsByListingTitle(words: string[]): Promise<string[]> {
  try {
    let query = supabase
      .from("listings")
      .select("product_id, product:products!inner ( status )")
      .eq("is_active", true)
      // Admin product lifecycle (Hide/Archive) — a listing whose product is
      // hidden/archived must never surface a product id for search, even via
      // its listing title.
      .eq("product.status", "active")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("title", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[public-product-search] candidate query failed (listings.title):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ product_id: string }>).map((row) => row.product_id);
  } catch (error) {
    console.error("[public-product-search] candidate query threw (listings.title):", error);

    return [];
  }
}

/**
 * Product ids whose active listings' merchant name contains every word.
 * `merchant:merchants!inner` is required for the nested
 * `.ilike("merchant.name", ...)` filter to actually restrict which rows
 * come back — the same "!inner makes a nested filter behave as a real
 * WHERE, not just a JOIN condition" pattern already relied on in
 * src/lib/deals/public-deals.ts.
 */
async function findCandidateIdsByMerchantName(words: string[]): Promise<string[]> {
  try {
    let query = supabase
      .from("listings")
      .select("product_id, merchant:merchants!inner ( name ), product:products!inner ( status )")
      .eq("is_active", true)
      // Admin product lifecycle (Hide/Archive) — see findCandidateIdsByListingTitle above.
      .eq("product.status", "active")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("merchant.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error(
        "[public-product-search] candidate query failed (listings.merchant.name):",
        error.message
      );

      return [];
    }

    return ((data ?? []) as unknown as Array<{ product_id: string }>).map(
      (row) => row.product_id
    );
  } catch (error) {
    console.error(
      "[public-product-search] candidate query threw (listings.merchant.name):",
      error
    );

    return [];
  }
}

/**
 * Runs all four discovery sources concurrently and merges them into one
 * deduplicated, capped set. A failure in any ONE source degrades to zero
 * candidates from that source only (already logged where it happened) —
 * search staying partially useful beats failing the whole request over one
 * degraded match dimension.
 */
async function findCandidateProductIds(words: string[]): Promise<Set<string>> {
  const [byName, byBrand, byListingTitle, byMerchantName] = await Promise.all([
    findCandidateIdsByProductName(words),
    findCandidateIdsByProductBrand(words),
    findCandidateIdsByListingTitle(words),
    findCandidateIdsByMerchantName(words),
  ]);

  const candidateIds = new Set<string>();

  for (const id of [...byName, ...byBrand, ...byListingTitle, ...byMerchantName]) {
    if (candidateIds.size >= MAX_TOTAL_CANDIDATES) {
      break;
    }

    candidateIds.add(id);
  }

  return candidateIds;
}

const EMPTY_PAGE_RESULT: PublicProductSearchPageResult = {
  status: "ok",
  items: [],
  page: 1,
  pageSize: SEARCH_PAGE_SIZE,
  total: 0,
  totalPages: 1,
};

/**
 * Searches canonical products for `filters.query`, ranked/sorted/paginated
 * per `filters.sort`/`filters.page`. A blank `filters.query` short-circuits
 * to an empty, zero-query result — see the module doc above and
 * ProductSearchFilters — this function is always safe to call unconditionally.
 *
 * A product with no currently active listing is omitted from results
 * entirely, even if its name/brand matched — see buildSearchResultItem.
 */
export async function searchPublicProducts(
  filters: ProductSearchFilters
): Promise<PublicProductSearchPageResult> {
  if (filters.query.length === 0) {
    return EMPTY_PAGE_RESULT;
  }

  try {
    const words = splitSearchWords(filters.query);
    const candidateIds = await findCandidateProductIds(words);

    if (candidateIds.size === 0) {
      return EMPTY_PAGE_RESULT;
    }

    const { data, error } = await supabase
      .from("products")
      .select(PRODUCT_SELECT)
      .in("id", Array.from(candidateIds))
      // Admin product lifecycle (Hide/Archive) — defense-in-depth even
      // though the discovery queries above already exclude these.
      .eq("status", "active")
      .eq("listings.is_active", true)
      .eq("listings.deals.status", "active")
      // PRODUCTION INCIDENT FIX (public-site timeouts) — same reasoning as
      // public-product-catalog.ts's own MAX_LISTINGS_PER_CATALOG_CARD: this
      // fans out across up to MAX_TOTAL_CANDIDATES products at once, so an
      // unbounded `listings` embed per product (now that canonical identity
      // matching lets one product carry many listings) could balloon a
      // single search request's payload/scan far past what a search RESULT
      // CARD needs. Never applied to getPublicProductBySlug (public-product.ts)
      // — a single product's own detail page legitimately shows its full
      // offer list (task section 5), only this fanned-out search query caps it.
      .order("current_price", { ascending: true, referencedTable: "listings" })
      .limit(MAX_LISTINGS_PER_SEARCH_CARD, { referencedTable: "listings" });

    if (error) {
      console.error("[public-product-search] detail query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawProductRow[];
    const products = rows.map(mapProduct);

    const productsById = new Map<string, PublicProduct>(
      products.map((product) => [product.id, product])
    );

    const items = products
      .map(buildSearchResultItem)
      .filter((item): item is ProductSearchResultItem => item !== null)
      .sort((a, b) => compareForSort(a, b, filters.sort, productsById, filters.query));

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / SEARCH_PAGE_SIZE));
    // Never negative, never beyond the last real page — same clamping
    // philosophy as getPublicDealsPage (src/lib/deals/public-deals.ts).
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * SEARCH_PAGE_SIZE;

    return {
      status: "ok",
      items: items.slice(from, from + SEARCH_PAGE_SIZE),
      page,
      pageSize: SEARCH_PAGE_SIZE,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[public-product-search] search threw:", error);

    return { status: "error" };
  }
}
