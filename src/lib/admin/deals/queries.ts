/**
 * Server-only admin deal reads for /admin/deals.
 *
 * Uses `supabaseAdmin` deliberately: this list must show EVERY deal status
 * (active/candidate/expired/rejected/hidden), which public RLS on `deals`
 * never allows (it exposes only currently-active, in-window rows — see
 * supabase/migrations/0002_platform_foundation.sql). Every caller of this
 * module must already be behind requireAdmin() (src/lib/auth/admin.ts); this
 * file does not check authorization itself.
 *
 * -----------------------------------------------------------------------------
 * Search strategy — same documented tradeoff as src/lib/products/public-product-search.ts
 * -----------------------------------------------------------------------------
 * `q` searches listing title, product name, product brand, and merchant name
 * — four independent columns across three joined tables. PostgREST has no
 * clean way to OR conditions across DIFFERENT embedded tables in one filter
 * string without hand-building raw filter syntax (exactly what the task
 * warns against). Instead: four small, bounded, per-column `.ilike()`
 * discovery queries (each an AND-of-every-word match, via chained `.ilike()`
 * calls — never a hand-built `.or()` string) resolve to a set of candidate
 * LISTING ids, capped at MAX_SEARCH_CANDIDATES. That id set then becomes one
 * more `.in("listing_id", ...)` filter on the real, paginated deals query —
 * so unlike the product catalog's search, PAGINATION HERE STAYS FULLY
 * DATABASE-LEVEL (accurate `count: "exact"` + `.range()`) even while
 * searching, because the candidate set is just another WHERE-clause input,
 * not a fetch-everything-then-slice-in-JS step.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and returns/resolves an "error"/null result
 * instead.
 */

import "server-only";

import { loadWebCrawlMarketplaceIds } from "@/deals";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { DealStatus, ManagementSource } from "@/deals/types";
import { loadSocialPostSummariesForDeals } from "@/lib/admin/social/queries";

import { ADMIN_DEALS_PAGE_SIZE, type AdminDealAiMetadata, type AdminDealFilters, type AdminDealRow, type AdminDealsPageResult } from "./types";
import { buildContainsPattern, splitAdminDealQueryWords } from "./validation";

export { ADMIN_DEALS_PAGE_SIZE };

/** Rows considered per search-discovery source — a bounded candidate search, not a scan of the whole table. */
const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_SEARCH_CANDIDATES = 500;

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

async function findListingIdsByTitle(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("listings").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("title", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-deals] candidate query failed (listings.title):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-deals] candidate query threw (listings.title):", error);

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
      console.error(`[admin-deals] candidate query failed (product.${column}):`, error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error(`[admin-deals] candidate query threw (product.${column}):`, error);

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
      console.error("[admin-deals] candidate query failed (merchant.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-deals] candidate query threw (merchant.name):", error);

    return [];
  }
}

/** Resolves `q` to a bounded, deduplicated set of candidate LISTING ids. A failure in any one source degrades to zero candidates from it — see the module doc. */
async function findCandidateListingIds(words: string[]): Promise<Set<string>> {
  const [byTitle, byProductName, byProductBrand, byMerchant] = await Promise.all([
    findListingIdsByTitle(words),
    findListingIdsByProductColumn("name", words),
    findListingIdsByProductColumn("brand", words),
    findListingIdsByMerchantName(words),
  ]);

  const candidateIds = new Set<string>();

  for (const id of [...byTitle, ...byProductName, ...byProductBrand, ...byMerchant]) {
    if (candidateIds.size >= MAX_SEARCH_CANDIDATES) {
      break;
    }

    candidateIds.add(id);
  }

  return candidateIds;
}

/**
 * Same columns/nesting used by both the list query and (via a narrower
 * projection) the moderation fetch. `!inner` throughout mirrors the
 * defensive-but-guaranteed pattern already established in
 * src/lib/deals/public-deals.ts: every one of these foreign keys is NOT
 * NULL, so `!inner` should never actually exclude a row — the mapper below
 * still checks defensively rather than trusting that blindly.
 */
const ADMIN_DEAL_SELECT = `
  id,
  status,
  management_source,
  score,
  current_price,
  reference_price,
  savings_amount,
  discount_percent,
  detected_at,
  starts_at,
  expires_at,
  reason,
  listing:listings!inner (
    id,
    title,
    current_price,
    marketplace:marketplaces!inner ( id, name, slug ),
    merchant:merchants ( name ),
    product:products!inner ( slug )
  )
`;

interface RawAdminDealRow {
  id: string;
  status: DealStatus;
  management_source: ManagementSource;
  score: number | string;
  current_price: number | string;
  reference_price: number | string | null;
  savings_amount: number | string | null;
  discount_percent: number | string | null;
  detected_at: string;
  starts_at: string;
  expires_at: string | null;
  reason: Record<string, unknown> | null;
  listing: {
    id: string;
    title: string;
    current_price: number | string;
    marketplace: { id: string; name: string; slug: string } | null;
    merchant: { name: string } | null;
    product: { slug: string | null } | null;
  } | null;
}

