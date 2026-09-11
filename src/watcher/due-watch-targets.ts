/**
 * The scheduler's due-watch-target query (task item 3): which watch pages,
 * across EVERY active web-crawl retailer, are due for a check right now.
 * Server-only.
 *
 * -----------------------------------------------------------------------------
 * Production bug fix: SenHeng reached 112 Watch Targets / SenQ reached 47
 * -----------------------------------------------------------------------------
 * The original Tier 2 integration widened this query's `page_type` filter
 * to include `'category'` but never required VALIDATION — every page
 * discovery's own URL-pattern classifier (classify.ts) tags `'category'`
 * (a broad match: `/category/`, `/collections/`, `/shop/`, ...) instantly
 * became a recurring, scheduled watch target the moment discovery ran,
 * with no confirmation step at all. A real retailer's sitemap can easily
 * contain 50-100+ category-shaped URLs, none of which had ever been
 * fetched or confirmed to contain real product links.
 *
 * Fixed by requiring `page_type_confidence = 1` (VALIDATED_PAGE_TYPE_CONFIDENCE)
 * in addition to the page_type check — this is NOT a new concept: `1` is
 * the EXACT SAME value `upsertManualWatchUrl`/`upsertVerifiedWatchTargets`
 * (discovery/repository.ts) already write today for a page an admin
 * manually registered or the AI Retailer Scout + `assessDealWatchTarget`
 * already confirmed contains a real product collection. Raw discovery
 * classification alone (classify.ts) never writes confidence `1` — only
 * `0.7`/`0.8` — so a category/sale page is now a recurring watch target
 * ONLY once it has genuinely been through Scout's (or an admin's) real
 * verification, never merely because a URL happened to match a pattern.
 * No migration: this reuses a column and a value convention that already
 * existed in this codebase before Tier 2 was ever added.
 *
 * Due means, at the database level:
 *   - `discovered_pages.page_type IN WATCHABLE_HUB_PAGE_TYPES` (generic
 *     Website Retailer discovery, Part A: `'sale'` — Tier 1, a confirmed
 *     deal/promo hub — OR `'category'` — Tier 2, a catalog page. Both page
 *     types are processed through the EXACT SAME downstream pipeline below
 *     (checkDealWatchPage -> processOneWatchTarget): that pipeline already
 *     only cares about "does this page's product-card links change over
 *     time," never the literal page_type string, so widening this ONE
 *     predicate is the entire Tier 2 integration — no new watcher code
 *     path.)
 *   - `discovered_pages.page_type_confidence = 1` — VALIDATED only (see
 *     above); a raw, unvalidated candidate never reaches this query.
 *   - `discovered_pages.discovery_status = 'discovered'` ("valid URL" —
 *     never `blocked` (robots-disallowed) or `error`)
 *   - `data_sources.is_active = true`
 *   - `data_sources.source_type = 'web-crawl'`
 *   - `last_checked_at IS NULL` (never checked) OR older than
 *     WATCH_PAGE_MIN_INTERVAL_SECONDS (config.ts)
 * A bounded, due-ordered (`last_checked_at` ascending, nulls first) RAW
 * candidate pool (DUE_TARGET_CANDIDATE_POOL_SIZE rows) is fetched in one
 * query, then `selectFairlyAcrossSources` (fair-source-rotation.ts) applies
 * BOTH the per-retailer active-target cap (MAX_ACTIVE_HUB_TARGETS_PER_SOURCE
 * — task section 3: "keep only strongest useful confirmed hubs, small cap")
 * and round-robin fairness across sources (task section 4: "one retailer
 * cannot monopolize cron") before the final `limit`-bounded result is
 * returned — see that module's own doc for exactly how.
 *
 * A row whose source turns out to be missing a marketplace or an invalid
 * `web-crawl` configuration (both should be rare — a source with a watch
 * target already implies successful onboarding/discovery) is skipped
 * defensively rather than failing the whole pass; every other genuinely
 * due target is still returned.
 *
 * Tier 3 (rotating individual `'product'`-type pages, no hub to diff) is
 * DELIBERATELY NOT included here — a raw product-detail page has no links
 * to diff via checkDealWatchPage's hub logic; it needs its own direct
 * inspect-and-verify pass. See due-product-fallback-targets.ts /
 * run-due-product-fallback-targets.ts, a separate, additive scheduled pass
 * that reuses the same product-detail/filter/verify pipeline without
 * touching this hub-diffing query or its own tuned budgets.
 */

import "server-only";

import { checkWebCrawlSourceReadiness } from "@/ingestion/adapters/web-crawl/configuration";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { DUE_TARGET_CANDIDATE_POOL_SIZE, MAX_ACTIVE_HUB_TARGETS_PER_SOURCE, WATCH_PAGE_MIN_INTERVAL_SECONDS } from "./config";
import { selectFairlyAcrossSources } from "./fair-source-rotation";
import type { DealWatchRetailerContext, WatchTarget } from "./types";

