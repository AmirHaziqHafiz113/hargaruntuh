/**
 * Server-only admin reads for /admin/sources/[id]/discovery. Read-only: no
 * mutations here — see discovery-actions.ts for the one write ("Discover
 * Site").
 */

import "server-only";

import { getDiscoveredPages } from "@/ingestion/adapters/web-crawl/discovery/repository";
import { isWithinSourceScope } from "@/ingestion/adapters/web-crawl/discovery/url";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import type { AdminDiscoveredPagesResult, AdminDiscoverySourceResult } from "./discovery-types";

interface RawSourceRow {
  id: string;
  name: string;
  source_type: string;
  configuration: unknown;
}

/**
 * Loads the source's name + parsed rootUrl for the discovery page's
 * header. A source that exists but is NOT `web-crawl` is reported as
 * `not_found` here — this page has nothing to show for any other source
 * type, the same "wrong kind of resource, treat it like it doesn't exist
 * for this page" convention Next's own `notFound()` is built for.
 */
export async function getAdminDiscoverySource(sourceId: string): Promise<AdminDiscoverySourceResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, name, source_type, configuration")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[admin-discovery] source lookup failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    const row = data as RawSourceRow;

    if (row.source_type !== WEB_CRAWL_SOURCE_TYPE) {
      return { status: "not_found" };
    }

    const configuration = parseWebCrawlConfiguration(row.configuration);

    return { status: "ok", source: { sourceId: row.id, name: row.name, rootUrl: configuration?.rootUrl ?? null } };
  } catch (error) {
    console.error("[admin-discovery] source lookup threw:", error);

    return { status: "error" };
  }
}

export interface WebCrawlSourceOption {
  sourceId: string;
  name: string;
}

/**
 * Active `web-crawl` sources whose configured hostname is in scope for
 * `hostname` — used by the Watch Diagnostic's "Add to Watcher" (task item 7)
 * to offer only sources a given URL could actually belong to, without
 * requiring the admin to already know the source's internal id. Reuses the
 * same isWithinSourceScope every discovery/registration write path already
 * uses, never a second hostname-matching rule.
 */
export async function listWebCrawlSourcesForHostname(hostname: string): Promise<WebCrawlSourceOption[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, name, configuration")
      .eq("source_type", WEB_CRAWL_SOURCE_TYPE)
      .eq("is_active", true);

    if (error) {
      console.error("[admin-discovery] web-crawl source list failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as Array<{ id: string; name: string; configuration: unknown }>;
    const matches: WebCrawlSourceOption[] = [];

    for (const row of rows) {
      const configuration = parseWebCrawlConfiguration(row.configuration);

      if (configuration && isWithinSourceScope(hostname, configuration.hostname)) {
        matches.push({ sourceId: row.id, name: row.name });
      }
    }

    return matches;
  } catch (error) {
    console.error("[admin-discovery] web-crawl source list threw:", error);

    return [];
  }
}

/** Paginated discovered-page inventory for one source — delegates to the repository's own paginated read (src/ingestion/adapters/web-crawl/discovery/repository.ts), mapped to this page's view model. */
export async function getAdminDiscoveredPagesPage(
  sourceId: string,
  page: number,
  pageSize: number
): Promise<AdminDiscoveredPagesResult> {
  const result = await getDiscoveredPages({ dataSourceId: sourceId, page, pageSize });

  if (result.status === "error") {
    return { status: "error" };
  }

  const totalPages = Math.max(1, Math.ceil(result.total / pageSize));
  const safePage = Math.min(Math.max(page, 1), totalPages);

  return {
    status: "ok",
    pages: result.pages.map((row) => ({
      id: row.id,
      url: row.url,
      pageType: row.pageType,
      confidence: row.pageTypeConfidence,
      discoveryMethod: row.discoveryMethod,
      discoveryStatus: row.discoveryStatus,
      robotsAllowed: row.robotsAllowed,
      lastDiscoveredAt: row.lastDiscoveredAt,
      lastCheckedAt: row.lastCheckedAt,
      lastChangedAt: row.watchLastChangedAt,
    })),
    page: safePage,
    pageSize,
    total: result.total,
    totalPages,
  };
}
