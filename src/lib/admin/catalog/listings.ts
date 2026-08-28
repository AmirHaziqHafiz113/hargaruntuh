/**
 * Server-only admin listing reads for /admin/listings.
 *
 * Uses `supabaseAdmin` throughout. Same bounded-candidate architecture as
 * src/lib/admin/catalog/products.ts, for the same reason: several filters
 * (`priceHealth`) and two sort modes (`recently-observed`, `stale-first`)
 * are derived from batched price-history data that cannot be pushed into a
 * PostgREST WHERE/ORDER BY without a materialized column/view or an RPC —
 * both out of scope for this task. Rather than splitting listings into "DB
 * pageable" and "JS pageable" code paths depending on which filter/sort is
 * active, EVERY request fetches one bounded candidate set (capped at
 * MAX_LISTING_CANDIDATES, newest-first), enriches it with a single batched
 * price-history query, and applies every filter/sort/pagination step in
 * application code. Documented, accepted MVP limitation at today's scale
 * (~20 listings) — revisit with a materialized view/RPC if the real catalog
 * ever approaches the cap.
 *
 * Price history is fetched ONCE per request, for exactly the listings in
 * the current candidate set — never one query per listing (see
 * loadPriceHistoryByListingId). At most one such batch query exists per
 * page load; getAdminListingMetrics() reuses the exact same batch as the
 * list when both run for the same request-adjacent data, but is written as
 * an independent call for clarity (see its own doc comment).
 */

import "server-only";

import { calculateListingPriceHealth } from "./price-health";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { formatVariantLabel } from "@/lib/products/labels";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";
import type { RawPriceObservation } from "@/pricing/types";

import {
  ADMIN_LISTINGS_PAGE_SIZE,
  type AdminListingFilters,
  type AdminListingMetrics,
  type AdminListingRow,
  type AdminListingsPageResult,
  type ListingPriceHealth,
} from "./types";

export { ADMIN_LISTINGS_PAGE_SIZE };
const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_LISTING_CANDIDATES = 500;

function toNumber(value: unknown): number {
  return Number(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

// -----------------------------------------------------------------------------
// Search discovery — same safe, bounded, per-column pattern as /search and
// /admin/deals: chained `.ilike()` calls (implicit AND per word), never a
// hand-built `.or()` string.
// -----------------------------------------------------------------------------

async function findListingIdsByTitle(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("listings").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("title", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-listings] candidate query failed (listings.title):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-listings] candidate query threw (listings.title):", error);

    return [];
  }
}

async function findListingIdsByProductColumn(
  column: "name" | "brand",
  words: string[]
): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("listings")
      .select("id, product:products!inner ( name, brand )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike(`product.${column}`, buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error(`[admin-listings] candidate query failed (product.${column}):`, error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error(`[admin-listings] candidate query threw (product.${column}):`, error);

    return [];
  }
}

async function findListingIdsByMerchantName(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("listings")
      .select("id, merchant:merchants!inner ( name )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("merchant.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-listings] candidate query failed (merchant.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-listings] candidate query threw (merchant.name):", error);

    return [];
  }
}

async function findCandidateListingIds(words: string[]): Promise<Set<string>> {
  const [byTitle, byProductName, byProductBrand, byMerchant] = await Promise.all([
    findListingIdsByTitle(words),
    findListingIdsByProductColumn("name", words),
    findListingIdsByProductColumn("brand", words),
    findListingIdsByMerchantName(words),
  ]);

  const ids = new Set<string>();

  for (const id of [...byTitle, ...byProductName, ...byProductBrand, ...byMerchant]) {
    if (ids.size >= MAX_LISTING_CANDIDATES) {
      break;
    }

    ids.add(id);
  }

  return ids;
}

// -----------------------------------------------------------------------------
// Main fetch + row derivation
// -----------------------------------------------------------------------------

const ADMIN_LISTING_SELECT = `
  id,
  title,
  external_variant_id,
  current_price,
  original_price,
  currency,
  is_active,
  stock_status,
  rating,
  review_count,
  first_seen_at,
  updated_at,
  product:products!inner ( name, slug ),
  marketplace:marketplaces!inner ( name, slug ),
  merchant:merchants ( name ),
  deals ( id, status, score, discount_percent, starts_at, expires_at )
`;

interface RawDealCandidate {
  id: string;
  status: string;
  score: number | string;
  discount_percent: number | string | null;
  starts_at: string;
  expires_at: string | null;
}

interface RawAdminListingRow {
  id: string;
  title: string;
  external_variant_id: string;
  current_price: number | string;
  original_price: number | string | null;
  currency: string;
  is_active: boolean;
  stock_status: string | null;
  rating: number | string | null;
  review_count: number | null;
  first_seen_at: string;
  updated_at: string;
  product: { name: string; slug: string | null } | null;
  marketplace: { name: string; slug: string } | null;
  merchant: { name: string } | null;
  deals: RawDealCandidate[] | null;
}

