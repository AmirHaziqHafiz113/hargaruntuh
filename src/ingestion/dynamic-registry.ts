/**
 * Dynamic adapter resolution for source TYPES whose executable identity is
 * not a fixed, code-reviewed slug in registry.ts's static REGISTRY.
 *
 * registry.ts's own doc is explicit: "adding a new runnable source means
 * adding an entry here, deliberately, in code review" — a design that
 * assumes one entry per slug, chosen in advance. That assumption holds for
 * 'shopee-my'/'local-fixture' (fixed, known ahead of time) but NOT for
 * `web-crawl` sources: Phase 1 onboards an unbounded number of retailer
 * `data_sources` rows at runtime, each with its OWN unique slug nobody
 * code-reviewed in advance. Adding one static REGISTRY entry per retailer
 * is exactly what this module exists to avoid.
 *
 * This module is a SIBLING to registry.ts, not a replacement — registry.ts
 * itself is UNTOUCHED (zero risk to the existing Shopee/fixture behavior
 * it already governs). `resolveAdapterForSource` below tries the static
 * registry FIRST (by slug) and only falls through to dynamic web-crawl
 * resolution when the slug isn't statically registered AND the source's
 * own `source_type` is `web-crawl` — so a static entry always wins if one
 * somehow existed for the same slug, and every other source type behaves
 * exactly as before.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { createWebCrawlAdapter, type WebCrawlChunkRequest } from "./adapters/web-crawl/adapter";
import { MAX_PRODUCT_PAGES_PER_MONITORING_RUN } from "./adapters/web-crawl/configuration";
import { checkWebCrawlMonitoringReadiness } from "./adapters/web-crawl/monitoring-readiness";
import {
  getRegisteredSource,
  getSourceRunnability,
  getSourceSchedulingCapability,
  type SourceRunnability,
  type SourceSchedulingCapability,
} from "./registry";
import type { IngestionAdapter } from "./types";

export interface DynamicSourceInput {
  id: string;
  slug: string;
  sourceType: string;
  configuration: unknown;
  marketplaceId: string | null;
}

export type DynamicResolutionFailureReason =
  | "not_registered"
  | "development_only"
  | "not_configured"
  | "invalid_configuration"
  | "no_products_discovered"
  | "marketplace_missing";

export type DynamicResolution =
  | {
      ok: true;
      /**
       * A statically registered source ignores `chunk` entirely (its
       * factory never declared the parameter — TypeScript's structural
       * typing allows a `() => X` where a `(chunk?: Y) => X` is expected,
       * since a caller passing an argument to a function that ignores it
       * is always safe). Only the dynamic web-crawl path (`chunked: true`
       * below) ever actually reads it.
       */
      createAdapter: (chunk?: WebCrawlChunkRequest) => IngestionAdapter;
      /**
       * Phase 5: a successful web-crawl import now DOES trigger
       * evaluateDeals() — always true here, same as a statically registered
       * source. This only controls whether the evaluator RUNS at all after
       * this import; it is NOT what keeps a qualifying website deal from
       * auto-activating. That is a separate, per-listing decision made
       * inside evaluateDeals() itself (src/deals/source-policy.ts), because
       * one evaluation pass walks every active listing across every source
       * regardless of which import just triggered it.
       */
      dealEvaluationAllowed: boolean;
      /**
       * True only for the dynamic web-crawl path — signals run-source.ts to
       * drive this adapter through the resumable, cursor-addressed chunked
       * flow (read progress from `import_runs.metadata`, pass a
       * WebCrawlChunkRequest into `createAdapter`, inspect its `progress`
       * after `runIngestion()` resolves to decide whether to leave the run
       * `queued` for another chunk) rather than the existing single-pass
       * flow every statically registered source still uses unchanged.
       */
      chunked: boolean;
    }
  | { ok: false; reason: DynamicResolutionFailureReason };

interface MarketplaceRow {
  slug: string;
  name: string;
}

