/**
 * Server-only admin reads for /admin/analytics. Read-only: no inserts/
 * updates, nothing here ever writes to `affiliate_clicks` or any other
 * table. Uses `supabaseAdmin` — `affiliate_clicks`/`import_runs`/etc. have
 * no public RLS policy at all (supabase/migrations/0002_platform_foundation.sql),
 * so this is the only client that can read them. Every caller must already
 * be behind requireAdmin() (src/lib/auth/admin.ts); this module does not
 * check authorization itself.
 *
 * -----------------------------------------------------------------------------
 * Query architecture — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * ONE bounded fetch of raw `affiliate_clicks` rows (capped at
 * MAX_ANALYTICS_CLICK_ROWS, newest-first, filtered by the page's shared
 * date-range/marketplace/placement/campaign filters) is the single source
 * feeding: the trend chart, the marketplace/placement/campaign breakdowns,
 * "unique clicked listings/products", and "top marketplace/product". This
 * is the same "bounded candidate set computed once, everything else derives
 * from it" pattern already established by src/lib/admin/catalog/products.ts
 * and listings.ts — chosen for the identical reason: PostgREST/Supabase-js
 * has no GROUP BY, so a true accurate aggregate would need either a
 * materialized view/RPC (out of scope for this task) or raw SQL (explicitly
 * disallowed). Beyond MAX_ANALYTICS_CLICK_ROWS clicks within the selected
 * range, only the newest ones are considered for these derived views — an
 * explicit, accepted MVP limitation at today's click volume, not a bug.
 *
 * "Clicks today/7d/30d" (the fixed top-line KPIs, independent of whatever
 * range is currently selected) are the ONE exception: real
 * `{count:'exact', head:true}` queries, exactly like
 * src/lib/admin/dashboard.ts already does — accurate at any volume, since a
 * COUNT needs no row transfer at all.
 *
 * Top Products / Top Deals reuse the SAME bounded click fetch, grouped by
 * listing_id/deal_id (src/lib/admin/analytics/aggregate.ts), then enrich the
 * resulting candidate ids with one batched `.in()` lookup each — never one
 * query per listing/deal. Search/sort/pagination for these two then happens
 * in application code against the already-merged, already-bounded set.
 *
 * Recent Clicks is the one section that stays fully DB-paginated
 * (`{count:'exact'}` + `.range()`), since it is not an aggregate — every
 * request/filter/sort/page combination maps directly onto real WHERE/ORDER
 * BY/LIMIT clauses, the same proven two-query strategy used throughout this
 * admin area (getAdminDealsPage, getAdminImportRunsPage, ...). Its search
 * reuses the identical bounded-candidate-id technique as
 * src/lib/admin/deals/queries.ts.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";

import {
  aggregateByCampaign,
  aggregateByCountry,
  aggregateByDeal,
  aggregateByDevice,
  aggregateByListing,
  aggregateByMarketplace,
  aggregateByPlacement,
  aggregateBySource,
  countUniqueListings,
  countUniqueVisitors,
  percentageOf,
  type ClickRecord,
} from "./aggregate";
import { buildRangeDailySeries, buildTrendBuckets, granularityForPreset, previousPeriodRange, startOfTodayInMalaysia } from "./date-range";
import { toAggregationMeta, UNATTRIBUTED_FILTER_VALUE } from "./types";
import type {
  AdminAnalyticsCategoryEntry,
  AdminAnalyticsClickRow,
  AdminAnalyticsDealFilters,
  AdminAnalyticsDealRow,
  AdminAnalyticsDealsResult,
  AdminAnalyticsLabeledEntry,
  AdminAnalyticsMarketplaceEntry,
  AdminAnalyticsOverview,
  AdminAnalyticsProductFilters,
  AdminAnalyticsProductRow,
  AdminAnalyticsProductsResult,
  AdminAnalyticsRecentClicksFilters,
  AdminAnalyticsRecentClicksResult,
  AdminAnalyticsSharedFilters,
  AdminAnalyticsSocialCampaignRow,
  AdminAnalyticsSocialCampaignsResult,
  AdminAnalyticsSummary,
} from "./types";

/** Bounded MVP approximation for every aggregate view derived from raw click rows — see the module doc. */
const MAX_ANALYTICS_CLICK_ROWS = 10_000;
const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_SEARCH_CANDIDATES = 500;

function toNumber(value: unknown): number {
  return Number(value);
}

type CountResponse = { count: number | null; error: { message: string } | null };

