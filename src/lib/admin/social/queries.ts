/**
 * Server-only admin reads for /admin/social. Uses `supabaseAdmin`:
 * `social_posts` has RLS enabled with NO public policy at all (see
 * supabase/migrations/0002_platform_foundation.sql — "unpublished captions
 * and scheduling are not public"), so this is the only client that can read
 * it. Every caller must already be behind requireAdmin()
 * (src/lib/auth/admin.ts); this file does not check authorization itself.
 *
 * -----------------------------------------------------------------------------
 * Search strategy — same documented tradeoff as src/lib/admin/deals/queries.ts
 * -----------------------------------------------------------------------------
 * `q` matches product title, caption, or marketplace name — three
 * independent sources, two of them on tables joined through `deals` and
 * `listings`. Rather than resolving to a `deal_id` candidate set (which
 * could "leak" a match across sibling rows sharing one deal — e.g. two
 * platforms' posts for the same deal), every discovery query here is rooted
 * directly at `social_posts` itself and returns candidate `social_posts.id`
 * values — precise, never over-inclusive. That candidate id set becomes one
 * `.in("id", ...)` filter on the real, paginated query, so pagination stays
 * fully database-level (`count: "exact"` + `.range()`) even while searching.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and returns an "error" result instead.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";
import { isStalePublishing } from "@/social/publishing/stale-detection";
import type { SocialGenerationSource, SocialPostStatus } from "@/social/types";

import {
  type AdminSocialFilters,
  type AdminSocialPageResult,
  type AdminSocialPostRow,
  type AdminSocialSummaryResult,
} from "./types";

const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_SEARCH_CANDIDATES = 500;

function toNumber(value: unknown): number {
  return Number(value);
}

async function findSocialPostIdsByCaption(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("social_posts").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("caption", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-social] candidate query failed (caption):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-social] candidate query threw (caption):", error);

    return [];
  }
}

async function findSocialPostIdsByProductName(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("social_posts")
      .select("id, deal:deals!inner ( listing:listings!inner ( product:products!inner ( name ) ) )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("deal.listing.product.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-social] candidate query failed (product.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-social] candidate query threw (product.name):", error);

    return [];
  }
}

async function findSocialPostIdsByMarketplaceName(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("social_posts")
      .select("id, deal:deals!inner ( listing:listings!inner ( marketplace:marketplaces!inner ( name ) ) )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("deal.listing.marketplace.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-social] candidate query failed (marketplace.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-social] candidate query threw (marketplace.name):", error);

    return [];
  }
}

async function findCandidateSocialPostIds(words: string[]): Promise<Set<string>> {
  const [byCaption, byProductName, byMarketplaceName] = await Promise.all([
    findSocialPostIdsByCaption(words),
    findSocialPostIdsByProductName(words),
    findSocialPostIdsByMarketplaceName(words),
  ]);

  const candidateIds = new Set<string>();

  for (const id of [...byCaption, ...byProductName, ...byMarketplaceName]) {
    if (candidateIds.size >= MAX_SEARCH_CANDIDATES) {
      break;
    }

    candidateIds.add(id);
  }

  return candidateIds;
}

/**
 * `marketplace` only becomes `!inner` when actually filtering by it — a
 * non-inner embed doesn't restrict parent rows in PostgREST, it just returns
 * a null embed for non-matching rows (verified directly against this
 * project's data in src/lib/deals/public-deals.ts; the same rule applies
 * here).
 */
function buildAdminSocialSelect(filterByMarketplace: boolean): string {
  const marketplaceRelation = filterByMarketplace
    ? "marketplace:marketplaces!inner ( name, slug )"
    : "marketplace:marketplaces ( name, slug )";

  return `
    id,
    deal_id,
    campaign_id,
    platform,
    status,
    caption,
    destination_url,
    image_url,
    source_current_price,
    source_reference_price,
    scheduled_at,
    published_at,
    content_version,
    generation_source,
    attempt_count,
    publish_next_attempt_at,
    publishing_started_at,
    external_post_id,
    external_post_url,
    publish_error_code,
    last_error,
    created_at,
    updated_at,
    deal:deals (
      score,
      status,
      listing:listings!inner (
        ${marketplaceRelation},
        product:products!inner ( name, slug )
      )
    )
  `;
}

