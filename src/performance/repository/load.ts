/**
 * The ONLY database access of Stage 13. Read-only, bounded, database-only (no provider call of any kind). Every query
 * carries a hard LIMIT or is a head-count; nothing scans a table in JavaScript. Optional columns fall back safely when a
 * migration (0027 click columns, 0034 marketing columns) is not applied.
 *
 * Roughly 14 metered requests per page view (admin on-demand), none from the scheduler.
 */

import "server-only";

import { loadSelectionsSince } from "@/discovery/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { LIMITS } from "../policies/thresholds";
import type { ClickRow, DealRow, ListingRow, PerformanceInput, PostRow, RunRow, SelectionRow } from "../types";

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number => Number(value);

const CLICK_COLUMNS_FULL = "id, listing_id, deal_id, product_id, marketplace_id, campaign, source, placement, clicked_at";
const CLICK_COLUMNS_BASE = "id, listing_id, deal_id, marketplace_id, campaign, placement, clicked_at";
const POST_COLUMNS_BASE = "id, deal_id, product_id, platform, status, campaign_id, created_at, published_at, scheduled_at, generation_source";

function toClick(row: Row): ClickRow {
  return { id: num(row.id), listingId: String(row.listing_id), dealId: str(row.deal_id), productId: str(row.product_id), marketplaceId: String(row.marketplace_id), campaign: str(row.campaign), source: str(row.source), placement: str(row.placement), clickedAt: String(row.clicked_at) };
}

function toPost(row: Row): PostRow {
  return {
    id: String(row.id),
    dealId: str(row.deal_id),
    productId: str(row.product_id),
    platform: String(row.platform),
    status: String(row.status),
    campaignId: str(row.campaign_id),
    createdAt: String(row.created_at),
    publishedAt: str(row.published_at),
    scheduledAt: str(row.scheduled_at),
    generationSource: String(row.generation_source ?? "manual"),
    angle: str(row.marketing_angle),
    variant: str(row.marketing_variant),
    marketingScore: row.marketing_score === null || row.marketing_score === undefined ? null : num(row.marketing_score),
  };
}

async function countClicks(from: string | null, to: string | null): Promise<number | null> {
  let query = supabaseAdmin.from("affiliate_clicks").select("id", { count: "exact", head: true });

  if (from) query = query.gte("clicked_at", from);
  if (to) query = query.lt("clicked_at", to);

  const { count, error } = await query;

  return error ? null : (count ?? 0);
}

const unique = <T,>(values: Array<T | null | undefined>): T[] => [...new Set(values.filter((value): value is T => value !== null && value !== undefined))];

