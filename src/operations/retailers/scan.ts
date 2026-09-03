/**
 * scanRetailerForDeals — Step 0's ONE normal retailer setup/rescan flow
 * (Part 1/3). Composes the existing, independently-tested pipeline steps —
 * never re-implements any of them:
 *
 *   runRetailerDiscovery (bounded site discovery, existing)
 *   -> runRetailerScout (cheap prefilter -> DeepSeek Scout -> confidence
 *      gate -> assessDealWatchTarget -> upsertVerifiedWatchTargets, existing)
 *
 * This IS both "Add Retailer's automatic scan" (Part 2) and "Scan Now"
 * (Part 3) — one orchestration path, not two competing ones. The watcher
 * itself needs nothing further: any page this registers is a
 * `discovered_pages` row with `page_type='sale'` + `discovery_status=
 * 'discovered'` on an `is_active` source, which due-watch-targets.ts's own
 * query already picks up on the very next scheduler tick (Part 10 — no
 * "enable schedule"/"start watch" step exists or is needed).
 *
 * -----------------------------------------------------------------------------
 * Shared subrequest budget (Step 0 follow-up: subrequest-limit hardening)
 * -----------------------------------------------------------------------------
 * ONE RetailerScanBudget (scan-budget.ts) is created here and shared across
 * BOTH discovery and Scout — the two stages that make network/DB requests —
 * so this whole function stays intentionally below
 * MAX_RETAILER_SCAN_SUBREQUESTS (well under Cloudflare's own subrequest
 * ceiling) instead of discovering the limit by crashing:
 *
 *   1. Discovery is given only `MAX_RETAILER_SCAN_SUBREQUESTS -
 *      RESERVED_FOR_SCOUT_AND_PERSISTENCE` requests up front (its own
 *      default ceiling, DEFAULT_DISCOVERY_LIMITS.maxRequestsPerRun=40, is
 *      overridden downward) — it can never claim the entire shared budget.
 *   2. Whatever discovery ACTUALLY used is booked back against the shared
 *      budget (never assumed to be the full allowance).
 *   3. runRetailerScout receives the SAME budget object and reserves its
 *      own slice (RESERVED_FOR_DEEPSEEK_AND_REGISTRATION) before spending
 *      anything on evidence fetches, guaranteeing the DeepSeek call and the
 *      bulk watch-registration writes always have room once evidence
 *      fetching finishes — see that module's own doc.
 *
 * Neither stage ever throws when the budget runs low — each degrades to a
 * smaller, still-useful amount of work and reports the rest as deferred
 * (Part 9/11/13), never a failed scan.
 */

import "server-only";

import type { RetailerScoutCandidateVerdict } from "@/ai/retailer-scout/types";
import type { DiscoverRetailerSiteResult } from "@/ingestion/adapters/web-crawl/discovery/types";

import { runRetailerDiscovery } from "./discovery-runner";
import { runRetailerScout } from "@/ai/retailer-scout/run-retailer-scout";
import { createRetailerScanBudget, RESERVED_FOR_SCOUT_AND_PERSISTENCE } from "./scan-budget";

export interface ScanRetailerSummary {
  discovery: DiscoverRetailerSiteResult;
  candidatesAnalyzed: number;
  /** Ranked, lower-priority candidates deferred this run by the evidence-fetch budget or the shared scan budget (Step 0 Part 9/11/13) — reconsidered on a future Scan Now, never dropped. */
  candidatesDeferred: number;
  dealPagesRegistered: number;
  verdicts: RetailerScoutCandidateVerdict[];
  aiProvider: string;
  aiModel: string;
  /** True when discovery and/or Scout stopped early because the shared RetailerScanBudget ran low, rather than because there was simply nothing left to do. Informational only — a budget-limited scan is still a successful scan (Part 8/11). */
  budgetLimited: boolean;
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
  const budget = createRetailerScanBudget();
  const discoveryAllowance = Math.max(0, budget.remaining - RESERVED_FOR_SCOUT_AND_PERSISTENCE);

  const discovery = await runRetailerDiscovery(sourceId, { maxRequestsPerRun: discoveryAllowance });

  if (discovery.status !== "ok") {
    return { status: discovery.status };
  }

  budget.consume(discovery.result.requestsUsed, "discovery");

  const scout = await runRetailerScout(sourceId, budget);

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
          candidatesDeferred: scout.result.candidatesDeferred,
          dealPagesRegistered: scout.result.registered,
          verdicts: scout.result.verdicts,
          aiProvider: scout.result.usage.aiProvider,
          aiModel: scout.result.usage.aiModel,
          budgetLimited: discovery.result.discoveryDeferred || scout.result.budgetLimited,
        },
      };
  }
}
