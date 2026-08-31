/**
 * runProductPreview — the DB-aware entry point for Phase 3's "Preview
 * Products" admin action. Loads a `data_sources` row and its `marketplaces`
 * row fresh, confirms readiness, and delegates the actual fetch/extract/
 * normalize work to collectProductPreview()
 * (src/ingestion/adapters/web-crawl/collector.ts) — same split as
 * discovery-runner.ts: this module owns resolution, collector.ts owns
 * execution.
 *
 * Never writes anything — no products/listings/price_history/deals/
 * social_posts row is ever touched by this call chain (task item 16).
 */

import "server-only";

import { checkWebCrawlSourceReadiness, collectProductPreview, MAX_PRODUCT_PREVIEW_LIMIT } from "@/ingestion/adapters/web-crawl";
import type { CollectProductPreviewResult } from "@/ingestion/adapters/web-crawl/collector";
import { supabaseAdmin } from "@/lib/supabase-admin";

export type RunProductPreviewResult =
  | { status: "ok"; result: CollectProductPreviewResult }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "marketplace_missing" }
  | { status: "error" };

interface SourceRow {
  id: string;
  name: string;
  source_type: string;
  configuration: unknown;
  marketplace_id: string | null;
}

async function loadSource(sourceId: string): Promise<SourceRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, name, source_type, configuration, marketplace_id")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[preview-runner] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[preview-runner] source lookup threw:", error);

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
      console.error("[preview-runner] marketplace lookup failed:", error.message);

      return null;
    }

    return (data as MarketplaceRow | null) ?? null;
  } catch (error) {
    console.error("[preview-runner] marketplace lookup threw:", error);

    return null;
  }
}

export async function runProductPreview(sourceId: string): Promise<RunProductPreviewResult> {
  const source = await loadSource(sourceId);

  if (!source) {
    return { status: "not_found" };
  }

  const readiness = checkWebCrawlSourceReadiness(source.source_type, source.configuration);

  if (!readiness.ready) {
    return readiness.reason === "not_web_crawl" ? { status: "not_web_crawl" } : { status: "invalid_configuration" };
  }

  if (!source.marketplace_id) {
    return { status: "marketplace_missing" };
  }

  const marketplace = await loadMarketplace(source.marketplace_id);

  if (!marketplace) {
    return { status: "marketplace_missing" };
  }

  const result = await collectProductPreview(
    {
      dataSourceId: source.id,
      hostname: readiness.configuration.hostname,
      marketplaceSlug: marketplace.slug,
      merchantName: marketplace.name,
      // The retailer itself, not a per-page value — every product from this
      // source shares one stable merchant id, reusing the marketplace's own
      // Phase 1 identity rather than inventing a new one (task item 9).
      externalMerchantId: marketplace.slug,
    },
    MAX_PRODUCT_PREVIEW_LIMIT
  );

  return { status: "ok", result };
}