export async function loadPerformanceInput(now: Date): Promise<PerformanceInput | null> {
  try {
    const iso = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();
    const warnings: string[] = [];
    const capabilities = { marketingColumns: true, productOnClicks: true };
    const since90 = iso(90);

    // 1. Clicks (bounded sample) + exact window totals + posts + runs + funnel counts + selections, all independent.
    const [clickResult, c7, p7, c30, p30, c90, postResult, runResult, listingsIngested, dealsActive, selections] = await Promise.all([
      supabaseAdmin.from("affiliate_clicks").select(CLICK_COLUMNS_FULL).gte("clicked_at", since90).order("clicked_at", { ascending: false }).limit(LIMITS.CLICK_ROWS),
      countClicks(iso(7), null),
      countClicks(iso(14), iso(7)),
      countClicks(iso(30), null),
      countClicks(iso(60), iso(30)),
      countClicks(since90, null),
      supabaseAdmin.from("social_posts").select(`${POST_COLUMNS_BASE}, marketing_angle, marketing_variant, marketing_score`).gte("created_at", since90).order("created_at", { ascending: false }).limit(LIMITS.POST_ROWS),
      supabaseAdmin
        .from("import_runs")
        .select("id, started_at, items_received, items_processed, trigger:metadata->>trigger, verified:metadata->apifyShopeeVerification->>verified, source:data_sources ( slug )")
        .gte("started_at", iso(30))
        .order("started_at", { ascending: false })
        .limit(LIMITS.RUN_ROWS),
      supabaseAdmin.from("listings").select("id", { count: "exact", head: true }).gte("first_seen_at", iso(30)),
      supabaseAdmin.from("deals").select("id", { count: "exact", head: true }).eq("status", "active").gte("detected_at", iso(30)),
      loadSelectionsSince(now),
    ]);

    let clickData: { data: unknown; error: unknown } = clickResult;

    if (clickResult.error) {
      capabilities.productOnClicks = false;
      warnings.push("affiliate_clicks product/source columns unavailable — using the base columns.");
      clickData = await supabaseAdmin.from("affiliate_clicks").select(CLICK_COLUMNS_BASE).gte("clicked_at", since90).order("clicked_at", { ascending: false }).limit(LIMITS.CLICK_ROWS);
    }

    if (clickData.error) return null;

    let postData: { data: unknown; error: unknown } = postResult;

    if (postResult.error) {
      capabilities.marketingColumns = false;
      warnings.push("social_posts marketing columns unavailable (migration 0034) — angle/variant analysis disabled.");
      postData = await supabaseAdmin.from("social_posts").select(POST_COLUMNS_BASE).gte("created_at", since90).order("created_at", { ascending: false }).limit(LIMITS.POST_ROWS);
    }

    if (postData.error) return null;

    const clicks = ((clickData.data ?? []) as unknown as Row[]).map(toClick);
    const posts = ((postData.data ?? []) as unknown as Row[]).map(toPost);

    let runRows: Row[] = [];

    if (runResult.error) {
      warnings.push("import_runs funnel query failed — discovery/verification stages unavailable.");
    } else {
      runRows = (runResult.data ?? []) as unknown as Row[];
    }

    // 2. Deals referenced by clicks / posts, then the listings those deals + clicks point at (bounded lookups).
    const clickCounts = new Map<string, number>();

    for (const click of clicks) clickCounts.set(click.listingId, (clickCounts.get(click.listingId) ?? 0) + 1);

    const dealIds = unique([...clicks.map((click) => click.dealId), ...posts.map((post) => post.dealId)]).slice(0, LIMITS.DEAL_LOOKUP);
    const dealsResult = dealIds.length > 0 ? await supabaseAdmin.from("deals").select("id, status, listing_id, detected_at").in("id", dealIds) : { data: [], error: null };
    const deals = new Map<string, DealRow>();

    if (dealsResult.error) warnings.push("deals lookup failed — deal attribution unavailable.");
    else for (const row of (dealsResult.data ?? []) as unknown as Row[]) deals.set(String(row.id), { id: String(row.id), status: String(row.status), listingId: String(row.listing_id), detectedAt: String(row.detected_at) });

    const topListings = [...clickCounts.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const listingIds = unique([...[...deals.values()].map((deal) => deal.listingId), ...topListings]).slice(0, LIMITS.LISTING_LOOKUP);
    const listingResult =
      listingIds.length > 0
        ? await supabaseAdmin
            .from("listings")
            .select("id, product_id, is_active, marketplace:marketplaces ( id, name ), merchant:merchants ( name ), product:products ( id, name, slug, category:categories ( name ) )")
            .in("id", listingIds)
        : { data: [], error: null };
    const listings = new Map<string, ListingRow>();

    if (listingResult.error) warnings.push("listings lookup failed — product/merchant attribution unavailable.");
    else {
      for (const row of (listingResult.data ?? []) as unknown as Row[]) {
        const marketplace = row.marketplace as { id?: string; name?: string } | null;
        const product = row.product as { id?: string; name?: string; slug?: string | null; category?: { name?: string } | null } | null;

        if (!marketplace || !product) continue;

        listings.set(String(row.id), {
          id: String(row.id),
          productId: String(row.product_id),
          productName: String(product.name ?? ""),
          productSlug: product.slug ?? null,
          category: product.category?.name ?? null,
          marketplaceId: String(marketplace.id),
          marketplaceName: String(marketplace.name ?? ""),
          merchantName: (row.merchant as { name?: string } | null)?.name ?? null,
          isActive: row.is_active !== false,
        });
      }
    }

    const listingsNotLoaded = new Set(topListings.filter((id) => !listings.has(id) && !listingResult.error && !listingIds.includes(id)));

    const selectionRows: SelectionRow[] = (selections ?? [])
      .filter((selection) => selection.status === "consumed" && selection.outcome)
      .map((selection) => ({ id: selection.id, targetId: selection.targetId, keyword: selection.keyword, category: selection.category, importRunId: selection.importRunId, consumedAt: selection.consumedAt, listingIds: selection.outcome!.listingIds.slice(0, 200) }));

    if (selections === null) warnings.push("discovery selections unavailable — discovery attribution disabled.");

    const runs: RunRow[] = runRows.map((row) => ({
      id: String(row.id),
      startedAt: String(row.started_at),
      dataSource: (row.source as { slug?: string } | null)?.slug ?? null,
      trigger: str(row.trigger),
      itemsReceived: num(row.items_received ?? 0),
      itemsProcessed: num(row.items_processed ?? 0),
      verified: row.verified === null || row.verified === undefined || !Number.isFinite(Number(row.verified)) ? null : Number(row.verified),
    }));

    const runSource = new Map(runs.map((run) => [run.id, run.dataSource]));

    for (const selectionRow of selectionRows) selectionRow.dataSource = selectionRow.importRunId ? (runSource.get(selectionRow.importRunId) ?? null) : null;

    const exact = [c7, p7, c30, p30, c90];

    return {
      now,
      clicks,
      clicksTruncated: clicks.length >= LIMITS.CLICK_ROWS,
      windowCounts: exact.every((value) => value !== null) ? { c7: c7!, p7: p7!, c30: c30!, p30: p30!, c90: c90! } : null,
      posts,
      postsTruncated: posts.length >= LIMITS.POST_ROWS,
      deals,
      listings,
      listingsNotLoaded,
      selections: selectionRows,
      runs,
      funnelCounts: { listingsIngested: listingsIngested.error ? null : (listingsIngested.count ?? 0), dealsActive: dealsActive.error ? null : (dealsActive.count ?? 0) },
      capabilities,
      loadWarnings: warnings,
    };
  } catch {
    return null;
  }
}
