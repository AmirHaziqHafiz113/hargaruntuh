/**
 * Real monitoring-readiness check (task item 5) — layers a DB-aware
 * "are there actually eligible pages to check" question on top of
 * configuration.ts's existing PURE `checkWebCrawlSourceReadiness`
 * (source_type + configuration.version/rootUrl/hostname validity only).
 *
 * Never performs an external fetch merely to check readiness — only a
 * `discovered_pages` count, already-persisted local state from a prior
 * "Discover Site" run.
 *
 * Four states collapse to three concrete outcomes here: a validly
 * configured source is either `no_products_discovered` (Discover Site
 * has not yet found any `page_type: 'product'` rows — "configured" in the
 * task's own vocabulary, refined) or `ready` (at least one exists).
 * `invalid_configuration` covers both "not a web-crawl source" and "a
 * web-crawl source with a malformed configuration.version/rootUrl/hostname" —
 * collapsed into one value since both mean the same thing to a caller:
 * "cannot run this at all," and neither is actionable by re-checking
 * eligible pages.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import type { WebCrawlSourceConfigurationV1 } from "@/operations/retailers/types";

import { checkWebCrawlSourceReadiness } from "./configuration";

export type WebCrawlMonitoringReadinessStatus = "invalid_configuration" | "no_products_discovered" | "ready";

export type WebCrawlMonitoringReadiness =
  | { status: "ready"; configuration: WebCrawlSourceConfigurationV1 }
  | { status: "no_products_discovered"; configuration: WebCrawlSourceConfigurationV1 }
  | { status: "invalid_configuration" };

/** True whenever at least one `page_type: 'product', discovery_status: 'discovered'` row exists for this source — never an external fetch, just a local count. */
async function hasEligibleProductPages(dataSourceId: string): Promise<boolean> {
  try {
    const { count, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("id", { count: "exact", head: true })
      .eq("data_source_id", dataSourceId)
      .eq("page_type", "product")
      .eq("discovery_status", "discovered");

    if (error) {
      console.error("[web-crawl] eligible-pages check failed:", error.message);

      return false;
    }

    return (count ?? 0) > 0;
  } catch (error) {
    console.error("[web-crawl] eligible-pages check threw:", error);

    return false;
  }
}

export async function checkWebCrawlMonitoringReadiness(
  sourceType: string,
  configuration: unknown,
  dataSourceId: string
): Promise<WebCrawlMonitoringReadiness> {
  const configCheck = checkWebCrawlSourceReadiness(sourceType, configuration);

  if (!configCheck.ready) {
    return { status: "invalid_configuration" };
  }

  const eligible = await hasEligibleProductPages(dataSourceId);

  return eligible
    ? { status: "ready", configuration: configCheck.configuration }
    : { status: "no_products_discovered", configuration: configCheck.configuration };
}