function readString(record: Record<string, unknown> | undefined, key: string): string | null {
  const value = record?.[key];

  return typeof value === "string" ? value : null;
}

function readNumber(record: Record<string, unknown> | undefined, key: string): number | null {
  const value = record?.[key];

  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Step 1 Part 18/33: parses the aiVerifier/aiJudge shapes
 * src/deals/website-candidate.ts and src/deals/verify-website-candidate.ts
 * write into `deals.reason` — defensively, since this jsonb was never
 * validated against a strict schema at write time. Returns null when
 * neither stage has ever run for this deal.
 */
function parseAiMetadata(reason: Record<string, unknown> | null): AdminDealAiMetadata | null {
  if (!reason) {
    return null;
  }

  const aiVerifier = typeof reason.aiVerifier === "object" && reason.aiVerifier !== null ? (reason.aiVerifier as Record<string, unknown>) : undefined;
  const aiJudge = typeof reason.aiJudge === "object" && reason.aiJudge !== null ? (reason.aiJudge as Record<string, unknown>) : undefined;

  if (!aiVerifier && !aiJudge) {
    return null;
  }

  const verifiedAt = readString(aiVerifier, "verifiedAt");
  const judgedAt = readString(aiJudge, "judgedAt");
  const lastVerifiedAt = [verifiedAt, judgedAt].filter((value): value is string => value !== null).sort().at(-1) ?? null;

  return {
    verifierVerdict: readString(aiVerifier, "verdict"),
    verifierConfidence: readNumber(aiVerifier, "confidence"),
    verifierReason: readString(aiVerifier, "reason"),
    judgeVerdict: readString(aiJudge, "verdict"),
    judgeScore: readNumber(aiJudge, "score"),
    judgeReason: readString(aiJudge, "reason"),
    lastVerifiedAt,
  };
}

function mapAdminDealRow(
  row: RawAdminDealRow,
  socialPosts: Map<string, { postId: string; status: string }>,
  webCrawlMarketplaceIds: Set<string>
): AdminDealRow | null {
  if (!row.listing || !row.listing.marketplace) {
    return null;
  }

  const socialPost = socialPosts.get(row.id);

  return {
    dealId: row.id,
    listingId: row.listing.id,
    listingTitle: row.listing.title,
    productSlug: row.listing.product?.slug ?? null,
    marketplaceName: row.listing.marketplace.name,
    marketplaceSlug: row.listing.marketplace.slug,
    merchantName: row.listing.merchant?.name ?? null,
    listingCurrentPrice: toNumber(row.listing.current_price),
    dealCurrentPrice: toNumber(row.current_price),
    referencePrice: toNullableNumber(row.reference_price),
    savingsAmount: toNullableNumber(row.savings_amount),
    discountPercent: toNullableNumber(row.discount_percent),
    score: toNumber(row.score),
    status: row.status,
    managementSource: row.management_source,
    detectedAt: row.detected_at,
    startsAt: row.starts_at,
    expiresAt: row.expires_at,
    socialPost: socialPost ? { id: socialPost.postId, status: socialPost.status } : null,
    isWebsiteSource: webCrawlMarketplaceIds.has(row.listing.marketplace.id),
    ai: parseAiMetadata(row.reason),
  };
}

/**
 * The admin deals list: searched/filtered/sorted/paginated per `filters`.
 * Pagination is the same proven two-query strategy as getPublicDealsPage
 * (src/lib/deals/public-deals.ts) — a `head: true, count: "exact"` query to
 * learn the true total, then a ranged data query clamped to it, so an
 * out-of-range `?page=` degrades to the last real page instead of a
 * PostgREST 416.
 */
export async function getAdminDealsPage(
  filters: AdminDealFilters
): Promise<AdminDealsPageResult> {
  try {
    const words = splitAdminDealQueryWords(filters.query);
    const isSearching = words.length > 0;
    const candidateListingIds = isSearching ? await findCandidateListingIds(words) : null;

    // Searching but nothing matched any source: skip the round trip entirely,
    // every downstream filter would just be ANDed with an impossible `.in([])`.
    if (candidateListingIds !== null && candidateListingIds.size === 0) {
      return {
        status: "ok",
        deals: [],
        page: 1,
        pageSize: filters.pageSize,
        total: 0,
        totalPages: 1,
      };
    }

    let countQuery = supabaseAdmin
      .from("deals")
      .select(ADMIN_DEAL_SELECT, { count: "exact", head: true });

    if (filters.status !== "all") {
      countQuery = countQuery.eq("status", filters.status);
    }
    if (filters.management !== "all") {
      countQuery = countQuery.eq("management_source", filters.management);
    }
    if (filters.marketplaceSlug !== undefined) {
      countQuery = countQuery.eq("listing.marketplace.slug", filters.marketplaceSlug);
    }
    if (filters.minScore !== undefined) {
      countQuery = countQuery.gte("score", filters.minScore);
    }
    if (candidateListingIds !== null) {
      countQuery = countQuery.in("listing_id", Array.from(candidateListingIds));
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-deals] count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    let dataQuery = supabaseAdmin.from("deals").select(ADMIN_DEAL_SELECT);

    if (filters.status !== "all") {
      dataQuery = dataQuery.eq("status", filters.status);
    }
    if (filters.management !== "all") {
      dataQuery = dataQuery.eq("management_source", filters.management);
    }
    if (filters.marketplaceSlug !== undefined) {
      dataQuery = dataQuery.eq("listing.marketplace.slug", filters.marketplaceSlug);
    }
    if (filters.minScore !== undefined) {
      dataQuery = dataQuery.gte("score", filters.minScore);
    }
    if (candidateListingIds !== null) {
      dataQuery = dataQuery.in("listing_id", Array.from(candidateListingIds));
    }

    switch (filters.sort) {
      case "score":
        dataQuery = dataQuery.order("score", { ascending: false });
        break;
      case "biggest-drop":
        dataQuery = dataQuery.order("discount_percent", { ascending: false, nullsFirst: false });
        break;
      case "lowest-price":
        dataQuery = dataQuery.order("current_price", { ascending: true });
        break;
      case "highest-price":
        dataQuery = dataQuery.order("current_price", { ascending: false });
        break;
      case "newest":
      default:
        dataQuery = dataQuery.order("detected_at", { ascending: false });
        break;
    }

    // `id` as a secondary key gives every sort a total, deterministic order —
    // required for stable pagination whenever rows tie on the primary column.
    dataQuery = dataQuery.order("id", { ascending: true }).range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-deals] page query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawAdminDealRow[];
    // Two small extra queries for the WHOLE page (never one per row) — see
    // loadSocialPostSummariesForDeals's own doc; loadWebCrawlMarketplaceIds
    // is the same "load once, index in JS" shape src/deals/evaluate.ts
    // already uses for the identical question.
    const [socialPosts, webCrawlMarketplaceIds] = await Promise.all([
      loadSocialPostSummariesForDeals(rows.map((row) => row.id)),
      loadWebCrawlMarketplaceIds(),
    ]);
    const deals = rows
      .map((row) => mapAdminDealRow(row, socialPosts, webCrawlMarketplaceIds))
      .filter((row): row is AdminDealRow => row !== null);

    return { status: "ok", deals, page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-deals] page query threw:", error);

    return { status: "error" };
  }
}