interface RawAdminSocialRow {
  id: string;
  /** Null for an admin-authored manual post with no deal reference (task's own "Create Manual Post" feature — supabase/migrations/0019_manual_social_posts.sql). */
  deal_id: string | null;
  /** Null for a pre-campaign-model row or a manual post — see AdminSocialPostRow.campaignId's own doc. */
  campaign_id: string | null;
  platform: string;
  status: SocialPostStatus;
  caption: string;
  destination_url: string | null;
  image_url: string | null;
  source_current_price: number | string | null;
  source_reference_price: number | string | null;
  scheduled_at: string | null;
  published_at: string | null;
  content_version: number;
  generation_source: SocialGenerationSource;
  attempt_count: number;
  publish_next_attempt_at: string | null;
  publishing_started_at: string | null;
  external_post_id: string | null;
  external_post_url: string | null;
  publish_error_code: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  deal: {
    score: number | string;
    status: string;
    listing: {
      marketplace: { name: string; slug: string } | null;
      product: { name: string; slug: string | null } | null;
    } | null;
  } | null;
}

/**
 * A manual post (`deal_id === null`) has no `deal` embed at all — that is
 * valid, expected data, not a broken row (unlike a deal-based post whose
 * deal/listing/product chain genuinely failed to resolve, which IS
 * filtered out below, same as before this task). See
 * supabase/migrations/0019_manual_social_posts.sql for why `deal_id` can be
 * null at all.
 */
function mapAdminSocialRow(row: RawAdminSocialRow, now: Date): AdminSocialPostRow | null {
  const listing = row.deal?.listing;

  if (row.deal_id !== null && (!row.deal || !listing || !listing.marketplace || !listing.product)) {
    return null;
  }

  return {
    id: row.id,
    dealId: row.deal_id,
    campaignId: row.campaign_id,
    platform: row.platform,
    status: row.status,
    caption: row.caption,
    destinationUrl: row.destination_url,
    imageUrl: row.image_url,
    currentPrice: row.source_current_price === null ? null : toNumber(row.source_current_price),
    referencePrice: row.source_reference_price === null ? null : toNumber(row.source_reference_price),
    scheduledAt: row.scheduled_at,
    publishedAt: row.published_at,
    contentVersion: row.content_version,
    generationSource: row.generation_source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    productSlug: listing?.product?.slug ?? null,
    productName: listing?.product?.name ?? null,
    marketplaceName: listing?.marketplace?.name ?? null,
    marketplaceSlug: listing?.marketplace?.slug ?? null,
    dealScore: row.deal ? toNumber(row.deal.score) : null,
    dealStatus: row.deal?.status ?? null,
    attemptCount: row.attempt_count,
    publishNextAttemptAt: row.publish_next_attempt_at,
    publishingStartedAt: row.publishing_started_at,
    isStalePublishing: isStalePublishing({ status: row.status, publishingStartedAt: row.publishing_started_at }, now),
    externalPostId: row.external_post_id,
    externalPostUrl: row.external_post_url,
    publishErrorCode: row.publish_error_code,
    lastError: row.last_error,
  };
}

/**
 * The admin social posts list: searched/filtered/sorted/paginated per
 * `filters`. Same proven two-query strategy as getAdminDealsPage — a
 * `head: true, count: 'exact'` query for the true total, then a ranged data
 * query clamped to it.
 */
export async function getAdminSocialPostsPage(filters: AdminSocialFilters): Promise<AdminSocialPageResult> {
  try {
    const words = splitSearchWords(filters.query);
    const isSearching = words.length > 0;
    const candidateIds = isSearching ? await findCandidateSocialPostIds(words) : null;

    if (candidateIds !== null && candidateIds.size === 0) {
      return { status: "ok", posts: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
    }

    const filterByMarketplace = filters.marketplaceSlug !== undefined;
    const select = buildAdminSocialSelect(filterByMarketplace);

    let countQuery = supabaseAdmin.from("social_posts").select(select, { count: "exact", head: true });
    countQuery = applyFilters(countQuery, filters, filterByMarketplace, candidateIds);

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-social] count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    let dataQuery = supabaseAdmin.from("social_posts").select(select);
    dataQuery = applyFilters(dataQuery, filters, filterByMarketplace, candidateIds);

    switch (filters.sort) {
      case "oldest":
        dataQuery = dataQuery.order("created_at", { ascending: true });
        break;
      case "scheduled-soonest":
        dataQuery = dataQuery.order("scheduled_at", { ascending: true, nullsFirst: false });
        break;
      case "status":
        dataQuery = dataQuery.order("status", { ascending: true });
        break;
      case "newest":
      default:
        dataQuery = dataQuery.order("created_at", { ascending: false });
        break;
    }

    // Deterministic tiebreak for stable pagination, same convention as every
    // other admin list in this codebase.
    dataQuery = dataQuery.order("id", { ascending: true }).range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-social] page query failed:", error.message);

      return { status: "error" };
    }

    const now = new Date();
    const rows = (data ?? []) as unknown as RawAdminSocialRow[];
    const posts = rows.map((row) => mapAdminSocialRow(row, now)).filter((row): row is AdminSocialPostRow => row !== null);

    return { status: "ok", posts, page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-social] page query threw:", error);

    return { status: "error" };
  }
}