/** Internal-only shape carrying fields needed for filtering/sorting that the public AdminListingRow doesn't expose directly. */
interface AdminListingCandidate extends AdminListingRow {
  firstSeenAt: string;
}

/** The single genuinely-active deal for a listing (if any) — mirrors the same time-window check as src/lib/admin/catalog/products.ts's findBestActiveDeal, applied per-listing instead of aggregated across a product's listings. */
function findActiveDeal(
  deals: RawDealCandidate[],
  now: Date
): { discountPercent: number | null; score: number } | null {
  for (const deal of deals) {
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

    return {
      discountPercent: deal.discount_percent === null ? null : toNumber(deal.discount_percent),
      score: toNumber(deal.score),
    };
  }

  return null;
}

const EMPTY_PRICE_HEALTH: ListingPriceHealth = {
  observationCount: 0,
  latestObservedAt: null,
  previousDistinctPrice: null,
  lastPriceChangeAt: null,
  historyMatchesCurrent: false,
  isStale: false,
};

function toCandidateRow(
  row: RawAdminListingRow,
  priceHealth: ListingPriceHealth,
  now: Date
): AdminListingCandidate | null {
  if (!row.product || !row.marketplace) {
    return null;
  }

  const activeDeal = findActiveDeal(row.deals ?? [], now);

  return {
    listingId: row.id,
    listingTitle: row.title,
    productName: row.product.name,
    productSlug: row.product.slug,
    variantLabel: formatVariantLabel(row.external_variant_id),
    externalVariantId: row.external_variant_id,
    marketplaceName: row.marketplace.name,
    marketplaceSlug: row.marketplace.slug,
    merchantName: row.merchant?.name ?? null,
    currentPrice: toNumber(row.current_price),
    originalPrice: toNullableNumber(row.original_price),
    currency: row.currency,
    isActive: row.is_active,
    stockStatus: row.stock_status,
    rating: toNullableNumber(row.rating),
    reviewCount: row.review_count,
    hasActiveDeal: activeDeal !== null,
    activeDealStatus: activeDeal !== null ? "active" : null,
    activeDealDiscountPercent: activeDeal?.discountPercent ?? null,
    activeDealScore: activeDeal?.score ?? null,
    priceHealth,
    updatedAt: row.updated_at,
    firstSeenAt: row.first_seen_at,
  };
}

/**
 * ONE query for price_history across every listing in `listingIds`, grouped
 * by `listing_id` in application code — the batching this whole module
 * exists to guarantee (see the module doc: never one history query per
 * listing). Unbounded per-listing history, same accepted tradeoff already
 * documented in src/pricing/repository.ts's loadFullPriceHistory
 * ("TODO(scale): unbounded... fine at fixture volumes").
 */
async function loadPriceHistoryByListingId(
  listingIds: string[]
): Promise<Map<string, RawPriceObservation[]>> {
  const grouped = new Map<string, RawPriceObservation[]>();

  if (listingIds.length === 0) {
    return grouped;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("price_history")
      .select("id, listing_id, price, observed_at")
      .in("listing_id", listingIds)
      .order("observed_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      console.error("[admin-listings] price history batch query failed:", error.message);

      return grouped;
    }

    const rows = (data ?? []) as Array<{
      id: number;
      listing_id: string;
      price: number | string;
      observed_at: string;
    }>;

    for (const row of rows) {
      const bucket = grouped.get(row.listing_id) ?? [];

      bucket.push({ id: row.id, price: toNumber(row.price), observedAt: row.observed_at });
      grouped.set(row.listing_id, bucket);
    }

    return grouped;
  } catch (error) {
    console.error("[admin-listings] price history batch query threw:", error);

    return grouped;
  }
}

function compareListings(
  a: AdminListingCandidate,
  b: AdminListingCandidate,
  sort: AdminListingFilters["sort"]
): number {
  switch (sort) {
    case "oldest": {
      const diff = Date.parse(a.firstSeenAt) - Date.parse(b.firstSeenAt);

      if (diff !== 0) return diff;
      break;
    }
    case "lowest-price": {
      const diff = a.currentPrice - b.currentPrice;

      if (diff !== 0) return diff;
      break;
    }
    case "highest-price": {
      const diff = b.currentPrice - a.currentPrice;

      if (diff !== 0) return diff;
      break;
    }
    case "most-reviewed": {
      const diff = (b.reviewCount ?? 0) - (a.reviewCount ?? 0);

      if (diff !== 0) return diff;
      break;
    }
    case "recently-observed": {
      const aTime = a.priceHealth.latestObservedAt ? Date.parse(a.priceHealth.latestObservedAt) : -Infinity;
      const bTime = b.priceHealth.latestObservedAt ? Date.parse(b.priceHealth.latestObservedAt) : -Infinity;
      const diff = bTime - aTime;

      if (diff !== 0) return diff;
      break;
    }
    case "stale-first": {
      // No observation at all is treated as "at least as stale as anything" —
      // sorted alongside the oldest real observations, not excluded.
      const aTime = a.priceHealth.latestObservedAt ? Date.parse(a.priceHealth.latestObservedAt) : -Infinity;
      const bTime = b.priceHealth.latestObservedAt ? Date.parse(b.priceHealth.latestObservedAt) : -Infinity;
      const diff = aTime - bTime;

      if (diff !== 0) return diff;
      break;
    }
    case "newest":
    default: {
      const diff = Date.parse(b.firstSeenAt) - Date.parse(a.firstSeenAt);

      if (diff !== 0) return diff;
      break;
    }
  }

  const titleDiff = a.listingTitle.localeCompare(b.listingTitle);

  return titleDiff !== 0 ? titleDiff : a.listingId.localeCompare(b.listingId);
}

