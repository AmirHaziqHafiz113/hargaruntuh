/**
 * Server-only admin product reads for /admin/products.
 *
 * Uses `supabaseAdmin` throughout (per the task's explicit instruction),
 * even though `products`/`listings`/`marketplaces`/`merchants` are also
 * publicly readable — this keeps the whole admin catalog module
 * self-contained on one client rather than mixing two.
 *
 * -----------------------------------------------------------------------------
 * Architecture — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * Unlike the public catalog (src/lib/products/public-product-catalog.ts),
 * admin must show products with ZERO active listings (no "at least one
 * active listing" eligibility filter), and its `deal`/`availability`
 * filters both require knowing a product's FULL listing/deal picture before
 * they can even be evaluated. Rather than juggling conditional `!inner`
 * joins for some filters and JS-side filtering for others, this fetches ONE
 * bounded candidate set (every product's full name/brand/category plus
 * EVERY listing — active or not — with its marketplace and any active deal;
 * capped at MAX_PRODUCT_CANDIDATES, newest first), derives each product's
 * full summary once, and applies every filter (search, category,
 * marketplace, deal, availability) plus sorting and pagination in
 * application code against that already-fetched set.
 *
 * This means a catalog with more than MAX_PRODUCT_CANDIDATES products would
 * silently only ever consider the newest MAX_PRODUCT_CANDIDATES of them —
 * an explicit, accepted MVP limitation at today's scale (~19 products), not
 * a bug. Revisit with a materialized summary view/RPC if the real catalog
 * ever approaches this limit.
 *
 * Search reuses the same safe pattern as /search and /admin/deals: bounded,
 * per-column `.ilike()` discovery queries (chained per word = implicit AND;
 * never a hand-built `.or()` string) resolve to a set of candidate product
 * ids, which becomes one more `.in("id", ...)` filter.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";

import {
  ADMIN_PRODUCTS_PAGE_SIZE,
  type AdminProductFilters,
  type AdminProductMetrics,
  type AdminProductRow,
  type AdminProductsPageResult,
  type ProductStatus,
} from "./types";

export { ADMIN_PRODUCTS_PAGE_SIZE };
const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_PRODUCT_CANDIDATES = 500;

function toNumber(value: unknown): number {
  return Number(value);
}

// -----------------------------------------------------------------------------
// Search discovery
// -----------------------------------------------------------------------------

async function findProductIdsByColumn(column: "name" | "brand", words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("products").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike(column, buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error(`[admin-products] candidate query failed (products.${column}):`, error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error(`[admin-products] candidate query threw (products.${column}):`, error);

    return [];
  }
}

async function findProductIdsByListingTitle(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("listings").select("product_id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("title", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-products] candidate query failed (listings.title):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ product_id: string }>).map((row) => row.product_id);
  } catch (error) {
    console.error("[admin-products] candidate query threw (listings.title):", error);

    return [];
  }
}

async function findProductIdsByMerchantName(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("listings")
      .select("product_id, merchant:merchants!inner ( name )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("merchant.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-products] candidate query failed (merchant.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ product_id: string }>).map((row) => row.product_id);
  } catch (error) {
    console.error("[admin-products] candidate query threw (merchant.name):", error);

    return [];
  }
}

async function findCandidateProductIds(words: string[]): Promise<Set<string>> {
  const [byName, byBrand, byListingTitle, byMerchant] = await Promise.all([
    findProductIdsByColumn("name", words),
    findProductIdsByColumn("brand", words),
    findProductIdsByListingTitle(words),
    findProductIdsByMerchantName(words),
  ]);

  const ids = new Set<string>();

  for (const id of [...byName, ...byBrand, ...byListingTitle, ...byMerchant]) {
    if (ids.size >= MAX_PRODUCT_CANDIDATES) {
      break;
    }

    ids.add(id);
  }

  return ids;
}

// -----------------------------------------------------------------------------
// Main fetch + summary derivation
// -----------------------------------------------------------------------------

/**
 * `deals` is filtered to `status = 'active'` as a JOIN CONDITION only (the
 * embed stays non-inner, so a listing with none still appears) — the same
 * pattern already established in src/lib/products/public-product.ts. The
 * full "genuinely active right now" time-window check (`starts_at`/
 * `expires_at`) still happens in JS below, since `supabaseAdmin` bypasses
 * the RLS policy that would otherwise guarantee it — see selectBestActiveDeal.
 */