async function toCountMetric(
  run: () => PromiseLike<CountResponse>,
  label: string
): Promise<AdminAnalyticsSummary["clicksToday"]> {
  try {
    const { count, error } = await run();

    if (error) {
      console.error(`[admin-analytics] ${label} count failed:`, error.message);

      return { status: "error" };
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    console.error(`[admin-analytics] ${label} count threw:`, error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Bounded raw-click fetch — the shared base for trend/breakdowns/summary derivation
// -----------------------------------------------------------------------------

interface RawClickRow {
  listing_id: string;
  deal_id: string | null;
  marketplace_id: string;
  placement: string | null;
  campaign: string | null;
  clicked_at: string;
  product_id: string | null;
  source: string | null;
  visitor_hash: string | null;
  device_type: string | null;
  country_code: string | null;
}

/**
 * `records` is bounded (MAX_ANALYTICS_CLICK_ROWS); `totalInRange` is the
 * TRUE count of rows matching the same filters, independent of that bound
 * — Supabase-js returns both in the SAME round trip when `{ count: "exact"
 * }` is passed alongside `.select()`/`.range()`/`.limit()` (PostgREST
 * reports the full matching count via the response's Content-Range header
 * regardless of how many rows were actually returned), so this costs
 * nothing extra over the single query this module already made. `truncated`
 * is the one fact /admin/analytics needs to decide whether to show its
 * "based on the latest N clicks" disclosure — see getAdminAnalyticsPageData.
 */
export interface ClicksInRangeData {
  records: ClickRecord[];
  totalInRange: number;
  truncated: boolean;
}

async function loadClicksInRange(filters: AdminAnalyticsSharedFilters): Promise<ClicksInRangeData | null> {
  try {
    const filterByMarketplace = filters.marketplaceSlug !== undefined;
    const baseColumns =
      "listing_id, deal_id, marketplace_id, placement, campaign, clicked_at, product_id, source, visitor_hash, device_type, country_code";
    const selectString = filterByMarketplace
      ? `${baseColumns}, marketplace:marketplaces!inner ( slug )`
      : baseColumns;

    let query = supabaseAdmin
      .from("affiliate_clicks")
      .select(selectString, { count: "exact" })
      .gte("clicked_at", filters.range.range.start)
      .lt("clicked_at", filters.range.range.end)
      .order("clicked_at", { ascending: false })
      .limit(MAX_ANALYTICS_CLICK_ROWS);

    if (filterByMarketplace) {
      query = query.eq("marketplace.slug", filters.marketplaceSlug as string);
    }

    if (filters.placement !== undefined) {
      query =
        filters.placement === UNATTRIBUTED_FILTER_VALUE
          ? query.is("placement", null)
          : query.eq("placement", filters.placement);
    }

    if (filters.campaign !== undefined) {
      query =
        filters.campaign === UNATTRIBUTED_FILTER_VALUE
          ? query.is("campaign", null)
          : query.eq("campaign", filters.campaign);
    }

    const { data, error, count } = await query;

    if (error) {
      console.error("[admin-analytics] click range fetch failed:", error.message);

      return null;
    }

    const rows = (data ?? []) as unknown as RawClickRow[];
    const records = rows.map((row) => ({
      listingId: row.listing_id,
      dealId: row.deal_id,
      marketplaceId: row.marketplace_id,
      placement: row.placement,
      campaign: row.campaign,
      clickedAt: row.clicked_at,
      productId: row.product_id,
      source: row.source,
      visitorHash: row.visitor_hash,
      deviceType: row.device_type,
      countryCode: row.country_code,
    }));
    // Defensive fallback only: `count` is always populated by PostgREST when
    // `{ count: "exact" }` is requested — records.length is used here purely
    // so `truncated` still degrades safely (to `false`) rather than
    // fabricating truncation if that ever weren't true.
    const totalInRange = count ?? records.length;

    return { records, totalInRange, truncated: records.length < totalInRange };
  } catch (error) {
    console.error("[admin-analytics] click range fetch threw:", error);

    return null;
  }
}

// -----------------------------------------------------------------------------
// Marketplace id -> name/slug lookup (small, cheap, whole table)
// -----------------------------------------------------------------------------

interface MarketplaceLookup {
  name: string;
  slug: string;
}

async function loadMarketplaceLookup(): Promise<Map<string, MarketplaceLookup>> {
  const lookup = new Map<string, MarketplaceLookup>();

  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("id, name, slug");

    if (error) {
      console.error("[admin-analytics] marketplace lookup failed:", error.message);

      return lookup;
    }

    for (const row of (data ?? []) as Array<{ id: string; name: string; slug: string }>) {
      lookup.set(row.id, { name: row.name, slug: row.slug });
    }

    return lookup;
  } catch (error) {
    console.error("[admin-analytics] marketplace lookup threw:", error);

    return lookup;
  }
}

// -----------------------------------------------------------------------------
// Approximate unique clicks — Today / 7d / 30d
// -----------------------------------------------------------------------------

/** Bounded fetch cap for the unique-visitor window query below — same reasoning as MAX_ANALYTICS_CLICK_ROWS: an approximation at extreme volume, not a correctness bug at today's. */
const MAX_UNIQUE_VISITOR_ROWS = 20_000;

interface UniqueVisitorWindowCounts {
  today: MetricValueLike;
  last7Days: MetricValueLike;
  last30Days: MetricValueLike;
}

type MetricValueLike = AdminAnalyticsSummary["clicksToday"];

/**
 * ONE bounded fetch of `{clicked_at, visitor_hash}` covering the last 30
 * days — Today/7d/30d unique-click counts are all derived from this SAME
 * fetch (30d is a superset of 7d is a superset of today), rather than
 * issuing three separate queries. Unlike clicksToday/7d/30d's own real
 * `count:exact` queries, an accurate COUNT(DISTINCT visitor_hash) is not
 * expressible through PostgREST — this is the same accepted, bounded MVP
 * approximation loadClicksInRange's own module doc already establishes for
 * every other derived view on this page.
 */
async function loadUniqueVisitorWindowCounts(now: Date): Promise<UniqueVisitorWindowCounts> {
  const todayStart = startOfTodayInMalaysia(now);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  try {
    const { data, error } = await supabaseAdmin
      .from("affiliate_clicks")
      .select("clicked_at, visitor_hash")
      .gte("clicked_at", thirtyDaysAgo.toISOString())
      .not("visitor_hash", "is", null)
      .order("clicked_at", { ascending: false })
      .limit(MAX_UNIQUE_VISITOR_ROWS);

    if (error) {
      console.error("[admin-analytics] unique visitor window fetch failed:", error.message);

      const failed = { status: "error" as const };

      return { today: failed, last7Days: failed, last30Days: failed };
    }

    const rows = (data ?? []) as Array<{ clicked_at: string; visitor_hash: string | null }>;
    const todayVisitors = new Set<string>();
    const sevenDayVisitors = new Set<string>();
    const thirtyDayVisitors = new Set<string>();

    for (const row of rows) {
      if (!row.visitor_hash) {
        continue;
      }

      const clickedAtMs = new Date(row.clicked_at).getTime();

      thirtyDayVisitors.add(row.visitor_hash);

      if (clickedAtMs >= sevenDaysAgo.getTime()) {
        sevenDayVisitors.add(row.visitor_hash);
      }

      if (clickedAtMs >= todayStart.getTime()) {
        todayVisitors.add(row.visitor_hash);
      }
    }

    return {
      today: { status: "ok", value: todayVisitors.size },
      last7Days: { status: "ok", value: sevenDayVisitors.size },
      last30Days: { status: "ok", value: thirtyDayVisitors.size },
    };
  } catch (error) {
    console.error("[admin-analytics] unique visitor window fetch threw:", error);

    const failed = { status: "error" as const };

    return { today: failed, last7Days: failed, last30Days: failed };
  }
}

// -----------------------------------------------------------------------------
// Summary
// -----------------------------------------------------------------------------

/** Cheap — a single `count:exact head:true` query, no row transfer — see previousPeriodRange's own doc for why this comparison is worth the extra query. */
async function loadPreviousPeriodTotalClicks(filters: AdminAnalyticsSharedFilters): Promise<AdminAnalyticsSummary["previousPeriodTotalClicks"]> {
  const previous = previousPeriodRange(filters.range.range);

  return toCountMetric(
    () =>
      supabaseAdmin
        .from("affiliate_clicks")
        .select("*", { count: "exact", head: true })
        .gte("clicked_at", previous.start)
        .lt("clicked_at", previous.end),
    "previous-period clicks"
  );
}

export async function getAdminAnalyticsSummary(
  filters: AdminAnalyticsSharedFilters,
  clicksInRange: ClickRecord[] | null,
  marketplaceLookup: Map<string, MarketplaceLookup>,
  totalInRangeExact: number | null
): Promise<AdminAnalyticsSummary> {
  const now = new Date();
  const todayStart = startOfTodayInMalaysia(now);

  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [clicksToday, clicksLast7Days, clicksLast30Days, uniqueVisitorWindows, previousPeriodTotalClicks] = await Promise.all([
    toCountMetric(
      () =>
        supabaseAdmin
          .from("affiliate_clicks")
          .select("*", { count: "exact", head: true })
          .gte("clicked_at", todayStart.toISOString()),
      "clicks today (MYT)"
    ),
    toCountMetric(
      () => supabaseAdmin.from("affiliate_clicks").select("*", { count: "exact", head: true }).gte("clicked_at", sevenDaysAgo),
      "clicks last 7 days"
    ),
    toCountMetric(
      () => supabaseAdmin.from("affiliate_clicks").select("*", { count: "exact", head: true }).gte("clicked_at", thirtyDaysAgo),
      "clicks last 30 days"
    ),
    loadUniqueVisitorWindowCounts(now),
    loadPreviousPeriodTotalClicks(filters),
  ]);

  if (clicksInRange === null) {
    const failed = { status: "error" as const };

    return {
      clicksToday,
      clicksLast7Days,
      clicksLast30Days,
      uniqueClicksToday: uniqueVisitorWindows.today,
      uniqueClicksLast7Days: uniqueVisitorWindows.last7Days,
      uniqueClicksLast30Days: uniqueVisitorWindows.last30Days,
      uniqueClickedListings: failed,
      uniqueClickedProducts: failed,
      topMarketplace: null,
      topProduct: null,
      topSource: null,
      totalClicksInRange: failed,
      uniqueVisitorsInRange: failed,
      previousPeriodTotalClicks,
    };
  }

  const byListing = aggregateByListing(clicksInRange);
  const byMarketplace = aggregateByMarketplace(clicksInRange);
  const bySource = aggregateBySource(clicksInRange);
  const topMarketplaceEntry = byMarketplace[0] ?? null;
  const topListingEntry = byListing[0] ?? null;
  const topSourceEntry = bySource[0] ?? null;

  // "Unique clicked products" needs listing -> product resolution — done via
  // the same batched lookup Top Products already needs, so this reuses it
  // rather than issuing a second one (see getAdminAnalyticsProductsPage).
  const listingIds = byListing.map((entry) => entry.id);
  const productIdByListingId = await loadProductIdsForListings(listingIds);
  const uniqueProductCount = new Set(
    listingIds.map((id) => productIdByListingId.get(id)).filter((id): id is string => id !== undefined)
  ).size;

  const topListingDetail =
    topListingEntry !== null ? await loadSingleListingLabel(topListingEntry.id) : null;

  return {
    clicksToday,
    clicksLast7Days,
    clicksLast30Days,
    uniqueClicksToday: uniqueVisitorWindows.today,
    uniqueClicksLast7Days: uniqueVisitorWindows.last7Days,
    uniqueClicksLast30Days: uniqueVisitorWindows.last30Days,
    uniqueClickedListings: { status: "ok", value: countUniqueListings(clicksInRange) },
    uniqueClickedProducts: { status: "ok", value: uniqueProductCount },
    topMarketplace:
      topMarketplaceEntry !== null
        ? {
            name: marketplaceLookup.get(topMarketplaceEntry.marketplaceId)?.name ?? "Tidak diketahui",
            clicks: topMarketplaceEntry.clicks,
          }
        : null,
    topProduct:
      topListingEntry !== null && topListingDetail !== null
        ? { name: topListingDetail, clicks: topListingEntry.clicks }
        : null,
    topSource:
      topSourceEntry !== null && topSourceEntry.clicks > 0
        ? { name: topSourceEntry.label ?? "Unattributed", clicks: topSourceEntry.clicks }
        : null,
    totalClicksInRange: { status: "ok", value: totalInRangeExact ?? clicksInRange.length },
    uniqueVisitorsInRange: { status: "ok", value: countUniqueVisitors(clicksInRange) },
    previousPeriodTotalClicks,
  };
}

async function loadProductIdsForListings(listingIds: string[]): Promise<Map<string, string>> {
  const lookup = new Map<string, string>();

  if (listingIds.length === 0) {
    return lookup;
  }

  try {
    const { data, error } = await supabaseAdmin.from("listings").select("id, product_id").in("id", listingIds);

    if (error) {
      console.error("[admin-analytics] listing->product lookup failed:", error.message);

      return lookup;
    }

    for (const row of (data ?? []) as Array<{ id: string; product_id: string }>) {
      lookup.set(row.id, row.product_id);
    }

    return lookup;
  } catch (error) {
    console.error("[admin-analytics] listing->product lookup threw:", error);

    return lookup;
  }
}

async function loadSingleListingLabel(listingId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select("title, product:products ( name )")
      .eq("id", listingId)
      .maybeSingle();

    if (error || !data) {
      return null;
    }

    const row = data as unknown as { title: string; product: { name: string } | null };

    return row.product?.name ?? row.title;
  } catch {
    return null;
  }
}

// -----------------------------------------------------------------------------
// Trend
// -----------------------------------------------------------------------------

export function getAdminAnalyticsTrend(
  filters: AdminAnalyticsSharedFilters,
  clicksInRange: ClickRecord[] | null
): AdminAnalyticsOverview["trend"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const granularity = granularityForPreset(filters.range.preset);
  const buckets = buildTrendBuckets(
    clicksInRange.map((click) => click.clickedAt),
    filters.range.range,
    granularity
  );

  return { status: "ok", buckets };
}

// -----------------------------------------------------------------------------
// Breakdowns
// -----------------------------------------------------------------------------

export function getAdminAnalyticsMarketplaceBreakdown(
  clicksInRange: ClickRecord[] | null,
  marketplaceLookup: Map<string, MarketplaceLookup>
): AdminAnalyticsOverview["marketplaceBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsMarketplaceEntry[] = aggregateByMarketplace(clicksInRange).map((entry) => {
    const marketplace = marketplaceLookup.get(entry.marketplaceId);

    return {
      marketplaceName: marketplace?.name ?? "Tidak diketahui",
      marketplaceSlug: marketplace?.slug ?? entry.marketplaceId,
      clicks: entry.clicks,
      uniqueClicks: entry.uniqueClicks,
      percentage: entry.percentage,
    };
  });

  return { status: "ok", entries };
}