/** Shared bounded fetch + enrichment, used by both the list and the metrics. */
async function loadListingCandidates(
  candidateIds: Set<string> | null
): Promise<AdminListingCandidate[] | null> {
  try {
    let query = supabaseAdmin
      .from("listings")
      .select(ADMIN_LISTING_SELECT)
      .eq("deals.status", "active")
      .order("first_seen_at", { ascending: false })
      .limit(MAX_LISTING_CANDIDATES);

    if (candidateIds !== null) {
      query = query.in("id", Array.from(candidateIds));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-listings] candidate fetch failed:", error.message);

      return null;
    }

    const rows = (data ?? []) as unknown as RawAdminListingRow[];
    const now = new Date();
    const historyByListingId = await loadPriceHistoryByListingId(rows.map((row) => row.id));

    return rows
      .map((row) => {
        const observations = historyByListingId.get(row.id) ?? [];
        const priceHealth =
          observations.length > 0
            ? calculateListingPriceHealth(row.id, toNumber(row.current_price), observations, now)
            : EMPTY_PRICE_HEALTH;

        return toCandidateRow(row, priceHealth, now);
      })
      .filter((row): row is AdminListingCandidate => row !== null);
  } catch (error) {
    console.error("[admin-listings] candidate fetch threw:", error);

    return null;
  }
}

export async function getAdminListingsPage(
  filters: AdminListingFilters
): Promise<AdminListingsPageResult> {
  const words = splitSearchWords(filters.query);
  const isSearching = words.length > 0;
  const candidateIds = isSearching ? await findCandidateListingIds(words) : null;

  if (candidateIds !== null && candidateIds.size === 0) {
    return { status: "ok", listings: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  const candidates = await loadListingCandidates(candidateIds);

  if (candidates === null) {
    return { status: "error" };
  }

  let items = candidates;

  if (filters.marketplaceSlug !== undefined) {
    items = items.filter((listing) => listing.marketplaceSlug === filters.marketplaceSlug);
  }

  if (filters.merchantQuery !== undefined) {
    const needle = filters.merchantQuery.toLowerCase();

    items = items.filter((listing) => listing.merchantName?.toLowerCase().includes(needle) ?? false);
  }

  if (filters.active === "active") {
    items = items.filter((listing) => listing.isActive);
  } else if (filters.active === "inactive") {
    items = items.filter((listing) => !listing.isActive);
  }

  if (filters.deal === "active") {
    items = items.filter((listing) => listing.hasActiveDeal);
  } else if (filters.deal === "none") {
    items = items.filter((listing) => !listing.hasActiveDeal);
  }

  if (filters.priceHealth === "has-history") {
    items = items.filter((listing) => listing.priceHealth.observationCount > 0);
  } else if (filters.priceHealth === "no-history") {
    items = items.filter((listing) => listing.priceHealth.observationCount === 0);
  } else if (filters.priceHealth === "stale") {
    items = items.filter((listing) => listing.priceHealth.isStale);
  }

  items = [...items].sort((a, b) => compareListings(a, b, filters.sort));

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
  const page = Math.min(filters.page, totalPages);
  const from = (page - 1) * filters.pageSize;

  return {
    status: "ok",
    listings: items.slice(from, from + filters.pageSize),
    page,
    pageSize: filters.pageSize,
    total,
    totalPages,
  };
}

/** Page-top summaries — unfiltered, same philosophy as getAdminProductMetrics. */
export async function getAdminListingMetrics(): Promise<AdminListingMetrics> {
  const candidates = await loadListingCandidates(null);

  if (candidates === null) {
    const failed = { status: "error" as const };

    return {
      totalListings: failed,
      activeListings: failed,
      inactiveListings: failed,
      staleObservations: failed,
      historyMismatches: failed,
    };
  }

  return {
    totalListings: { status: "ok", value: candidates.length },
    activeListings: { status: "ok", value: candidates.filter((listing) => listing.isActive).length },
    inactiveListings: { status: "ok", value: candidates.filter((listing) => !listing.isActive).length },
    staleObservations: {
      status: "ok",
      value: candidates.filter((listing) => listing.priceHealth.isStale).length,
    },
    historyMismatches: {
      status: "ok",
      value: candidates.filter(
        (listing) =>
          listing.priceHealth.observationCount > 0 && !listing.priceHealth.historyMatchesCurrent
      ).length,
    },
  };
}