const ADMIN_PRODUCT_SELECT = `
  id,
  slug,
  name,
  brand,
  image_url,
  status,
  created_at,
  category:categories ( name, slug ),
  listings:listings (
    id,
    is_active,
    current_price,
    marketplace:marketplaces!inner ( slug ),
    deals ( id, status, score, discount_percent, starts_at, expires_at )
  )
`;

interface RawDealCandidate {
  id: string;
  status: string;
  score: number | string;
  discount_percent: number | string | null;
  starts_at: string;
  expires_at: string | null;
}

interface RawProductListing {
  id: string;
  is_active: boolean;
  current_price: number | string;
  marketplace: { slug: string } | null;
  deals: RawDealCandidate[] | null;
}

interface RawAdminProductRow {
  id: string;
  slug: string;
  name: string;
  brand: string | null;
  image_url: string | null;
  status: string;
  created_at: string;
  category: { name: string; slug: string } | null;
  listings: RawProductListing[] | null;
}

function toProductStatus(value: string): ProductStatus {
  return value === "hidden" || value === "archived" ? value : "active";
}

/** Internal-only shape used for filtering before the public AdminProductRow is returned — `marketplaceSlugs` isn't part of the public row. */
interface AdminProductSummary extends AdminProductRow {
  marketplaceSlugs: Set<string>;
}

/** The highest-scoring GENUINELY active deal among a product's listings, or null. Deterministic tie-break on listingId — never marketplace identity, mirroring src/lib/products/search-query.ts's selectBestActiveDeal. */
function findBestActiveDeal(
  listings: RawProductListing[],
  now: Date
): { discountPercent: number | null; score: number } | null {
  let best: { discountPercent: number | null; score: number; listingId: string } | null = null;

  for (const listing of listings) {
    for (const deal of listing.deals ?? []) {
      if (deal.status !== "active") {
        continue;
      }

      const startsAt = new Date(deal.starts_at);
      const expiresAt = deal.expires_at ? new Date(deal.expires_at) : null;

      if (startsAt.getTime() > now.getTime()) {
        continue;
      }

      if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) {
        continue;
      }

      const score = toNumber(deal.score);
      const discountPercent = deal.discount_percent === null ? null : toNumber(deal.discount_percent);

      if (
        best === null ||
        score > best.score ||
        (score === best.score && listing.id.localeCompare(best.listingId) < 0)
      ) {
        best = { discountPercent, score, listingId: listing.id };
      }
    }
  }

  return best ? { discountPercent: best.discountPercent, score: best.score } : null;
}

function summarizeProduct(row: RawAdminProductRow, now: Date): AdminProductSummary {
  const listings = row.listings ?? [];
  const activeListings = listings.filter((listing) => listing.is_active);
  const activePrices = activeListings.map((listing) => toNumber(listing.current_price));
  const marketplaceSlugs = new Set(
    listings.map((listing) => listing.marketplace?.slug).filter((slug): slug is string => Boolean(slug))
  );
  const bestDeal = findBestActiveDeal(listings, now);

  return {
    productId: row.id,
    productSlug: row.slug,
    productName: row.name,
    brand: row.brand,
    imageUrl: row.image_url,
    status: toProductStatus(row.status),
    categoryName: row.category?.name ?? null,
    categorySlug: row.category?.slug ?? null,
    listingCount: listings.length,
    activeListingCount: activeListings.length,
    marketplaceCount: marketplaceSlugs.size,
    lowestActivePrice: activePrices.length > 0 ? Math.min(...activePrices) : null,
    highestActivePrice: activePrices.length > 0 ? Math.max(...activePrices) : null,
    hasActiveDeal: bestDeal !== null,
    bestActiveDealDiscountPercent: bestDeal?.discountPercent ?? null,
    bestActiveDealScore: bestDeal?.score ?? null,
    createdAt: row.created_at,
    marketplaceSlugs,
  };
}

function priceOrInfinity(value: number | null): number {
  return value ?? Number.POSITIVE_INFINITY;
}

function priceOrNegativeInfinity(value: number | null): number {
  return value ?? Number.NEGATIVE_INFINITY;
}

