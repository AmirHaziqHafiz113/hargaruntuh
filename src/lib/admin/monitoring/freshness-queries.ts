/**
 * Server-only admin reads for Admin → Monitoring → Product Freshness (task
 * Part D). Read-only — never writes to `listings`/`discovered_pages`/
 * anything else the watcher/ingestion own. Every timestamp used here is an
 * EXISTING, already-written column (`listings.last_seen_at`,
 * `discovered_pages.last_checked_at`/`first_discovered_at`) — nothing is
 * invented.
 *
 * Query efficiency (task section 16): the KPI counts are real
 * `{count:'exact', head:true}` queries (no row transfer). The listing
 * table is a single paginated, SQL-filtered/sorted query — never one query
 * per listing. Usage/cost aggregation reads a single bounded event window
 * per period and aggregates in-process, the same pattern
 * src/lib/admin/analytics/queries.ts already established.
 */

import "server-only";

import { estimateDeepSeekCostUsd, estimateTavilyCostUsd, formatEstimatedCostUsd } from "@/config/external-service-pricing";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";
import { checkApifyBudget, loadApifyBudgetConfig } from "@/lib/observability/apify-budget";
import { loadApifyUsageEventsSince, loadUsageEventsSince, type UsageEventRow } from "@/lib/observability/usage-events";
import { loadShopeeRefreshStatesByListingIds, shopeeRefreshQueueDisplayLabel } from "@/shopee/refresh-queue";
import type { MetricValue } from "@/lib/admin/types";

import { classifyListingFreshness, classifyListingSourceKind, refreshMethodLabel } from "./freshness-rules";
import { buildFreshnessAlerts, COST_VS_ROUTINE_CHECK_EXPLANATIONS } from "./freshness-explanations";
import type {
  AdminFreshnessFilters,
  AdminFreshnessKpis,
  AdminFreshnessListingRow,
  AdminFreshnessListingsResult,
  AdminFreshnessApifySection,
  AdminFreshnessUsageSection,
  AdminProductFreshnessPageData,
  DeepSeekOperationBreakdownEntry,
  UsagePeriodTotals,
} from "./freshness-types";

const FRESH_MS = 24 * 60 * 60 * 1000;
const STALE_MS = 72 * 60 * 60 * 1000;

function toNumber(value: unknown): number {
  return Number(value);
}

function isoAgo(now: Date, ms: number): string {
  return new Date(now.getTime() - ms).toISOString();
}

function toErrorMetric(): MetricValue {
  return { status: "error" };
}