// PostgrestFilterBuilder's exact generic shape is awkward to name explicitly
// across two different call sites (count vs. data) that both narrow it
// further afterward (`.order()`/`.range()`) — `any` here is the same
// pragmatic choice src/lib/admin/deals/queries.ts's own `let countQuery =
// ...; countQuery = countQuery.eq(...)` chaining pattern makes implicitly;
// this helper just extracts the shared filter-application step so it isn't
// duplicated between the count and data queries.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters(query: any, filters: AdminSocialFilters, filterByMarketplace: boolean, candidateIds: Set<string> | null) {
  let next = query;

  if (filters.status !== "all") {
    next = next.eq("status", filters.status);
  }
  if (filters.platform !== "all") {
    next = next.eq("platform", filters.platform);
  }
  if (filters.generationSource !== "all") {
    next = next.eq("generation_source", filters.generationSource);
  }
  if (filters.retry === "retry_pending") {
    next = next.not("publish_next_attempt_at", "is", null);
  }
  if (filterByMarketplace) {
    next = next.eq("deal.listing.marketplace.slug", filters.marketplaceSlug);
  }
  if (filters.dealId !== undefined) {
    next = next.eq("deal_id", filters.dealId);
  }
  if (candidateIds !== null) {
    next = next.in("id", Array.from(candidateIds));
  }

  return next;
}

/**
 * The five summary cards' counts, one `{count:'exact', head:true}` query
 * each (five small requests, never a fetch-all-then-count-in-JS) — same
 * pattern as src/lib/admin/dashboard.ts's toCountMetric.
 */
export async function getAdminSocialSummary(): Promise<AdminSocialSummaryResult> {
  try {
    const statuses = ["pending_review", "approved", "scheduled", "published", "failed"] as const;

    const results = await Promise.all(
      statuses.map((status) =>
        supabaseAdmin.from("social_posts").select("*", { count: "exact", head: true }).eq("status", status)
      )
    );

    for (const result of results) {
      if (result.error) {
        console.error("[admin-social] summary count failed:", result.error.message);

        return { status: "error" };
      }
    }

    const [pendingReview, approved, scheduled, published, failed] = results.map((result) => result.count ?? 0);

    return { status: "ok", summary: { pendingReview, approved, scheduled, published, failed } };
  } catch (error) {
    console.error("[admin-social] summary count threw:", error);

    return { status: "error" };
  }
}

export interface SocialPostModerationContext {
  id: string;
  dealId: string | null;
  platform: string;
  status: SocialPostStatus;
  caption: string;
  scheduledAt: string | null;
}

/** Fresh state for exactly one social post, immediately before an admin action validates/applies a transition — mirrors src/lib/admin/deals/queries.ts's loadDealForModeration. */
export async function loadSocialPostForModeration(id: string): Promise<SocialPostModerationContext | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("id, deal_id, platform, status, caption, scheduled_at")
      .eq("id", id)
      .maybeSingle();

    if (error) {
      console.error("[admin-social] moderation lookup failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    const row = data as {
      id: string;
      deal_id: string | null;
      platform: string;
      status: SocialPostStatus;
      caption: string;
      scheduled_at: string | null;
    };

    return {
      id: row.id,
      dealId: row.deal_id,
      platform: row.platform,
      status: row.status,
      caption: row.caption,
      scheduledAt: row.scheduled_at,
    };
  } catch (error) {
    console.error("[admin-social] moderation lookup threw:", error);

    return null;
  }
}

/**
 * Batched "does this deal already have a social post" lookup for a page of
 * deals — ONE query for the whole page (never one query per deal row), used
 * by /admin/deals to render its "Create Social Post" / "View Social Posts"
 * action. Returns the newest post's id+status per deal, so the deals table
 * can link straight to it.
 */
export async function loadSocialPostSummariesForDeals(
  dealIds: string[]
): Promise<Map<string, { postId: string; status: SocialPostStatus }>> {
  const summaries = new Map<string, { postId: string; status: SocialPostStatus }>();

  if (dealIds.length === 0) {
    return summaries;
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("id, deal_id, status, created_at")
      .in("deal_id", dealIds)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[admin-social] deal summary lookup failed:", error.message);

      return summaries;
    }

    for (const row of (data ?? []) as Array<{ id: string; deal_id: string; status: SocialPostStatus }>) {
      // Rows arrive newest-first; keep only the first (newest) one seen per deal.
      if (!summaries.has(row.deal_id)) {
        summaries.set(row.deal_id, { postId: row.id, status: row.status });
      }
    }

    return summaries;
  } catch (error) {
    console.error("[admin-social] deal summary lookup threw:", error);

    return summaries;
  }
}