/**
 * Generic Website Retailer discovery, Tier 1 + Tier 2 (task Part A):
 * `'sale'` (a confirmed deal/promo hub) and `'category'` (a catalog page
 * that discovery/watching has kept classified as watchable — see this
 * file's own top doc for why no separate validation step is needed here).
 * Deliberately excludes `'product'` (Tier 3 has its own, separate due
 * query — a single product-detail page is not a hub to diff).
 */
export const WATCHABLE_HUB_PAGE_TYPES = ["sale", "category"] as const;

/** See this file's own "Production bug fix" doc above — the exact, pre-existing "fully verified" marker `upsertManualWatchUrl`/`upsertVerifiedWatchTargets` already write; raw discovery classification never writes this value. */
export const VALIDATED_PAGE_TYPE_CONFIDENCE = 1;

export interface DueWatchTarget {
  context: DealWatchRetailerContext;
  target: WatchTarget;
}

interface RawDueRow {
  id: string;
  url: string;
  normalized_url: string;
  data_source: {
    id: string;
    slug: string;
    name: string;
    is_active: boolean;
    source_type: string;
    configuration: unknown;
    marketplace_id: string | null;
  } | null;
}

interface MarketplaceRow {
  id: string;
  slug: string;
  name: string;
}

async function loadMarketplacesByIds(ids: string[]): Promise<Map<string, MarketplaceRow>> {
  const map = new Map<string, MarketplaceRow>();

  if (ids.length === 0) {
    return map;
  }

  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("id, slug, name").in("id", ids);

    if (error) {
      console.error("[watcher] loadMarketplacesByIds failed:", error.message);

      return map;
    }

    for (const row of (data ?? []) as MarketplaceRow[]) {
      map.set(row.id, row);
    }

    return map;
  } catch (error) {
    console.error("[watcher] loadMarketplacesByIds threw:", error);

    return map;
  }
}

/**
 * `limit` bounds the FINAL, fairness-selected result — the query itself
 * fetches a wider, still-bounded DUE_TARGET_CANDIDATE_POOL_SIZE raw pool
 * (never unbounded) so `selectFairlyAcrossSources` has enough due-ordered
 * candidates across every source to actually apply the per-source cap and
 * round-robin fairly, rather than being starved down to whatever a single
 * `limit`-sized page happened to contain (the exact "never an unbounded
 * scan" posture every other scheduler candidate query in this codebase
 * already uses, e.g. src/operations/scheduler/run-due-sources.ts's
 * CANDIDATE_FETCH_LIMIT — just a wider fixed pool here, not `limit` itself).
 */
export async function loadDueWatchTargets(now: Date, limit: number): Promise<DueWatchTarget[]> {
  if (limit <= 0) {
    return [];
  }

  const cutoffIso = new Date(now.getTime() - WATCH_PAGE_MIN_INTERVAL_SECONDS * 1000).toISOString();

  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select(
        "id, url, normalized_url, data_source:data_sources!inner ( id, slug, name, is_active, source_type, configuration, marketplace_id )"
      )
      .in("page_type", WATCHABLE_HUB_PAGE_TYPES)
      .eq("page_type_confidence", VALIDATED_PAGE_TYPE_CONFIDENCE)
      .eq("discovery_status", "discovered")
      .eq("data_source.is_active", true)
      .eq("data_source.source_type", WEB_CRAWL_SOURCE_TYPE)
      .or(`last_checked_at.is.null,last_checked_at.lt.${cutoffIso}`)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .limit(DUE_TARGET_CANDIDATE_POOL_SIZE);

    if (error) {
      console.error("[watcher] loadDueWatchTargets failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as unknown as RawDueRow[];
    const marketplaceIds = Array.from(
      new Set(rows.map((row) => row.data_source?.marketplace_id).filter((id): id is string => typeof id === "string"))
    );
    const marketplaces = await loadMarketplacesByIds(marketplaceIds);

    const result: DueWatchTarget[] = [];

    for (const row of rows) {
      const source = row.data_source;

      if (!source || !source.marketplace_id) {
        continue;
      }

      const marketplace = marketplaces.get(source.marketplace_id);

      if (!marketplace) {
        continue;
      }

      const readiness = checkWebCrawlSourceReadiness(source.source_type, source.configuration);

      if (!readiness.ready) {
        continue;
      }

      result.push({
        target: { discoveredPageId: row.id, url: row.url, normalizedUrl: row.normalized_url },
        context: {
          dataSourceId: source.id,
          sourceSlug: source.slug,
          hostname: readiness.configuration.hostname,
          marketplaceSlug: marketplace.slug,
          merchantName: marketplace.name,
          externalMerchantId: marketplace.slug,
          retailerName: source.name,
        },
      });
    }

    // Per-retailer cap + round-robin fairness (task section 3/4) — applied
    // to the fully-resolved, still-due-ordered candidate list so a single
    // retailer's larger validated-target pool can never dominate this
    // tick's selection or starve another retailer's.
    return selectFairlyAcrossSources(result, (due) => due.context.dataSourceId, MAX_ACTIVE_HUB_TARGETS_PER_SOURCE, limit);
  } catch (error) {
    console.error("[watcher] loadDueWatchTargets threw:", error);

    return [];
  }
}
