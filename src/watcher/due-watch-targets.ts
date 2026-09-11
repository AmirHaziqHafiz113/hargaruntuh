/**
 * The scheduler's due-watch-target query (task item 3): which watch pages,
 * across EVERY active web-crawl retailer, are due for a check right now.
 * Server-only.
 *
 * Due means, at the database level:
 *   - `discovered_pages.page_type IN WATCHABLE_HUB_PAGE_TYPES` (generic
 *     Website Retailer discovery, Part A: `'sale'` — Tier 1, a confirmed
 *     deal/promo hub, unchanged — OR `'category'` — Tier 2, a catalog page
 *     that has demonstrated real product links. Both page types are
 *     processed through the EXACT SAME downstream pipeline below
 *     (checkDealWatchPage -> processOneWatchTarget): that pipeline already
 *     only cares about "does this page's product-card links change over
 *     time," never the literal page_type string, so widening this ONE
 *     predicate is the entire Tier 2 integration — no new watcher code
 *     path. A 'category' page that turns out NOT to actually contain
 *     usable product signals is caught by the EXISTING
 *     assessDealWatchTarget gate inside checkDealWatchPage on its very
 *     first check and flipped to `page_type = 'other'`
 *     (markDiscoveredPageNotWatchable) — the "a page must demonstrate real
 *     product links before it counts as a target" requirement is already
 *     enforced by that pre-existing gate, not reimplemented here.)
 *   - `discovered_pages.discovery_status = 'discovered'` ("valid URL" —
 *     never `blocked` (robots-disallowed) or `error`)
 *   - `data_sources.is_active = true`
 *   - `data_sources.source_type = 'web-crawl'`
 *   - `last_checked_at IS NULL` (never checked) OR older than
 *     WATCH_PAGE_MIN_INTERVAL_SECONDS (config.ts)
 * ordered oldest-due-first (`last_checked_at` ascending, nulls first — a
 * page that has never been checked is always at least as due as one that
 * was checked a moment ago).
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

import { WATCH_PAGE_MIN_INTERVAL_SECONDS } from "./config";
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
 * `limit` bounds the QUERY itself, not just downstream processing — same
 * "never an unbounded scan" posture as every other scheduler candidate
 * query in this codebase (e.g. src/operations/scheduler/run-due-sources.ts's
 * CANDIDATE_FETCH_LIMIT). The scheduler pass calling this
 * (run-due-deal-watch-pages.ts) already caps its own PROCESSING at
 * MAX_WATCH_PAGES_PER_TICK; `limit` here is deliberately allowed to be
 * exactly that same number — unlike the recurring-source due query, no
 * further JS-side eligibility narrowing normally removes rows (the
 * marketplace/config skip below should be rare), so a wider candidate
 * window is not needed to avoid starving a genuinely-due target.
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
      .eq("discovery_status", "discovered")
      .eq("data_source.is_active", true)
      .eq("data_source.source_type", WEB_CRAWL_SOURCE_TYPE)
      .or(`last_checked_at.is.null,last_checked_at.lt.${cutoffIso}`)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .limit(limit);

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

    return result;
  } catch (error) {
    console.error("[watcher] loadDueWatchTargets threw:", error);

    return [];
  }
}