/**
 * Everything one moderation action needs: the deal's current
 * status/management/current_price/timing, the listing's live current_price
 * (for the activation safety check), and the marketplace/category/product
 * slugs needed to revalidate the right public pages afterward.
 */
export interface DealModerationContext {
  dealId: string;
  status: DealStatus;
  managementSource: ManagementSource;
  currentPrice: number;
  startsAt: string;
  expiresAt: string | null;
  listingId: string;
  listingCurrentPrice: number;
  marketplaceSlug: string;
  categorySlug: string | null;
  productSlug: string | null;
}

interface RawModerationRow {
  id: string;
  status: DealStatus;
  management_source: ManagementSource;
  current_price: number | string;
  starts_at: string;
  expires_at: string | null;
  listing: {
    id: string;
    current_price: number | string;
    marketplace: { slug: string } | null;
    product: { slug: string | null; category: { slug: string } | null } | null;
  } | null;
}

/**
 * Fetches fresh state for exactly one deal, immediately before a moderation
 * action validates/applies a transition — see src/lib/admin/deals/actions.ts.
 * Returns null when the deal id doesn't exist or its chain didn't resolve
 * (never throws).
 */
export async function loadDealForModeration(
  dealId: string
): Promise<DealModerationContext | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select(
        `
          id,
          status,
          management_source,
          current_price,
          starts_at,
          expires_at,
          listing:listings!inner (
            id,
            current_price,
            marketplace:marketplaces!inner ( slug ),
            product:products!inner ( slug, category:categories ( slug ) )
          )
        `
      )
      .eq("id", dealId)
      .maybeSingle();

    if (error) {
      console.error("[admin-deals] moderation lookup failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    const row = data as unknown as RawModerationRow;

    if (!row.listing || !row.listing.marketplace) {
      return null;
    }

    return {
      dealId: row.id,
      status: row.status,
      managementSource: row.management_source,
      currentPrice: toNumber(row.current_price),
      startsAt: row.starts_at,
      expiresAt: row.expires_at,
      listingId: row.listing.id,
      listingCurrentPrice: toNumber(row.listing.current_price),
      marketplaceSlug: row.listing.marketplace.slug,
      categorySlug: row.listing.product?.category?.slug ?? null,
      productSlug: row.listing.product?.slug ?? null,
    };
  } catch (error) {
    console.error("[admin-deals] moderation lookup threw:", error);

    return null;
  }
}
