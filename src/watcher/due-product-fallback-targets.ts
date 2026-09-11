/**
 * Generic Website Retailer discovery, Tier 3 (task Part A) — which
 * ROTATING individual `page_type='product'` pages, across every active
 * web-crawl retailer, are due for a direct product-detail check right now.
 * Server-only.
 *
 * Deliberately a SEPARATE query/module from due-watch-targets.ts (Tier
 * 1+2): a raw product-detail page has no links to diff via
 * checkDealWatchPage's hub logic — it needs its own direct inspect-and-
 * verify pass (see run-due-product-fallback-targets.ts). Mirrors
 * loadDueWatchTargets's own shape/defensive-skip behavior exactly, so this
 * file introduces no new query pattern.
 *
 * Due means, at the database level:
 *   - `discovered_pages.page_type = 'product'`
 *   - `discovered_pages.discovery_status = 'discovered'`
 *   - `data_sources.is_active = true`
 *   - `data_sources.source_type = 'web-crawl'`
 *   - `last_checked_at IS NULL` (never checked) OR older than
 *     WATCH_PAGE_MIN_INTERVAL_SECONDS (config.ts) — the SAME cadence
 *     floor Tier 1/2 hub checks use; Tier 3's own PER-TICK cap
 *     (MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK) is what actually bounds
 *     "not thousands of products every minute," not a slower interval.
 * ordered oldest-checked-first (`last_checked_at` ascending, nulls first)
 * — this IS the "rotate fairly over time" guarantee (task Part A section
 * 2, Tier 3): every product page in the pool eventually reaches the front
 * of this ordering, and one retailer's own pool competing for the SAME
 * scarce per-tick slots never starves another retailer's, since the query
 * spans every active web-crawl source at once, oldest-due first,
 * regardless of which source a row belongs to.
 */

import "server-only";

import { checkWebCrawlSourceReadiness } from "@/ingestion/adapters/web-crawl/configuration";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { WATCH_PAGE_MIN_INTERVAL_SECONDS } from "./config";
import type { DealWatchRetailerContext, WatchTarget } from "./types";

export interface DueProductFallbackTarget {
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
      console.error("[watcher] loadMarketplacesByIds (product fallback) failed:", error.message);

      return map;
    }

    for (const row of (data ?? []) as MarketplaceRow[]) {
      map.set(row.id, row);
    }

    return map;
  } catch (error) {
    console.error("[watcher] loadMarketplacesByIds (product fallback) threw:", error);

    return map;
  }
}

/** `limit` bounds the QUERY itself — see MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK's own doc (config.ts) for why this stays small and separate from the Tier 1/2 hub cap. */
export async function loadDueProductFallbackTargets(now: Date, limit: number): Promise<DueProductFallbackTarget[]> {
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
      .eq("page_type", "product")
      .eq("discovery_status", "discovered")
      .eq("data_source.is_active", true)
      .eq("data_source.source_type", WEB_CRAWL_SOURCE_TYPE)
      .or(`last_checked_at.is.null,last_checked_at.lt.${cutoffIso}`)
      .order("last_checked_at", { ascending: true, nullsFirst: true })
      .limit(limit);

    if (error) {
      console.error("[watcher] loadDueProductFallbackTargets failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as unknown as RawDueRow[];
    const marketplaceIds = Array.from(
      new Set(rows.map((row) => row.data_source?.marketplace_id).filter((id): id is string => typeof id === "string"))
    );
    const marketplaces = await loadMarketplacesByIds(marketplaceIds);

    const result: DueProductFallbackTarget[] = [];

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
    console.error("[watcher] loadDueProductFallbackTargets threw:", error);

    return [];
  }
}
