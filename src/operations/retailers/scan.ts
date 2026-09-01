/**
 * scanRetailerForDeals — Step 0's ONE normal retailer setup/rescan flow
 * (Part 1/3). Composes the existing, independently-tested pipeline steps —
 * never re-implements any of them:
 *
 *   runRetailerDiscovery (bounded site discovery, existing)
 *   -> runRetailerScout (cheap prefilter -> DeepSeek Scout -> confidence
 *      gate -> assessDealWatchTarget -> upsertManualWatchUrl, existing)
 *
 * This IS both "Add Retailer's automatic scan" (Part 2) and "Scan Now"
 * (Part 3) — one orchestration path, not two competing ones. The watcher
 * itself needs nothing further: any page this registers is a
 * `discovered_pages` row with `page_type='sale'` + `discovery_status=
 * 'discovered'` on an `is_active` source, which due-watch-targets.ts's own
 * query already picks up on the very next scheduler tick (Part 10 — no
 * "enable schedule"/"start watch" step exists or is needed).
 *
 * Never rolls back retailer creation — this is called strictly AFTER a
 * `data_sources` row already exists; every failure mode here (discovery
 * failure, AI unavailable, AI error) leaves that row exactly as it was and
 * returns a typed, retryable result. Server-only, same "resolution only,
 * caller owns auth/presentation" split as every module it composes.
 */

import "server-only";

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";
import type { DiscoverRetailerSiteResult } from "@/ingestion/adapters/web-crawl/discovery/types";

import { runRetailerDiscovery } from "./discovery-runner";
import { runRetailerScout } from "@/ai/retailer-scout/run-retailer-scout";

export interface ScanRetailerSummary {
  discovery: DiscoverRetailerSiteResult;
  candidatesAnalyzed: number;
  dealPagesRegistered: number;
  verdicts: RetailerScoutCandidateVerdict[];
  aiProvider: string;
  aiModel: string;
}

export type ScanRetailerForDealsResult =
  | { status: "ok"; result: ScanRetailerSummary }
  /** Discovery succeeded but AI Scout could not complete (no key / timeout / 429 / malformed response) — discovery's own pagesDiscovered count is still surfaced so "Scan Now" isn't a total blank. Retryable via Scan Now. */
  | { status: "ai_unavailable"; reason: string; discovery: DiscoverRetailerSiteResult }
  | { status: "not_found" }
  | { status: "not_web_crawl" }
  | { status: "invalid_configuration" }
  | { status: "error" };

export async function scanRetailerForDeals(sourceId: string): Promise<ScanRetailerForDealsResult> {
  const discovery = await runRetailerDiscovery(sourceId);

  if (discovery.status !== "ok") {
    return { status: discovery.status };
  }

  const scout = await runRetailerScout(sourceId);

  switch (scout.status) {
    case "not_found":
      return { status: "not_found" };
    case "not_web_crawl":
      return { status: "not_web_crawl" };
    case "invalid_configuration":
      return { status: "invalid_configuration" };
    case "ai_not_configured":
      return { status: "ai_unavailable", reason: "not_configured", discovery: discovery.result };
    case "ai_unavailable":
      return { status: "ai_unavailable", reason: scout.reason, discovery: discovery.result };
    case "error":
      return { status: "ai_unavailable", reason: "error", discovery: discovery.result };
    case "ok":
      return {
        status: "ok",
        result: {
          discovery: discovery.result,
          candidatesAnalyzed: scout.result.candidatesAnalyzed,
          dealPagesRegistered: scout.result.registered,
          verdicts: scout.result.verdicts,
          aiProvider: scout.result.usage.aiProvider,
          aiModel: scout.result.usage.aiModel,
        },
      };
  }
}