async function loadMarketplace(marketplaceId: string): Promise<MarketplaceRow | null> {
  try {
    const { data, error } = await supabaseAdmin.from("marketplaces").select("slug, name").eq("id", marketplaceId).maybeSingle();

    if (error) {
      console.error("[dynamic-registry] marketplace lookup failed:", error.message);

      return null;
    }

    return (data as MarketplaceRow | null) ?? null;
  } catch (error) {
    console.error("[dynamic-registry] marketplace lookup threw:", error);

    return null;
  }
}

async function resolveWebCrawlAdapter(source: DynamicSourceInput): Promise<DynamicResolution> {
  const readiness = await checkWebCrawlMonitoringReadiness(source.sourceType, source.configuration, source.id);

  if (readiness.status === "invalid_configuration") {
    return { ok: false, reason: "invalid_configuration" };
  }

  if (readiness.status === "no_products_discovered") {
    return { ok: false, reason: "no_products_discovered" };
  }

  if (!source.marketplaceId) {
    return { ok: false, reason: "marketplace_missing" };
  }

  const marketplace = await loadMarketplace(source.marketplaceId);

  if (!marketplace) {
    return { ok: false, reason: "marketplace_missing" };
  }

  const target = {
    dataSourceId: source.id,
    hostname: readiness.configuration.hostname,
    marketplaceSlug: marketplace.slug,
    merchantName: marketplace.name,
    // The retailer itself, not a per-page value — same stable-merchant-id
    // reuse as src/operations/retailers/preview-runner.ts.
    externalMerchantId: marketplace.slug,
  };

  return {
    ok: true,
    createAdapter: (chunk) =>
      createWebCrawlAdapter({
        sourceSlug: source.slug,
        target,
        limit: MAX_PRODUCT_PAGES_PER_MONITORING_RUN,
        chunk,
      }),
    dealEvaluationAllowed: true,
    chunked: true,
  };
}

function toDynamicReason(runnability: Extract<SourceRunnability, { runnable: false }>): DynamicResolutionFailureReason {
  return runnability.reason;
}

/**
 * The one entry point src/operations/imports/run-source.ts uses instead of
 * calling `getRegisteredSource(slug)` directly. Static sources resolve
 * EXACTLY as before (same functions, same order); a `web-crawl` source
 * with no static entry resolves dynamically. Anything else (an
 * unregistered slug of a non-web-crawl type) reports `not_registered`,
 * matching `getSourceRunnability`'s own existing behavior.
 */
export async function resolveAdapterForSource(source: DynamicSourceInput): Promise<DynamicResolution> {
  const registered = getRegisteredSource(source.slug);

  if (registered) {
    const runnability = getSourceRunnability(source.slug);

    if (!runnability.runnable) {
      return { ok: false, reason: toDynamicReason(runnability) };
    }

    return { ok: true, createAdapter: registered.createAdapter, dealEvaluationAllowed: registered.dealEvaluationAllowed ?? true, chunked: false };
  }

  if (source.sourceType === WEB_CRAWL_SOURCE_TYPE) {
    return resolveWebCrawlAdapter(source);
  }

  return { ok: false, reason: "not_registered" };
}

/**
 * Dynamic-aware scheduling capability — the SAME question
 * `getSourceSchedulingCapability` (registry.ts) answers for a static slug,
 * extended for `web-crawl` sources. A web-crawl source is always REPORTED
 * schedulable here (real per-run readiness — config validity, eligible
 * pages — is checked at RUN time by `resolveAdapterForSource` above, the
 * same "opt-in now, gated at run time" pattern `shopee-my`'s own
 * `checkConfiguration` already uses). Every other source type defers
 * entirely to the existing static check — unchanged behavior.
 */
export function getDynamicSchedulingCapability(source: { slug: string; sourceType: string }): SourceSchedulingCapability {
  if (source.sourceType === WEB_CRAWL_SOURCE_TYPE && !getRegisteredSource(source.slug)) {
    return { schedulable: true };
  }

  return getSourceSchedulingCapability(source.slug);
}