async function toCountMetric(run: () => PromiseLike<{ count: number | null; error: { message: string } | null }>, label: string): Promise<MetricValue> {
  try {
    const { count, error } = await run();

    if (error) {
      console.error(`[admin-freshness] ${label} count failed:`, error.message);

      return toErrorMetric();
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    console.error(`[admin-freshness] ${label} count threw:`, error);

    return toErrorMetric();
  }
}

// -----------------------------------------------------------------------------
// KPI counts
// -----------------------------------------------------------------------------

async function loadFreshnessKpis(now: Date): Promise<AdminFreshnessKpis> {
  const cutoff24h = isoAgo(now, FRESH_MS);
  const cutoff72h = isoAgo(now, STALE_MS);
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();

  const base = () => supabaseAdmin.from("listings").select("*", { count: "exact", head: true }).eq("is_active", true);
  const baseWithMarketplace = () =>
    supabaseAdmin.from("listings").select("*, marketplace:marketplaces!inner(slug)", { count: "exact", head: true }).eq("is_active", true);

  const [fresh, neverChecked, listingsObservedToday, shopeeStaleOrOlder, stale, veryStale] = await Promise.all([
    toCountMetric(() => base().gte("last_seen_at", cutoff24h), "fresh"),
    toCountMetric(() => base().is("last_seen_at", null), "never-checked"),
    toCountMetric(() => base().gte("last_seen_at", todayStart), "listings-observed-today"),
    toCountMetric(
      () => baseWithMarketplace().eq("marketplace.slug", "shopee").lt("last_seen_at", cutoff24h).not("last_seen_at", "is", null),
      "manual-refresh-required"
    ),
    toCountMetric(
      () => baseWithMarketplace().neq("marketplace.slug", "shopee").lt("last_seen_at", cutoff24h).gte("last_seen_at", cutoff72h),
      "stale"
    ),
    toCountMetric(() => baseWithMarketplace().neq("marketplace.slug", "shopee").lt("last_seen_at", cutoff72h), "very-stale"),
  ]);

  return {
    fresh,
    stale,
    veryStale,
    neverChecked,
    manualRefreshRequired: shopeeStaleOrOlder,
    listingsObservedToday,
  };
}

// -----------------------------------------------------------------------------
// Paginated listing table
// -----------------------------------------------------------------------------

interface RawFreshnessListingRow {
  id: string;
  current_price: number | string;
  currency: string;
  last_seen_at: string | null;
  is_active: boolean;
  product: { id: string; name: string; slug: string | null } | null;
  marketplace: { name: string; slug: string } | null;
}

async function loadFreshnessListingIdsByProductSearch(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("products").select("id").limit(500);

    for (const word of words) {
      query = query.ilike("name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-freshness] product search failed:", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-freshness] product search threw:", error);

    return [];
  }
}

export async function getAdminFreshnessListingsPage(filters: AdminFreshnessFilters, now: Date = new Date()): Promise<AdminFreshnessListingsResult> {
  const cutoff24h = isoAgo(now, FRESH_MS);
  const cutoff72h = isoAgo(now, STALE_MS);

  try {
    let query = supabaseAdmin
      .from("listings")
      .select(
        `
          id, current_price, currency, last_seen_at, is_active,
          product:products!inner ( id, name, slug ),
          marketplace:marketplaces!inner ( name, slug )
        `,
        { count: "exact" }
      )
      .eq("is_active", true)
      // Worst freshness first (task section 4: "sort default: worst
      // freshness first") — a never-checked listing (null) is the worst
      // possible state, so it must sort BEFORE the oldest real timestamp.
      .order("last_seen_at", { ascending: true, nullsFirst: true });

    if (filters.marketplaceSlug !== undefined) {
      query = query.eq("marketplace.slug", filters.marketplaceSlug);
    }

    switch (filters.status) {
      case "FRESH":
        query = query.gte("last_seen_at", cutoff24h);
        break;
      case "NEVER_CHECKED":
        query = query.is("last_seen_at", null);
        break;
      case "MANUAL_REFRESH_REQUIRED":
        query = query.eq("marketplace.slug", "shopee").lt("last_seen_at", cutoff24h).not("last_seen_at", "is", null);
        break;
      case "STALE":
        query = query.neq("marketplace.slug", "shopee").lt("last_seen_at", cutoff24h).gte("last_seen_at", cutoff72h);
        break;
      case "VERY_STALE":
        query = query.neq("marketplace.slug", "shopee").lt("last_seen_at", cutoff72h);
        break;
      case "all":
      default:
        break;
    }

    if (filters.query.trim().length > 0) {
      const words = splitSearchWords(filters.query);
      const productIds = await loadFreshnessListingIdsByProductSearch(words);

      if (productIds.length === 0) {
        return { status: "ok", rows: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
      }

      query = query.in("product_id", productIds);
    }

    const from = (filters.page - 1) * filters.pageSize;
    const { data, error, count } = await query.range(from, from + filters.pageSize - 1);

    if (error) {
      console.error("[admin-freshness] listings page failed:", error.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const rows = (data ?? []) as unknown as RawFreshnessListingRow[];

    const filteredRows = rows.filter((row) => row.product && row.marketplace);
    const classified = filteredRows.map((row) => {
      const sourceKind = classifyListingSourceKind(row.marketplace!.slug);

      return { row, sourceKind, freshness: classifyListingFreshness(row.last_seen_at, sourceKind, now) };
    });

    // Only listings actually shown as MANUAL_REFRESH_REQUIRED need a queue
    // lookup at all — and even then it's ONE batched call for the whole
    // (small, paginated) page, never one query per row (task section 16).
    const manualRefreshShopeeIds = classified
      .filter((entry) => entry.sourceKind === "shopee" && entry.freshness.status === "MANUAL_REFRESH_REQUIRED")
      .map((entry) => entry.row.id);
    const shopeeRefreshStates =
      manualRefreshShopeeIds.length > 0 ? await loadShopeeRefreshStatesByListingIds(manualRefreshShopeeIds) : new Map();

    const mapped: AdminFreshnessListingRow[] = classified.map(({ row, sourceKind, freshness }) => ({
      listingId: row.id,
      productId: row.product!.id,
      productName: row.product!.name,
      productSlug: row.product!.slug,
      marketplaceName: row.marketplace!.name,
      marketplaceSlug: row.marketplace!.slug,
      currentPrice: toNumber(row.current_price),
      currency: row.currency,
      lastSeenAt: row.last_seen_at,
      status: freshness.status,
      ageMs: freshness.ageMs,
      refreshMethod: refreshMethodLabel(sourceKind),
      isActive: row.is_active,
      shopeeQueueLabel:
        sourceKind === "shopee" && freshness.status === "MANUAL_REFRESH_REQUIRED"
          ? shopeeRefreshQueueDisplayLabel(shopeeRefreshStates.get(row.id))
          : null,
    }));

    return { status: "ok", rows: mapped, page: filters.page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-freshness] listings page threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Available marketplaces (filter options) — small, cheap, whole table.
// -----------------------------------------------------------------------------

async function loadAvailableMarketplaces(): Promise<Array<{ slug: string; name: string }>> {
  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("slug, name").order("name", { ascending: true });

    if (error) {
      console.error("[admin-freshness] marketplace list failed:", error.message);

      return [];
    }

    return (data ?? []) as Array<{ slug: string; name: string }>;
  } catch (error) {
    console.error("[admin-freshness] marketplace list threw:", error);

    return [];
  }
}

// -----------------------------------------------------------------------------
// Usage / cost section (tasks 7-11, accuracy-hardened — task Part E)
// -----------------------------------------------------------------------------

function emptyPeriodTotals(): UsagePeriodTotals {
  const unavailable: MetricValue = { status: "error" };

  return {
    deepseekCalls: unavailable,
    tavilySearches: unavailable,
    retailerFetches: unavailable,
    retailerTargetsChecked: unavailable,
    listingsObserved: unavailable,
    estimatedCostUsd: unavailable,
  };
}

/** SUM(event_count), never COUNT(rows) — task Part G section 5: one row may represent many batched calls (retailer_fetch), and this must stay correct regardless. */
function sumEventCount(rows: readonly UsageEventRow[]): number {
  return rows.reduce((sum, row) => sum + (row.event_count ?? 1), 0);
}

/**
 * `retailerFetches` now comes from the SAME usage-event rows as
 * deepseek/tavily (service='retailer_fetch', recorded once per actual
 * outbound HTTP attempt inside safeFetchText — see fetch.ts) — no longer
 * approximated from discovered_pages.last_checked_at, which underc­ounted
 * a target fetched more than once in the same window down to 1 (task Part
 * E section 1's own bug example). Retailer-fetch ROWS are themselves now
 * batched (task Part G) — one row's `event_count` can represent dozens of
 * fetch attempts — so every count below is SUM(event_count), never
 * COUNT(rows) (task Part G section 5). `retailerTargetsChecked`/
 * `listingsObserved` are separate, always-available figures (existing
 * columns, no 0028 dependency) passed in from loadFreshnessKpis-style
 * counts — never combined with `retailerFetches` into one number.
 */
export function aggregatePeriod(
  rows: UsageEventRow[],
  sinceMs: number,
  retailerTargetsChecked: number | null,
  listingsObserved: number | null
): UsagePeriodTotals {
  const inWindow = rows.filter((row) => new Date(row.occurred_at).getTime() >= sinceMs);
  const deepseekRows = inWindow.filter((row) => row.service === "deepseek");
  const tavilyRows = inWindow.filter((row) => row.service === "tavily");
  const retailerFetchRows = inWindow.filter((row) => row.service === "retailer_fetch");

  const deepseekCost = deepseekRows.reduce(
    (sum, row) => sum + estimateDeepSeekCostUsd(row.input_units ?? 0, row.output_units ?? 0) * (row.event_count ?? 1),
    0
  );
  const tavilyCost = estimateTavilyCostUsd(sumEventCount(tavilyRows));

  return {
    deepseekCalls: { status: "ok", value: sumEventCount(deepseekRows) },
    tavilySearches: { status: "ok", value: sumEventCount(tavilyRows) },
    retailerFetches: { status: "ok", value: sumEventCount(retailerFetchRows) },
    retailerTargetsChecked: retailerTargetsChecked === null ? { status: "error" } : { status: "ok", value: retailerTargetsChecked },
    listingsObserved: listingsObserved === null ? { status: "error" } : { status: "ok", value: listingsObserved },
    estimatedCostUsd: { status: "ok", value: Math.round((deepseekCost + tavilyCost) * 10000) / 10000 },
  };
}

/** discovered_pages rows checked in each window — a target row, not a fetch attempt (see UsagePeriodTotals's own doc). Always available: existing column, no 0028 dependency. */
async function loadRetailerTargetsCheckedCounts(now: Date): Promise<{ today: number | null; last7Days: number | null; last30Days: number | null }> {
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const sevenDaysAgo = isoAgo(now, 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = isoAgo(now, 30 * 24 * 60 * 60 * 1000);

  const run = async (sinceIso: string): Promise<number | null> => {
    try {
      const { count, error } = await supabaseAdmin
        .from("discovered_pages")
        .select("*", { count: "exact", head: true })
        .gte("last_checked_at", sinceIso);

      if (error) {
        console.error("[admin-freshness] retailer targets checked count failed:", error.message);

        return null;
      }

      return count ?? 0;
    } catch (error) {
      console.error("[admin-freshness] retailer targets checked count threw:", error);

      return null;
    }
  };

  const [today, last7Days, last30Days] = await Promise.all([run(todayStart), run(sevenDaysAgo), run(thirtyDaysAgo)]);

  return { today, last7Days, last30Days };
}

/** Listings with a real last_seen_at in each window. */
async function loadListingsObservedCounts(now: Date): Promise<{ today: number | null; last7Days: number | null; last30Days: number | null }> {
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const sevenDaysAgo = isoAgo(now, 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = isoAgo(now, 30 * 24 * 60 * 60 * 1000);

  const run = async (sinceIso: string): Promise<number | null> => {
    try {
      const { count, error } = await supabaseAdmin
        .from("listings")
        .select("*", { count: "exact", head: true })
        .eq("is_active", true)
        .gte("last_seen_at", sinceIso);

      if (error) {
        console.error("[admin-freshness] listings observed count failed:", error.message);

        return null;
      }

      return count ?? 0;
    } catch (error) {
      console.error("[admin-freshness] listings observed count threw:", error);

      return null;
    }
  };

  const [today, last7Days, last30Days] = await Promise.all([run(todayStart), run(sevenDaysAgo), run(thirtyDaysAgo)]);

  return { today, last7Days, last30Days };
}

export function buildDeepSeekBreakdown(rows: UsageEventRow[]): DeepSeekOperationBreakdownEntry[] {
  const byOperation = new Map<string, { calls: number; inputTokens: number; outputTokens: number }>();

  for (const row of rows) {
    if (row.service !== "deepseek") continue;

    const entry = byOperation.get(row.operation) ?? { calls: 0, inputTokens: 0, outputTokens: 0 };
    const eventCount = row.event_count ?? 1;

    entry.calls += eventCount;
    entry.inputTokens += (row.input_units ?? 0) * eventCount;
    entry.outputTokens += (row.output_units ?? 0) * eventCount;
    byOperation.set(row.operation, entry);
  }

  return Array.from(byOperation.entries())
    .map(([operation, entry]) => ({
      operation,
      calls: entry.calls,
      inputTokens: entry.inputTokens,
      outputTokens: entry.outputTokens,
      estimatedCostUsd: estimateDeepSeekCostUsd(entry.inputTokens, entry.outputTokens),
    }))
    .sort((a, b) => b.calls - a.calls);
}

/** Retailer fetches are now a REAL per-day series (task Part E section 1 fix) — every retailer_fetch usage event carries its own occurred_at, same as deepseek/tavily. */
export function buildDailySeries(rows: UsageEventRow[], now: Date): AdminFreshnessUsageSection["dailySeries"] {
  const days: Array<{ date: string; deepseekCalls: number; tavilyCalls: number; retailerFetches: number }> = [];
  const byDate = new Map<string, { deepseekCalls: number; tavilyCalls: number; retailerFetches: number }>();

  for (const row of rows) {
    const date = row.occurred_at.slice(0, 10);
    const entry = byDate.get(date) ?? { deepseekCalls: 0, tavilyCalls: 0, retailerFetches: 0 };
    const eventCount = row.event_count ?? 1;

    if (row.service === "deepseek") entry.deepseekCalls += eventCount;
    if (row.service === "tavily") entry.tavilyCalls += eventCount;
    if (row.service === "retailer_fetch") entry.retailerFetches += eventCount;
    byDate.set(date, entry);
  }

  for (let i = 29; i >= 0; i -= 1) {
    const day = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
    const date = day.toISOString().slice(0, 10);
    const entry = byDate.get(date) ?? { deepseekCalls: 0, tavilyCalls: 0, retailerFetches: 0 };

    days.push({ date, deepseekCalls: entry.deepseekCalls, tavilyCalls: entry.tavilyCalls, retailerFetches: entry.retailerFetches });
  }

  return days;
}

async function loadUsageSection(now: Date): Promise<AdminFreshnessUsageSection> {
  // These two are always available (existing discovered_pages/listings
  // columns, no 0028 dependency) — fetched regardless of whether the
  // usage-event ledger itself is available, so "retailer targets checked"
  // and "listings observed" never disappear just because retailer-fetch
  // usage logging isn't enabled yet.
  const [targetsCheckedCounts, listingsObservedCounts] = await Promise.all([
    loadRetailerTargetsCheckedCounts(now),
    loadListingsObservedCounts(now),
  ]);

  const thirtyDaysAgoIso = isoAgo(now, 30 * 24 * 60 * 60 * 1000);
  const eventsResult = await loadUsageEventsSince(thirtyDaysAgoIso);

  if (eventsResult.status !== "ok") {
    return {
      availability: eventsResult.status,
      today: { ...emptyPeriodTotals(), retailerTargetsChecked: toMetric(targetsCheckedCounts.today), listingsObserved: toMetric(listingsObservedCounts.today) },
      last7Days: {
        ...emptyPeriodTotals(),
        retailerTargetsChecked: toMetric(targetsCheckedCounts.last7Days),
        listingsObserved: toMetric(listingsObservedCounts.last7Days),
      },
      last30Days: {
        ...emptyPeriodTotals(),
        retailerTargetsChecked: toMetric(targetsCheckedCounts.last30Days),
        listingsObserved: toMetric(listingsObservedCounts.last30Days),
      },
      deepSeekByOperation: [],
      dailySeries: [],
    };
  }

  const rows = eventsResult.value;
  const todayStartMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const sevenDaysAgoMs = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgoMs = now.getTime() - 30 * 24 * 60 * 60 * 1000;

  return {
    availability: "ok",
    today: aggregatePeriod(rows, todayStartMs, targetsCheckedCounts.today, listingsObservedCounts.today),
    last7Days: aggregatePeriod(rows, sevenDaysAgoMs, targetsCheckedCounts.last7Days, listingsObservedCounts.last7Days),
    last30Days: aggregatePeriod(rows, thirtyDaysAgoMs, targetsCheckedCounts.last30Days, listingsObservedCounts.last30Days),
    deepSeekByOperation: buildDeepSeekBreakdown(rows),
    dailySeries: buildDailySeries(rows, now),
  };
}

/** Apify month-to-date calls/spend vs the monthly budget — one ledger query, same logic as the budget guard itself. */
export async function loadApifySection(now: Date): Promise<AdminFreshnessApifySection> {
  const decision = await checkApifyBudget({ now, config: loadApifyBudgetConfig(), loadRows: loadApifyUsageEventsSince });

  if (decision.allowed === false && decision.reason === "apify_budget_check_unavailable") {
    return { status: "unavailable" };
  }

  return {
    status: "ok",
    callsThisMonth: decision.calls,
    spentUsd: decision.spentUsd,
    budgetUsd: decision.budgetUsd,
    remainingUsd: decision.remainingUsd,
    blocked: !decision.allowed,
  };
}

function toMetric(value: number | null): MetricValue {
  return value === null ? { status: "error" } : { status: "ok", value };
}

// -----------------------------------------------------------------------------
// Scaling health (task section 14) — read-only, existing columns only.
// -----------------------------------------------------------------------------

async function loadScalingHealth(now: Date, freshnessRows: AdminFreshnessListingRow[]): Promise<AdminProductFreshnessPageData["scalingHealth"]> {
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const cutoff72h = isoAgo(now, STALE_MS);

  const [oldestUnchecked, checkedTodayCount, staleSourceRows] = await Promise.all([
    (async () => {
      try {
        const { data, error } = await supabaseAdmin
          .from("discovered_pages")
          .select("url, first_discovered_at, data_source:data_sources ( name )")
          .is("last_checked_at", null)
          .order("first_discovered_at", { ascending: true })
          .limit(1)
          .maybeSingle();

        if (error || !data) {
          return null;
        }

        const row = data as unknown as { url: string; first_discovered_at: string; data_source: { name: string } | null };

        return { url: row.url, sourceName: row.data_source?.name ?? "Unknown", ageMs: now.getTime() - new Date(row.first_discovered_at).getTime() };
      } catch (error) {
        console.error("[admin-freshness] oldest-unchecked query threw:", error);

        return null;
      }
    })(),
    toCountMetric(() => supabaseAdmin.from("discovered_pages").select("*", { count: "exact", head: true }).gte("last_checked_at", todayStart), "watch-targets-checked-today"),
    (async () => {
      try {
        const { data, error } = await supabaseAdmin.from("discovered_pages").select("data_source_id").or(`last_checked_at.is.null,last_checked_at.lt.${cutoff72h}`).limit(5000);

        if (error) {
          console.error("[admin-freshness] stale-sources query failed:", error.message);

          return null;
        }

        return new Set(((data ?? []) as Array<{ data_source_id: string }>).map((row) => row.data_source_id)).size;
      } catch (error) {
        console.error("[admin-freshness] stale-sources query threw:", error);

        return null;
      }
    })(),
  ]);

  const knownAges = freshnessRows.map((row) => row.ageMs).filter((ageMs): ageMs is number => ageMs !== null).sort((a, b) => a - b);
  const medianAgeMs = knownAges.length === 0 ? null : knownAges[Math.floor(knownAges.length / 2)];

  return {
    oldestUncheckedRetailerTarget: oldestUnchecked,
    medianListingFreshnessAgeMs: medianAgeMs,
    retailersWithStaleTargets: staleSourceRows === null ? { status: "error" } : { status: "ok", value: staleSourceRows },
    watchTargetsCheckedToday: checkedTodayCount,
  };
}

// -----------------------------------------------------------------------------
// Entry point
// -----------------------------------------------------------------------------

export async function getAdminProductFreshnessPageData(filters: AdminFreshnessFilters, now: Date = new Date()): Promise<AdminProductFreshnessPageData> {
  const [kpis, listings, availableMarketplaces, usage, apify] = await Promise.all([
    loadFreshnessKpis(now),
    getAdminFreshnessListingsPage(filters, now),
    loadAvailableMarketplaces(),
    loadUsageSection(now),
    loadApifySection(now),
  ]);

  const listingRows = listings.status === "ok" ? listings.rows : [];
  const scalingHealth = await loadScalingHealth(now, listingRows);

  const manualRefreshCount = kpis.manualRefreshRequired.status === "ok" ? kpis.manualRefreshRequired.value : 0;
  const veryStaleCount = kpis.veryStale.status === "ok" ? kpis.veryStale.value : 0;
  const retailerTargetsNotCheckedIn24h =
    scalingHealth.retailersWithStaleTargets.status === "ok" ? scalingHealth.retailersWithStaleTargets.value : null;

  const deepSeekToday = usage.availability === "ok" && usage.today.deepseekCalls.status === "ok" ? usage.today.deepseekCalls.value : null;
  const deepSeekPrevious7DayAverage =
    usage.availability === "ok" && usage.last7Days.deepseekCalls.status === "ok" ? usage.last7Days.deepseekCalls.value / 7 : null;

  const alerts = buildFreshnessAlerts({
    veryStaleCount,
    neverCheckedNotCheckedIn24hCount: 0,
    manualRefreshRequiredCount: manualRefreshCount,
    retailerTargetsNotCheckedIn24h,
    deepSeekCallsToday: deepSeekToday,
    deepSeekCallsPrevious7DayAverage: deepSeekPrevious7DayAverage,
  });

  return { kpis, listings, availableMarketplaces, usage, apify, alerts, scalingHealth };
}

export { COST_VS_ROUTINE_CHECK_EXPLANATIONS, formatEstimatedCostUsd };