export function getAdminAnalyticsPlacementBreakdown(
  clicksInRange: ClickRecord[] | null
): AdminAnalyticsOverview["placementBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsLabeledEntry[] = aggregateByPlacement(clicksInRange);

  return { status: "ok", entries };
}

export function getAdminAnalyticsCampaignBreakdown(
  clicksInRange: ClickRecord[] | null
): AdminAnalyticsOverview["campaignBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsLabeledEntry[] = aggregateByCampaign(clicksInRange);

  return { status: "ok", entries };
}

/** O: "Top Sources" (x/threads/facebook/google/direct/email/other/Unattributed) — same bounded shared fetch as every other breakdown here. */
export function getAdminAnalyticsSourceBreakdown(clicksInRange: ClickRecord[] | null): AdminAnalyticsOverview["sourceBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsLabeledEntry[] = aggregateBySource(clicksInRange);

  return { status: "ok", entries };
}

/** "Device Mix" (mobile/tablet/desktop/other/Unattributed) — same bounded shared fetch as every other breakdown here. */
export function getAdminAnalyticsDeviceBreakdown(clicksInRange: ClickRecord[] | null): AdminAnalyticsOverview["deviceBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsLabeledEntry[] = aggregateByDevice(clicksInRange);

  return { status: "ok", entries };
}

