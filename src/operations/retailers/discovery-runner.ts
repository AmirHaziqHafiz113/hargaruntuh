/**
 * runRetailerDiscovery — the Discovery Runner (task item 12). The one
 * database-aware entry point for triggering site discovery: loads a
 * `data_sources` row fresh, confirms it is a `web-crawl` source with valid
 * configuration, and delegates the actual work to the provider-neutral
 * discoverRetailerSite() (src/ingestion/adapters/web-crawl/discovery/discover.ts).
 *
 * Deliberately does NOT import requireAdmin(), FormData, or redirect() —
 * same split as src/operations/imports/run-source.ts: the caller
 * (src/lib/admin/retailers/discovery-actions.ts today) owns authentication
 * and presentation, this module owns resolution + execution only, so it
 * stays callable unmodified from a future scheduled trigger (Phase 4)
 * without dragging admin/session concerns into it.
 *
 * Manually triggered ONLY — this is never reached by the scheduler
 * (src/operations/scheduler/*), and `web-crawl` remains unregistered in
 * src/ingestion/registry.ts, so nothing here makes this source runnable as
 * an ingestion adapter either.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { discoverRetailerSite } from "@/ingestion/adapters/web-crawl/discovery/discover";
import type { DiscoverRetailerSiteResult } from "@/ingestion/adapters/web-crawl/discovery/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "./types";

export interface RunRetailerDiscoveryOptions {
  /**
   * Caller-supplied ceiling on this run's own outbound HTTP requests,
   * overriding DEFAULT_DISCOVERY_LIMITS.maxRequestsPerRun (40) — used by
   * scanRetailerForDeals (scan.ts) to give discovery only its share of the
   * shared RetailerScanBudget (scan-budget.ts), so discovery can never
   * claim the entire shared budget and leave nothing for Scout + watch
   * registration afterward. Omitted means the existing default behavior,
   * unchanged for every other caller (e.g. a future standalone "Discover
   * Site" action).
   */
  maxRequestsPerRun?: number;
}

export type RunRetailerDiscoveryResult =
  | { status: "ok"; result: DiscoverRetailerSiteResult }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "error" };

interface SourceRow {
  id: string;
  source_type: string;
  configuration: unknown;
}

async function loadSource(sourceId: string): Promise<SourceRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, source_type, configuration")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[discovery-runner] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[discovery-runner] source lookup threw:", error);

    return null;
  }
}

/**
 * A run-level failure — as opposed to individual blocked/rejected
 * candidate URLs within an otherwise-working run — is exactly the shape
 * discoverRetailerSite() returns when it bailed out early (today: only
 * when robots.txt itself could not be confirmed). Recording ONE
 * operational event for this, never one per bad URL, is what keeps
 * monitoring noise-free (task item 16) — the cooldown in
 * src/operations/monitoring/dedup-policy.ts is the second layer against
 * repeated admin clicks producing repeated events.
 */
function isRunLevelFailure(result: DiscoverRetailerSiteResult): boolean {
  return (
    result.pagesDiscovered === 0 &&
    result.pagesInserted === 0 &&
    result.pagesUpdated === 0 &&
    result.errors.some((issue) => issue.stage === "robots")
  );
}

export async function runRetailerDiscovery(
  sourceId: string,
  options?: RunRetailerDiscoveryOptions
): Promise<RunRetailerDiscoveryResult> {
  const source = await loadSource(sourceId);

  if (!source) {
    return { status: "not_found" };
  }

  if (source.source_type !== WEB_CRAWL_SOURCE_TYPE) {
    return { status: "not_web_crawl" };
  }

  const configuration = parseWebCrawlConfiguration(source.configuration);

  if (!configuration) {
    return { status: "invalid_configuration" };
  }

  const target = { dataSourceId: source.id, rootUrl: configuration.rootUrl, hostname: configuration.hostname };

  // Only pass an explicit `limits` override when the caller actually gave
  // one — preserves discoverRetailerSite's own default-parameter behavior
  // (and every existing caller's expectations) when no shared budget is in
  // play.
  const result =
    options?.maxRequestsPerRun !== undefined
      ? await discoverRetailerSite(target, { ...DEFAULT_DISCOVERY_LIMITS, maxRequestsPerRun: Math.max(0, options.maxRequestsPerRun) })
      : await discoverRetailerSite(target);

  if (isRunLevelFailure(result)) {
    await recordOperationalEvent({
      eventType: "retailer_discovery_failed",
      sourceId: source.id,
      summary: `Site discovery failed: ${result.errors[0]?.message ?? "unknown reason"}`,
    });
  }

  return { status: "ok", result };
}