function compareProducts(
  a: AdminProductSummary,
  b: AdminProductSummary,
  sort: AdminProductFilters["sort"]
): number {
  switch (sort) {
    case "name": {
      const diff = a.productName.localeCompare(b.productName);

      if (diff !== 0) return diff;
      break;
    }
    case "most-listings": {
      const diff = b.listingCount - a.listingCount;

      if (diff !== 0) return diff;
      break;
    }
    case "lowest-price": {
      const diff = priceOrInfinity(a.lowestActivePrice) - priceOrInfinity(b.lowestActivePrice);

      if (diff !== 0) return diff;
      break;
    }
    case "highest-price": {
      const diff = priceOrNegativeInfinity(b.highestActivePrice) - priceOrNegativeInfinity(a.highestActivePrice);

      if (diff !== 0) return diff;
      break;
    }
    case "best-deal": {
      if (a.hasActiveDeal !== b.hasActiveDeal) {
        return a.hasActiveDeal ? -1 : 1;
      }

      if (a.hasActiveDeal && b.hasActiveDeal) {
        const diff = (b.bestActiveDealScore ?? 0) - (a.bestActiveDealScore ?? 0);

        if (diff !== 0) return diff;
      }
      break;
    }
    case "newest":
    default: {
      const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);

      if (diff !== 0) return diff;
      break;
    }
  }

  const nameDiff = a.productName.localeCompare(b.productName);

  return nameDiff !== 0 ? nameDiff : a.productId.localeCompare(b.productId);
}

/**
 * Fetches the bounded candidate set (see module doc) and maps it to
 * summaries. Shared by getAdminProductsPage (further filtered/sorted/
 * paginated) and getAdminProductMetrics (aggregated as-is, unfiltered).
 */
async function loadProductCandidates(
  candidateIds: Set<string> | null
): Promise<AdminProductSummary[] | null> {
  try {
    let query = supabaseAdmin
      .from("products")
      .select(ADMIN_PRODUCT_SELECT)
      // Join-condition only (deals stays non-inner, so a listing with none
      // still appears) — trims the embed to active-status deal rows instead
      // of every historical one. The full time-window check still happens
      // in JS (findBestActiveDeal), since supabaseAdmin bypasses the RLS
      // policy that would otherwise guarantee it.
      .eq("listings.deals.status", "active")
      .order("created_at", { ascending: false })
      .limit(MAX_PRODUCT_CANDIDATES);

    if (candidateIds !== null) {
      query = query.in("id", Array.from(candidateIds));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-products] candidate fetch failed:", error.message);

      return null;
    }

    const rows = (data ?? []) as unknown as RawAdminProductRow[];
    const now = new Date();

    return rows.map((row) => summarizeProduct(row, now));
  } catch (error) {
    console.error("[admin-products] candidate fetch threw:", error);

    return null;
  }
}