/** Country breakdown — same bounded shared fetch as every other breakdown here. Shown by the page only when at least one entry exists (task section 12: "only if enough meaningful country data exists"). */
export function getAdminAnalyticsCountryBreakdown(clicksInRange: ClickRecord[] | null): AdminAnalyticsOverview["countryBreakdown"] {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const entries: AdminAnalyticsLabeledEntry[] = aggregateByCountry(clicksInRange);

  return { status: "ok", entries };
}

/**
 * "Top Categories" — clicks grouped by the clicked product's category.
 * Resolved via listing_id -> listings.product_id -> products.category_id
 * -> categories, the SAME listing-id-keyed chain getAdminAnalyticsSummary's
 * own "unique clicked products" already uses (never the newer denormalized
 * `product_id` column on affiliate_clicks directly), so this works
 * correctly for every click in range regardless of whether 0027's
 * product_id backfill has run for that particular row.
 */
export async function getAdminAnalyticsCategoryBreakdown(
  clicksInRange: ClickRecord[] | null
): Promise<AdminAnalyticsOverview["categoryBreakdown"]> {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const byListing = aggregateByListing(clicksInRange);

  if (byListing.length === 0) {
    return { status: "ok", entries: [] };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select("id, product:products ( category:categories ( name, slug ) )")
      .in(
        "id",
        byListing.map((entry) => entry.id)
      );

    if (error) {
      console.error("[admin-analytics] category breakdown enrichment failed:", error.message);

      return { status: "error" };
    }

    interface RawCategoryListingRow {
      id: string;
      product: { category: { name: string; slug: string } | null } | null;
    }

    const rows = (data ?? []) as unknown as RawCategoryListingRow[];
    const categoryByListingId = new Map<string, { name: string; slug: string }>();

    for (const row of rows) {
      if (row.product?.category) {
        categoryByListingId.set(row.id, row.product.category);
      }
    }

    const total = clicksInRange.length;
    const totalsByCategory = new Map<string, { name: string; slug: string; clicks: number; uniqueClicks: number }>();

    for (const entry of byListing) {
      const category = categoryByListingId.get(entry.id);

      if (!category) {
        continue;
      }

      const existing = totalsByCategory.get(category.slug);

      if (existing) {
        existing.clicks += entry.clicks;
        existing.uniqueClicks += entry.uniqueClicks;
      } else {
        totalsByCategory.set(category.slug, { name: category.name, slug: category.slug, clicks: entry.clicks, uniqueClicks: entry.uniqueClicks });
      }
    }

    const entries: AdminAnalyticsCategoryEntry[] = Array.from(totalsByCategory.values())
      .map((value) => ({
        categoryName: value.name,
        categorySlug: value.slug,
        clicks: value.clicks,
        uniqueClicks: value.uniqueClicks,
        percentage: percentageOf(value.clicks, total),
      }))
      .sort((a, b) => b.clicks - a.clicks || a.categoryName.localeCompare(b.categoryName));

    return { status: "ok", entries };
  } catch (error) {
    console.error("[admin-analytics] category breakdown query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Top Social Campaigns (task section 5/12)
// -----------------------------------------------------------------------------

/**
 * One row per social campaign_id whose `affiliate_clicks.campaign` value
 * matches a real `social_posts.campaign_id` — works even for a manually
 * copied/shared social post, as long as the tracked Cheapskit link (with
 * its own `?campaign=` param) was the one actually clicked. A click whose
 * `campaign` value does NOT match any real social_posts campaign_id (a
 * plain admin-chosen text token, e.g. "eoy-sale") is simply excluded from
 * this section — it still counts fully in the generic Campaign breakdown
 * above, just not here.
 */
export async function getAdminAnalyticsSocialCampaigns(clicksInRange: ClickRecord[] | null): Promise<AdminAnalyticsSocialCampaignsResult> {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const byCampaign = aggregateByCampaign(clicksInRange).filter((entry) => entry.label !== null);

  if (byCampaign.length === 0) {
    return { status: "ok", campaigns: [] };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("campaign_id, platform, published_at, product:products ( name, slug )")
      .in(
        "campaign_id",
        byCampaign.map((entry) => entry.label as string)
      );

    if (error) {
      console.error("[admin-analytics] social campaign enrichment failed:", error.message);

      return { status: "error" };
    }

    interface RawSocialCampaignRow {
      campaign_id: string | null;
      platform: string;
      published_at: string | null;
      product: { name: string; slug: string | null } | null;
    }

    const rows = (data ?? []) as unknown as RawSocialCampaignRow[];
    const byCampaignId = new Map<
      string,
      { productName: string; productSlug: string | null; platforms: Set<string>; publishedAt: string | null }
    >();

    for (const row of rows) {
      if (!row.campaign_id || !row.product) {
        continue;
      }

      const existing = byCampaignId.get(row.campaign_id);

      if (existing) {
        existing.platforms.add(row.platform);

        if (row.published_at && (!existing.publishedAt || row.published_at < existing.publishedAt)) {
          existing.publishedAt = row.published_at;
        }
      } else {
        byCampaignId.set(row.campaign_id, {
          productName: row.product.name,
          productSlug: row.product.slug,
          platforms: new Set([row.platform]),
          publishedAt: row.published_at,
        });
      }
    }

    const campaigns: AdminAnalyticsSocialCampaignRow[] = byCampaign
      .filter((entry) => byCampaignId.has(entry.label as string))
      .map((entry) => {
        const details = byCampaignId.get(entry.label as string)!;

        return {
          campaignId: entry.label as string,
          productName: details.productName,
          productSlug: details.productSlug,
          platforms: Array.from(details.platforms).sort(),
          publishedAt: details.publishedAt,
          clicks: entry.clicks,
          uniqueClicks: entry.uniqueClicks,
        };
      })
      .sort((a, b) => b.clicks - a.clicks || a.campaignId.localeCompare(b.campaignId));

    return { status: "ok", campaigns };
  } catch (error) {
    console.error("[admin-analytics] social campaign query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Top Products
// -----------------------------------------------------------------------------

interface RawTopProductListingRow {
  id: string;
  title: string;
  current_price: number | string;
  currency: string;
  product: { slug: string | null; name: string } | null;
  marketplace: { name: string; slug: string } | null;
  merchant: { name: string } | null;
  deals: Array<{ status: string; discount_percent: number | string | null; starts_at: string; expires_at: string | null }> | null;
}

function findActiveDealDiscount(
  deals: RawTopProductListingRow["deals"],
  now: Date
): number | null {
  for (const deal of deals ?? []) {
    if (deal.status !== "active") continue;

    const startsAt = new Date(deal.starts_at);
    const expiresAt = deal.expires_at ? new Date(deal.expires_at) : null;

    if (startsAt.getTime() > now.getTime()) continue;
    if (expiresAt !== null && expiresAt.getTime() <= now.getTime()) continue;

    return deal.discount_percent === null ? null : toNumber(deal.discount_percent);
  }

  return null;
}

function matchesAllWords(haystacks: Array<string | null>, words: string[]): boolean {
  const combined = haystacks.filter((value): value is string => value !== null).join(" ").toLowerCase();

  return words.every((word) => combined.includes(word.toLowerCase()));
}

export async function getAdminAnalyticsProductsPage(
  sharedFilters: AdminAnalyticsSharedFilters,
  filters: AdminAnalyticsProductFilters,
  clicksInRange: ClickRecord[] | null
): Promise<AdminAnalyticsProductsResult> {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const byListing = aggregateByListing(clicksInRange);

  if (byListing.length === 0) {
    return { status: "ok", products: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select(
        `
          id,
          title,
          current_price,
          currency,
          product:products ( slug, name ),
          marketplace:marketplaces!inner ( name, slug ),
          merchant:merchants ( name ),
          deals ( status, discount_percent, starts_at, expires_at )
        `
      )
      .in(
        "id",
        byListing.map((entry) => entry.id)
      );

    if (error) {
      console.error("[admin-analytics] top products enrichment failed:", error.message);

      return { status: "error" };
    }

    const now = new Date();
    const clicksByListingId = new Map(byListing.map((entry) => [entry.id, entry]));
    const rows = (data ?? []) as unknown as RawTopProductListingRow[];

    let items: AdminAnalyticsProductRow[] = rows
      .filter((row) => row.product && row.marketplace)
      .map((row) => {
        const clickInfo = clicksByListingId.get(row.id);

        return {
          listingId: row.id,
          productSlug: row.product!.slug,
          productName: row.product!.name,
          listingTitle: row.title,
          marketplaceName: row.marketplace!.name,
          marketplaceSlug: row.marketplace!.slug,
          merchantName: row.merchant?.name ?? null,
          currentPrice: toNumber(row.current_price),
          currency: row.currency,
          clicks: clickInfo?.clicks ?? 0,
          uniqueClicks: clickInfo?.uniqueClicks ?? 0,
          // Defensive fallback only: every row here was fetched via
          // `.in("id", byListing.map(...))`, so clickInfo should always
          // resolve — this never actually surfaces in practice.
          latestClickAt: clickInfo?.latestClickAt ?? new Date(0).toISOString(),
          hasActiveDeal: findActiveDealDiscount(row.deals, now) !== null,
          activeDealDiscountPercent: findActiveDealDiscount(row.deals, now),
        };
      });

    if (sharedFilters.marketplaceSlug !== undefined) {
      items = items.filter((item) => item.marketplaceSlug === sharedFilters.marketplaceSlug);
    }

    const words = splitSearchWords(filters.query);

    if (words.length > 0) {
      items = items.filter((item) =>
        matchesAllWords([item.productName, item.listingTitle, item.merchantName], words)
      );
    }

    items = [...items].sort((a, b) => {
      switch (filters.sort) {
        case "latest": {
          const diff = Date.parse(b.latestClickAt) - Date.parse(a.latestClickAt);

          if (diff !== 0) return diff;
          break;
        }
        case "name": {
          const diff = a.productName.localeCompare(b.productName);

          if (diff !== 0) return diff;
          break;
        }
        case "price": {
          const diff = a.currentPrice - b.currentPrice;

          if (diff !== 0) return diff;
          break;
        }
        case "clicks":
        default: {
          const diff = b.clicks - a.clicks;

          if (diff !== 0) return diff;
          break;
        }
      }

      return a.listingId.localeCompare(b.listingId);
    });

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
  } catch (error) {
    console.error("[admin-analytics] top products query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Top Deals
// -----------------------------------------------------------------------------

interface RawTopDealRow {
  id: string;
  status: string;
  score: number | string;
  listing: {
    id: string;
    title: string;
    marketplace: { name: string; slug: string } | null;
    product: { slug: string | null; name: string } | null;
  } | null;
}

export async function getAdminAnalyticsDealsPage(
  sharedFilters: AdminAnalyticsSharedFilters,
  filters: AdminAnalyticsDealFilters,
  clicksInRange: ClickRecord[] | null
): Promise<AdminAnalyticsDealsResult> {
  if (clicksInRange === null) {
    return { status: "error" };
  }

  const byDeal = aggregateByDeal(clicksInRange);

  if (byDeal.length === 0) {
    return { status: "ok", deals: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select(
        `
          id,
          status,
          score,
          listing:listings!inner (
            id,
            title,
            marketplace:marketplaces!inner ( name, slug ),
            product:products!inner ( slug, name )
          )
        `
      )
      .in(
        "id",
        byDeal.map((entry) => entry.id)
      );

    if (error) {
      console.error("[admin-analytics] top deals enrichment failed:", error.message);

      return { status: "error" };
    }

    const clicksByDealId = new Map(byDeal.map((entry) => [entry.id, entry]));
    const rows = (data ?? []) as unknown as RawTopDealRow[];

    let items: AdminAnalyticsDealRow[] = rows
      .filter((row) => row.listing && row.listing.marketplace && row.listing.product)
      .map((row) => {
        const clickInfo = clicksByDealId.get(row.id);

        return {
          dealId: row.id,
          listingId: row.listing!.id,
          productSlug: row.listing!.product!.slug,
          productName: row.listing!.product!.name,
          listingTitle: row.listing!.title,
          marketplaceName: row.listing!.marketplace!.name,
          marketplaceSlug: row.listing!.marketplace!.slug,
          status: row.status,
          score: toNumber(row.score),
          clicks: clickInfo?.clicks ?? 0,
          uniqueClicks: clickInfo?.uniqueClicks ?? 0,
          latestClickAt: clickInfo?.latestClickAt ?? new Date(0).toISOString(),
        };
      });

    if (sharedFilters.marketplaceSlug !== undefined) {
      items = items.filter((item) => item.marketplaceSlug === sharedFilters.marketplaceSlug);
    }

    if (filters.status !== "all") {
      items = items.filter((item) => item.status === filters.status);
    }

    const words = splitSearchWords(filters.query);

    if (words.length > 0) {
      items = items.filter((item) => matchesAllWords([item.productName, item.listingTitle], words));
    }

    items = [...items].sort((a, b) => {
      switch (filters.sort) {
        case "score": {
          const diff = b.score - a.score;

          if (diff !== 0) return diff;
          break;
        }
        case "latest": {
          const diff = Date.parse(b.latestClickAt) - Date.parse(a.latestClickAt);

          if (diff !== 0) return diff;
          break;
        }
        case "clicks":
        default: {
          const diff = b.clicks - a.clicks;

          if (diff !== 0) return diff;
          break;
        }
      }

      return a.dealId.localeCompare(b.dealId);
    });

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;

    return {
      status: "ok",
      deals: items.slice(from, from + filters.pageSize),
      page,
      pageSize: filters.pageSize,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[admin-analytics] top deals query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Recent Clicks — true DB-level pagination
// -----------------------------------------------------------------------------

async function findCandidateListingIdsForClicks(words: string[]): Promise<Set<string>> {
  const ids = new Set<string>();

  async function collect(
    label: string,
    run: () => Promise<{ data: unknown; error: { message: string } | null }>
  ): Promise<string[]> {
    try {
      const { data, error } = await run();

      if (error) {
        console.error(`[admin-analytics] click search candidate query failed (${label}):`, error.message);

        return [];
      }

      return data as string[];
    } catch (error) {
      console.error(`[admin-analytics] click search candidate query threw (${label}):`, error);

      return [];
    }
  }

  const [byTitle, byProductName, byMerchant] = await Promise.all([
    collect("listings.title", async () => {
      let query = supabaseAdmin.from("listings").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

      for (const word of words) {
        query = query.ilike("title", buildContainsPattern(word));
      }

      const { data, error } = await query;

      return { data: ((data ?? []) as Array<{ id: string }>).map((row) => row.id), error };
    }),
    collect("product.name", async () => {
      let query = supabaseAdmin.from("listings").select("id, product:products!inner ( name )").limit(PER_SOURCE_CANDIDATE_LIMIT);

      for (const word of words) {
        query = query.ilike("product.name", buildContainsPattern(word));
      }

      const { data, error } = await query;

      return { data: ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id), error };
    }),
    collect("merchant.name", async () => {
      let query = supabaseAdmin.from("listings").select("id, merchant:merchants!inner ( name )").limit(PER_SOURCE_CANDIDATE_LIMIT);

      for (const word of words) {
        query = query.ilike("merchant.name", buildContainsPattern(word));
      }

      const { data, error } = await query;

      return { data: ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id), error };
    }),
  ]);

  for (const id of [...byTitle, ...byProductName, ...byMerchant]) {
    if (ids.size >= MAX_SEARCH_CANDIDATES) break;
    ids.add(id);
  }

  return ids;
}

interface RawRecentClickRow {
  id: number;
  clicked_at: string;
  listing_id: string;
  placement: string | null;
  campaign: string | null;
  referrer: string | null;
  deal_id: string | null;
  listing: { title: string; product: { name: string; slug: string | null } | null } | null;
  marketplace: { name: string; slug: string } | null;
  deal: { status: string } | null;
}

export async function getAdminAnalyticsRecentClicksPage(
  sharedFilters: AdminAnalyticsSharedFilters,
  filters: AdminAnalyticsRecentClicksFilters
): Promise<AdminAnalyticsRecentClicksResult> {
  try {
    const words = splitSearchWords(filters.query);
    const isSearching = words.length > 0;
    const candidateIds = isSearching ? await findCandidateListingIdsForClicks(words) : null;

    if (candidateIds !== null && candidateIds.size === 0) {
      return { status: "ok", clicks: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
    }

    const filterByMarketplace = sharedFilters.marketplaceSlug !== undefined;
    const selectString = `
      id,
      clicked_at,
      listing_id,
      placement,
      campaign,
      referrer,
      deal_id,
      listing:listings!inner ( title, product:products ( name, slug ) ),
      marketplace:marketplaces${filterByMarketplace ? "!inner" : ""} ( name, slug ),
      deal:deals ( status )
    `;

    let countQuery = supabaseAdmin.from("affiliate_clicks").select(selectString, { count: "exact", head: true });
    let dataQuery = supabaseAdmin.from("affiliate_clicks").select(selectString);

    countQuery = countQuery.gte("clicked_at", sharedFilters.range.range.start).lt("clicked_at", sharedFilters.range.range.end);
    dataQuery = dataQuery.gte("clicked_at", sharedFilters.range.range.start).lt("clicked_at", sharedFilters.range.range.end);

    if (filterByMarketplace) {
      countQuery = countQuery.eq("marketplace.slug", sharedFilters.marketplaceSlug as string);
      dataQuery = dataQuery.eq("marketplace.slug", sharedFilters.marketplaceSlug as string);
    }

    if (sharedFilters.placement !== undefined) {
      if (sharedFilters.placement === UNATTRIBUTED_FILTER_VALUE) {
        countQuery = countQuery.is("placement", null);
        dataQuery = dataQuery.is("placement", null);
      } else {
        countQuery = countQuery.eq("placement", sharedFilters.placement);
        dataQuery = dataQuery.eq("placement", sharedFilters.placement);
      }
    }

    if (sharedFilters.campaign !== undefined) {
      if (sharedFilters.campaign === UNATTRIBUTED_FILTER_VALUE) {
        countQuery = countQuery.is("campaign", null);
        dataQuery = dataQuery.is("campaign", null);
      } else {
        countQuery = countQuery.eq("campaign", sharedFilters.campaign);
        dataQuery = dataQuery.eq("campaign", sharedFilters.campaign);
      }
    }

    if (candidateIds !== null) {
      countQuery = countQuery.in("listing_id", Array.from(candidateIds));
      dataQuery = dataQuery.in("listing_id", Array.from(candidateIds));
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-analytics] recent clicks count failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    dataQuery = dataQuery.order("clicked_at", { ascending: filters.order === "asc" }).range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-analytics] recent clicks list query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawRecentClickRow[];
    const clicks: AdminAnalyticsClickRow[] = rows
      .filter((row) => row.listing && row.marketplace)
      .map((row) => ({
        id: row.id,
        clickedAt: row.clicked_at,
        listingId: row.listing_id,
        productSlug: row.listing!.product?.slug ?? null,
        productName: row.listing!.product?.name ?? row.listing!.title,
        listingTitle: row.listing!.title,
        marketplaceName: row.marketplace!.name,
        marketplaceSlug: row.marketplace!.slug,
        dealId: row.deal_id,
        dealStatus: row.deal?.status ?? null,
        placement: row.placement,
        campaign: row.campaign,
        referrer: row.referrer,
      }));

    return { status: "ok", clicks, page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-analytics] recent clicks query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Orchestration
// -----------------------------------------------------------------------------

export interface AdminAnalyticsPageData extends AdminAnalyticsOverview {
  products: AdminAnalyticsProductsResult;
  deals: AdminAnalyticsDealsResult;
  recentClicks: AdminAnalyticsRecentClicksResult;
}

/**
 * The one entry point /admin/analytics calls. `loadClicksInRange()` and
 * `loadMarketplaceLookup()` each run exactly ONCE here and are threaded into
 * every section that needs them (summary, trend, all three breakdowns, Top
 * Products, Top Deals) — calling either of those two functions a second
 * time anywhere else in this module would silently reintroduce the
 * duplicate-fetch problem this module's own doc comment says the bounded
 * shared fetch exists to avoid. Recent Clicks is independent (its own true
 * DB-level pagination) and runs concurrently with the shared fetch.
 */
export async function getAdminAnalyticsPageData(
  sharedFilters: AdminAnalyticsSharedFilters,
  productFilters: AdminAnalyticsProductFilters,
  dealFilters: AdminAnalyticsDealFilters,
  recentClicksFilters: AdminAnalyticsRecentClicksFilters
): Promise<AdminAnalyticsPageData> {
  const [clicksData, marketplaceLookup, recentClicks] = await Promise.all([
    loadClicksInRange(sharedFilters),
    loadMarketplaceLookup(),
    getAdminAnalyticsRecentClicksPage(sharedFilters, recentClicksFilters),
  ]);

  const clicksInRange = clicksData?.records ?? null;
  const aggregation = toAggregationMeta(
    clicksData === null
      ? null
      : { analyzedCount: clicksData.records.length, totalInRange: clicksData.totalInRange, truncated: clicksData.truncated }
  );

  const [summary, products, deals, categoryBreakdown, socialCampaigns] = await Promise.all([
    getAdminAnalyticsSummary(sharedFilters, clicksInRange, marketplaceLookup, clicksData?.totalInRange ?? null),
    getAdminAnalyticsProductsPage(sharedFilters, productFilters, clicksInRange),
    getAdminAnalyticsDealsPage(sharedFilters, dealFilters, clicksInRange),
    getAdminAnalyticsCategoryBreakdown(clicksInRange),
    getAdminAnalyticsSocialCampaigns(clicksInRange),
  ]);

  const trend = getAdminAnalyticsTrend(sharedFilters, clicksInRange);
  const marketplaceBreakdown = getAdminAnalyticsMarketplaceBreakdown(clicksInRange, marketplaceLookup);
  const placementBreakdown = getAdminAnalyticsPlacementBreakdown(clicksInRange);
  const campaignBreakdown = getAdminAnalyticsCampaignBreakdown(clicksInRange);
  const sourceBreakdown = getAdminAnalyticsSourceBreakdown(clicksInRange);
  const deviceBreakdown = getAdminAnalyticsDeviceBreakdown(clicksInRange);
  const countryBreakdown = getAdminAnalyticsCountryBreakdown(clicksInRange);
  const rangeDailySeries: AdminAnalyticsOverview["rangeDailySeries"] =
    clicksInRange === null
      ? { status: "error" }
      : {
          status: "ok",
          days: buildRangeDailySeries(
            clicksInRange.map((click) => ({ clickedAt: click.clickedAt, visitorHash: click.visitorHash })),
            sharedFilters.range.range
          ),
        };

  return {
    filters: sharedFilters,
    summary,
    trend,
    rangeDailySeries,
    marketplaceBreakdown,
    placementBreakdown,
    campaignBreakdown,
    sourceBreakdown,
    deviceBreakdown,
    countryBreakdown,
    categoryBreakdown,
    socialCampaigns,
    availablePlacements:
      placementBreakdown.status === "ok"
        ? placementBreakdown.entries.map((entry) => entry.label).filter((label): label is string => label !== null)
        : [],
    availableCampaigns:
      campaignBreakdown.status === "ok"
        ? campaignBreakdown.entries.map((entry) => entry.label).filter((label): label is string => label !== null)
        : [],
    aggregation,
    products,
    deals,
    recentClicks,
  };
}
