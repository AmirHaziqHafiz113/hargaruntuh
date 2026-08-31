/**
 * runProductCollection — the DB-aware entry point for Phase 4's "Collect
 * Products" admin action. Two passes over the same bounded batch,
 * deliberately, for one manually-triggered click:
 *
 *   1. collectProductPreview() (src/ingestion/adapters/web-crawl/collector.ts)
 *      — the SAME function Preview Products already uses, at the larger
 *      MAX_PRODUCT_PAGES_PER_MONITORING_RUN batch size — for the rich,
 *      human-readable summary (pages checked / confirmed / price
 *      observable / skipped / extraction failures) and the quality
 *      circuit breaker (quality-guard.ts).
 *   2. runRegisteredSource() (src/operations/imports/run-source.ts) — the
 *      REAL, existing ingestion pipeline: import_runs/import_errors,
 *      idempotent products/listings/price_history writes, via the SAME
 *      dynamic web-crawl resolution the scheduler will use once scheduling
 *      is enabled (src/ingestion/dynamic-registry.ts). Deal evaluation is
 *      never triggered — see dynamic-registry.ts's `dealEvaluationAllowed`.
 *
 * Fetching the same pages twice is a deliberate, documented tradeoff for
 * this ONE manually-triggered, infrequent admin action only — it is never
 * used by scheduled monitoring, which calls runRegisteredSource() alone
 * (via the scheduler, exactly like every other source type).
 */

import "server-only";

import { collectProductPreview, type CollectorTarget } from "@/ingestion/adapters/web-crawl/collector";
import { MAX_PRODUCT_PAGES_PER_MONITORING_RUN } from "@/ingestion/adapters/web-crawl/configuration";
import { detectCollectionQualityRegression } from "@/ingestion/adapters/web-crawl/quality-guard";
import { checkWebCrawlMonitoringReadiness } from "@/ingestion/adapters/web-crawl/monitoring-readiness";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { runRegisteredSource } from "@/operations/imports/run-source";
import type { RunSourceResult } from "@/operations/imports/types";

import { WEB_CRAWL_SOURCE_TYPE } from "./types";

export interface ProductCollectionSummary {
  pagesChecked: number;
  confirmedProducts: number;
  priceObservable: number;
  /** Confirmed/probable products with no current price right now — tracked, not ingested (task item 2/9). */
  skippedNoPrice: number;
  /** No meaningful product evidence at all on the page. */
  extractionFailures: number;
  /** Fetch failures + listing-validation failures combined. */
  errors: number;
  qualityFlagged: boolean;
  qualityReason: string | null;
}

export type RunProductCollectionResult =
  | { status: "ok"; summary: ProductCollectionSummary; ingestion: RunSourceResult }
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

interface MarketplaceRow {
  slug: string;
  name: string;
}

async function loadMarketplace(marketplaceId: string): Promise<MarketplaceRow | null> {
  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("slug, name").eq("id", marketplaceId).maybeSingle();

    if (error) {
      console.error("[collect-runner] marketplace lookup failed:", error.message);

      return null;
    }

    return (data as MarketplaceRow | null) ?? null;
  } catch (error) {
    console.error("[collect-runner] marketplace lookup threw:", error);

    return null;
  }
}

function summarize(preview: Awaited<ReturnType<typeof collectProductPreview>>): ProductCollectionSummary {
  const pagesChecked = preview.items.length;
  const confirmedProducts = preview.items.filter((item) => item.productOutcome === "confirmed_product").length;
  const priceObservable = preview.items.filter((item) => item.priceObservable).length;
  const skippedNoPrice = preview.items.filter((item) => item.status === "monitored").length;
  const extractionFailures = preview.items.filter((item) => item.status === "extraction_failed").length;
  const errors = preview.items.filter((item) => item.status === "fetch_failed" || item.status === "validation_failed").length;

  const quality = detectCollectionQualityRegression({ pagesChecked, productsRecognized: confirmedProducts });

  return {
    pagesChecked,
    confirmedProducts,
    priceObservable,
    skippedNoPrice,
    extractionFailures,
    errors,
    qualityFlagged: quality.flagged,
    qualityReason: quality.reason,
  };
}

export async function runProductCollection(sourceId: string): Promise<RunProductCollectionResult> {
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

  if (!source.marketplace_id) {
    return { status: "marketplace_missing" };
  }

  const marketplace = await loadMarketplace(source.marketplace_id);

  if (!marketplace) {
    return { status: "marketplace_missing" };
  }

  const target: CollectorTarget = {
    dataSourceId: source.id,
    hostname: readiness.configuration.hostname,
    marketplaceSlug: marketplace.slug,
    merchantName: marketplace.name,
    externalMerchantId: marketplace.slug,
  };

  const preview = await collectProductPreview(target, MAX_PRODUCT_PAGES_PER_MONITORING_RUN);
  const summary = summarize(preview);

  const ingestion = await runRegisteredSource(source.id);

  return { status: "ok", summary, ingestion };
}
