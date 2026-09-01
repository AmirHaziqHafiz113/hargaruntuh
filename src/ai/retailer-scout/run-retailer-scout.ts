/**
 * runRetailerScout — the "Find Deal Pages" admin action's core logic (Part
 * D/L). Same split as discovery-runner.ts/register-watch-url.ts:
 * deliberately does NOT import requireAdmin(), FormData, or revalidatePath —
 * the caller (src/lib/admin/retailers/scout-actions.ts) owns authentication
 * and presentation, this module owns resolution + AI orchestration +
 * registration.
 *
 * Flow (Part D): existing discovered pages -> cheap deterministic prefilter
 * -> compact evidence (one fetch per candidate) -> DeepSeek Retailer Scout
 * (one batched call) -> WATCH+confidence+deterministic assessDealWatchTarget
 * gate (Part H) -> upsertManualWatchUrl for anything that clears every gate.
 *
 * Never touches products/deals/social tables — only reads data_sources and
 * discovered_pages, and writes discovered_pages via the existing
 * upsertManualWatchUrl (Part I test requirement).
 */

import "server-only";

import { assessDealWatchTarget } from "@/watcher/assess-watch-target";

import { getDiscoveredPages, upsertManualWatchUrl } from "@/ingestion/adapters/web-crawl/discovery/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { buildScoutEvidence, type ScoutEvidenceEntry } from "./build-evidence";
import { getAiScoutMinConfidence } from "./config";
import { isDeepSeekConfigured } from "@/ai/deepseek/config";
import { createDeepSeekRetailerScout } from "./deepseek-scout";
import { prefilterScoutCandidates } from "./prefilter";
import type { RetailerScoutCandidateVerdict, RetailerScoutUsage } from "./types";

/** Large enough to see every non-product discovered page in one page — Phase 2's own maxUrlsDiscovered ceiling (500) already bounds how large this table gets per source, so a single unpaginated read stays cheap. */
const DISCOVERED_PAGES_READ_SIZE = 500;

export interface RetailerScoutRunResult {
  candidatesAnalyzed: number;
  verdicts: RetailerScoutCandidateVerdict[];
  registered: number;
  failedFinalQualification: number;
  usage: RetailerScoutUsage;
}

export type RunRetailerScoutResult =
  | { status: "ok"; result: RetailerScoutRunResult }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "ai_not_configured" }
  | { status: "ai_unavailable"; reason: string }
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
      console.error("[retailer-scout] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[retailer-scout] source lookup threw:", error);

    return null;
  }
}

export async function runRetailerScout(sourceId: string): Promise<RunRetailerScoutResult> {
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

  if (!isDeepSeekConfigured()) {
    return { status: "ai_not_configured" };
  }

  const pagesResult = await getDiscoveredPages({
    dataSourceId: source.id,
    page: 1,
    pageSize: DISCOVERED_PAGES_READ_SIZE,
  });

  if (pagesResult.status !== "ok") {
    return { status: "error" };
  }

  const eligibleRows = pagesResult.pages.filter((row) => row.pageType !== "product" && row.discoveryStatus === "discovered");
  // Root-path scope is derived from the source's CURRENT configuration.rootUrl
  // every run — never stored/cached — so a source's scope narrowing (e.g. an
  // admin correcting a root URL from the whole hostname down to /my/) takes
  // effect on old discovered_pages rows immediately, with no migration or
  // historical cleanup required (Part D).
  let rootPathname = "/";

  try {
    rootPathname = new URL(configuration.rootUrl).pathname;
  } catch {
    // parseWebCrawlConfiguration already validated rootUrl is a non-blank
    // string; an actually-malformed URL here is unreachable in practice,
    // and defaulting to "/" (whole-hostname scope) is the safe fallback.
  }

  const candidates = prefilterScoutCandidates({ rows: eligibleRows, sourceHostname: configuration.hostname, rootPathname });

  const emptyUsage: RetailerScoutUsage = { aiProvider: "deepseek", aiModel: "n/a", aiCalls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 };

  if (candidates.length === 0) {
    return { status: "ok", result: { candidatesAnalyzed: 0, verdicts: [], registered: 0, failedFinalQualification: 0, usage: emptyUsage } };
  }

  const evidenceEntries = await buildScoutEvidence({ candidates, hostname: configuration.hostname });

  if (evidenceEntries.length === 0) {
    return { status: "ok", result: { candidatesAnalyzed: 0, verdicts: [], registered: 0, failedFinalQualification: 0, usage: emptyUsage } };
  }

  const outcome = await createDeepSeekRetailerScout().scout({
    retailer: { hostname: configuration.hostname },
    candidates: evidenceEntries.map((entry) => entry.evidence),
  });

  if (outcome.status === "not_configured") {
    return { status: "ai_not_configured" };
  }

  if (outcome.status === "unavailable") {
    return { status: "ai_unavailable", reason: outcome.reason };
  }

  const evidenceByUrl = new Map<string, ScoutEvidenceEntry>(evidenceEntries.map((entry) => [entry.evidence.url, entry]));
  const minConfidence = getAiScoutMinConfidence();

  let registered = 0;
  let failedFinalQualification = 0;

  for (const verdict of outcome.verdicts) {
    if (verdict.verdict !== "WATCH" || verdict.confidence < minConfidence) {
      continue;
    }

    const entry = evidenceByUrl.get(verdict.url);

    if (!entry) {
      continue;
    }

    const qualification = assessDealWatchTarget({
      pathname: entry.pathname,
      productLinkCount: entry.evidence.productLinkCount,
      structuredProductCount: entry.evidence.structuredProductCount,
    });

    if (!qualification.watchable) {
      failedFinalQualification += 1;
      continue;
    }

    const upsertOutcome = await upsertManualWatchUrl({
      dataSourceId: source.id,
      rawUrl: verdict.url,
      normalizedUrl: verdict.url,
    });

    if (upsertOutcome.status === "ok") {
      registered += 1;
    }
  }

  return {
    status: "ok",
    result: {
      candidatesAnalyzed: evidenceEntries.length,
      verdicts: outcome.verdicts,
      registered,
      failedFinalQualification,
      usage: outcome.usage,
    },
  };
}