export async function getAdminProductsPage(
  filters: AdminProductFilters
): Promise<AdminProductsPageResult> {
  const words = splitSearchWords(filters.query);
  const isSearching = words.length > 0;
  const candidateIds = isSearching ? await findCandidateProductIds(words) : null;

  if (candidateIds !== null && candidateIds.size === 0) {
    return { status: "ok", products: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  const summaries = await loadProductCandidates(candidateIds);

  if (summaries === null) {
    return { status: "error" };
  }

  let items = summaries;

  if (filters.categorySlug !== undefined) {
    items = items.filter((product) => product.categorySlug === filters.categorySlug);
  }

  if (filters.marketplaceSlug !== undefined) {
    const marketplaceSlug = filters.marketplaceSlug;

    items = items.filter((product) => product.marketplaceSlugs.has(marketplaceSlug));
  }

  if (filters.deal === "active") {
    items = items.filter((product) => product.hasActiveDeal);
  } else if (filters.deal === "none") {
    items = items.filter((product) => !product.hasActiveDeal);
  }

  if (filters.availability === "active-listings") {
    items = items.filter((product) => product.activeListingCount > 0);
  } else if (filters.availability === "no-active-listings") {
    items = items.filter((product) => product.activeListingCount === 0);
  }

  // Product lifecycle (Hide/Archive): "active" (the default) shows both
  // active AND hidden products — an admin must still see a hidden product
  // in the normal view, per this task's Hide vs. Archive distinction — and
  // only excludes archived ones. "archived" shows ONLY archived products.
  // "all" applies no filter at all.
  if (filters.visibility === "active") {
    items = items.filter((product) => product.status !== "archived");
  } else if (filters.visibility === "archived") {
    items = items.filter((product) => product.status === "archived");
  }

  items = [...items].sort((a, b) => compareProducts(a, b, filters.sort));

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
  const page = Math.min(filters.page, totalPages);
  const from = (page - 1) * filters.pageSize;

  return {
    status: "ok",
    products: items.slice(from, from + filters.pageSize),
    page,
    pageSize: filters.pageSize,
    total,
    totalPages,
  };
}

/**
 * Page-top summaries — deliberately UNFILTERED (independent of whatever
 * search/filter the admin currently has applied), same "at a glance overall
 * state" philosophy as the /admin overview dashboard. Reuses the exact same
 * bounded candidate fetch as the list, just aggregated differently.
 */
export async function getAdminProductMetrics(): Promise<AdminProductMetrics> {
  const summaries = await loadProductCandidates(null);

  if (summaries === null) {
    const failed = { status: "error" as const };

    return {
      totalProducts: failed,
      productsWithActiveListing: failed,
      productsWithActiveDeal: failed,
      productsWithNoActiveListing: failed,
      archivedProducts: failed,
    };
  }

  return {
    totalProducts: { status: "ok", value: summaries.length },
    productsWithActiveListing: {
      status: "ok",
      value: summaries.filter((product) => product.activeListingCount > 0).length,
    },
    productsWithActiveDeal: {
      status: "ok",
      value: summaries.filter((product) => product.hasActiveDeal).length,
    },
    productsWithNoActiveListing: {
      status: "ok",
      value: summaries.filter((product) => product.activeListingCount === 0).length,
    },
    archivedProducts: {
      status: "ok",
      value: summaries.filter((product) => product.status === "archived").length,
    },
  };
}

export interface AdminProductDetail {
  productId: string;
  productSlug: string;
  productName: string;
  brand: string | null;
  description: string | null;
  imageUrl: string | null;
  status: ProductStatus;
  categoryId: string | null;
  categorySlug: string | null;
  listings: Array<{
    listingId: string;
    marketplaceSlug: string;
    marketplaceName: string;
    productUrl: string;
    affiliateUrl: string | null;
  }>;
}

export type AdminProductDetailResult = { status: "ok"; product: AdminProductDetail } | { status: "not_found" } | { status: "error" };

/** One product's full editable detail, for /admin/products/[id]/edit. Not part of the bounded-candidate list architecture above — a single-row lookup by primary key. */
export async function getAdminProductById(productId: string): Promise<AdminProductDetailResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("products")
      .select(
        `
        id, slug, name, brand, description, image_url, status, category_id,
        category:categories ( slug ),
        listings:listings ( id, product_url, affiliate_url, marketplace:marketplaces!inner ( slug, name ) )
      `
      )
      .eq("id", productId)
      .maybeSingle();

    if (error) {
      console.error("[admin-products] product detail query failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as unknown as {
      id: string;
      slug: string;
      name: string;
      brand: string | null;
      description: string | null;
      image_url: string | null;
      status: string;
      category_id: string | null;
      category: { slug: string } | null;
      listings: Array<{
        id: string;
        product_url: string;
        affiliate_url: string | null;
        marketplace: { slug: string; name: string } | null;
      }> | null;
    };

    return {
      status: "ok",
      product: {
        productId: row.id,
        productSlug: row.slug,
        productName: row.name,
        brand: row.brand,
        description: row.description,
        imageUrl: row.image_url,
        status: toProductStatus(row.status),
        categoryId: row.category_id,
        categorySlug: row.category?.slug ?? null,
        listings: (row.listings ?? [])
          .filter((listing): listing is typeof listing & { marketplace: { slug: string; name: string } } => listing.marketplace !== null)
          .map((listing) => ({
            listingId: listing.id,
            marketplaceSlug: listing.marketplace.slug,
            marketplaceName: listing.marketplace.name,
            productUrl: listing.product_url,
            affiliateUrl: listing.affiliate_url,
          })),
      },
    };
  } catch (error) {
    console.error("[admin-products] product detail query threw:", error);

    return { status: "error" };
  }
}
