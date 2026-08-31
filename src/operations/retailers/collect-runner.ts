/**
 * requestProductCollection — the DB-aware entry point for the Website
 * "Collect Products" admin action.
 *
 * Production issue this fixes: this function used to run the FULL retailer
 * collection here, synchronously (a preview pass for stats, then the real
 * ingestion pass) — up to 50 external page fetches, taking minutes, inside
 * the admin's own HTTP request. That risked a Cloudflare Worker timeout and
 * made the admin panel unusable while a collection ran.
 *
 * This function now does none of that. It only validates the source is
 * ready (no external fetch — checkWebCrawlMonitoringReadiness reads local
 * `discovered_pages` state only), checks no collection is already
 * queued/running for it (findInFlightRunId — the SAME DB-state check
 * "Run Now" itself relies on, never an in-memory flag), and — if clear —
 * creates ONE `queued` `import_runs` row (createQueuedImportRun) before
 * returning immediately.
 *
 * The actual collection (the external fetches, extraction, and real
 * ingestion) is driven later, asynchronously, by
 * src/operations/scheduler/run-queued-manual-collections.ts from the
 * existing Cloudflare scheduled-trigger tick — see that module's doc for
 * the full flow. This deliberately means the rich per-run breakdown the old
 * synchronous preview pass produced (pages checked / confirmed / price
 * observable / skipped-no-price / extraction failures / quality flag) is no
 * longer computed here: recomputing it would mean a second full fetch pass
 * over the same pages purely for cosmetics. What the async flow reports
 * instead is whatever the completed `import_runs` row itself captures
 * (received/processed/created/updated/rejected/errorCount/status) via the
 * existing /admin/imports UI — a known, accepted MVP limitation, not
 * something a new schema is being added to close right now.
 */

import "server-only";

import { createQueuedImportRun } from "@/ingestion";
import { checkWebCrawlMonitoringReadiness } from "@/ingestion/adapters/web-crawl/monitoring-readiness";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { findInFlightRunId } from "@/operations/imports/run-source";

import { WEB_CRAWL_SOURCE_TYPE } from "./types";

export type RequestProductCollectionResult =
  | { status: "queued"; importRunId: string }
  | { status: "already_queued"; importRunId: string }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "no_products_discovered" }
  | { status: "marketplace_missing" }
  | { status: "error" };

interface SourceRow {
  id: string;
  source_type: string;
  configuration: unknown;
  marketplace_id: string | null;
}

async function loadSource(sourceId: string): Promise<SourceRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, source_type, configuration, marketplace_id")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[collect-runner] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[collect-runner] source lookup threw:", error);

    return null;
  }
}

export async function requestProductCollection(sourceId: string): Promise<RequestProductCollectionResult> {
  const source = await loadSource(sourceId);

  if (!source) {
    return { status: "not_found" };
  }

  if (source.source_type !== WEB_CRAWL_SOURCE_TYPE) {
    return { status: "not_web_crawl" };
  }

  const readiness = await checkWebCrawlMonitoringReadiness(source.source_type, source.configuration, source.id);

  if (readiness.status === "invalid_configuration") {
    return { status: "invalid_configuration" };
  }

  if (readiness.status === "no_products_discovered") {
    return { status: "no_products_discovered" };
  }

  // Cheap, local-only check (no external fetch) — catches a misconfigured
  // source at click time instead of silently failing minutes later in the
  // background. resolveAdapterForSource() re-checks this anyway once the
  // background pass actually claims the run, so this is a fast-feedback
  // convenience, never the sole enforcement point.
  if (!source.marketplace_id) {
    return { status: "marketplace_missing" };
  }

  const inFlightRunId = await findInFlightRunId(source.id);

  if (inFlightRunId !== null) {
    return { status: "already_queued", importRunId: inFlightRunId };
  }

  try {
    const importRunId = await createQueuedImportRun(source.id);

    return { status: "queued", importRunId };
  } catch (error) {
    console.error("[collect-runner] failed to queue product collection:", error);

    return { status: "error" };
  }
}
