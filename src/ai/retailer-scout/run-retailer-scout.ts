/**
 * runRetailerScout — the "Find Deal Pages" admin action's core logic (Part
 * D/L). Same split as discovery-runner.ts/register-watch-url.ts:
 * deliberately does NOT import requireAdmin(), FormData, or revalidatePath —
 * the caller (src/lib/admin/retailers/scout-actions.ts) owns authentication
 * and presentation, this module owns resolution + AI orchestration +
 * registration.
 *
 * Flow (Part D): existing discovered pages -> cheap deterministic prefilter
 * (ranks by how likely a candidate is a real deal hub) -> bounded evidence
 * fetch (at most MAX_AI_SCOUT_EVIDENCE_FETCHES requests, highest-priority
 * candidates first — anything beyond that budget is deferred, never
 * dropped) -> DeepSeek Retailer Scout (one batched call) -> WATCH+confidence
 * +deterministic assessDealWatchTarget gate (Part H) -> ONE bulk
 * upsertVerifiedWatchTargets call for every candidate that clears every
 * gate (Step 0 Part 5/7 — replaces a former per-candidate
 * SELECT+upsert loop that production logs showed exhausting the Cloudflare
 * Worker subrequest budget).
 *
 * Never touches products/deals/social tables — only reads data_sources and
 * discovered_pages, and writes discovered_pages via the existing
 * repository functions (Part I test requirement).
 */

import "server-only";

import { assessDealWatchTarget } from "@/watcher/assess-watch-target";

import {
  getDiscoveredPages,
  upsertVerifiedWatchTargets,
  type VerifiedWatchTarget,
} from "@/ingestion/adapters/web-crawl/discovery/repository";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createRetailerScanBudget, type RetailerScanBudget } from "@/operations/retailers/scan-budget";
import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { buildScoutEvidence, type ScoutEvidenceEntry } from "./build-evidence";
import { getAiScoutMinConfidence, MAX_AI_SCOUT_EVIDENCE_FETCHES, RESERVED_FOR_DEEPSEEK_AND_REGISTRATION } from "./config";
import { isDeepSeekConfigured } from "@/ai/deepseek/config";
import { createDeepSeekRetailerScout } from "./deepseek-scout";
import { prefilterScoutCandidates } from "./prefilter";
import type { RetailerScoutCandidateVerdict, RetailerScoutUsage } from "./types";

/** Large enough to see every non-product discovered page in one page — Phase 2's own maxUrlsDiscovered ceiling (500) already bounds how large this table gets per source, so a single unpaginated read stays cheap. */
const DISCOVERED_PAGES_READ_SIZE = 500;

export interface RetailerScoutRunResult {
  /** Candidates actually fetched for evidence and sent to DeepSeek this run. */
  candidatesAnalyzed: number;
  /**
   * Ranked, prefiltered candidates that were NOT evidence-fetched this run
   * because MAX_AI_SCOUT_EVIDENCE_FETCHES was already reached (Part 9/11) —
   * lower priority than every analyzed candidate, never dropped: eligible
   * for a future Scan Now or retailer rescan (Part 12 — no separate
   * scheduler is added for these).
   */
  candidatesDeferred: number;
  /**
   * True when candidatesDeferred is larger than it would otherwise be
   * because the SHARED RetailerScanBudget (not just this module's own
   * MAX_AI_SCOUT_EVIDENCE_FETCHES ceiling) ran low — e.g. discovery used
   * more of the shared budget than usual. Distinguishes "we hit our normal
   * per-run ceiling" from "the shared cross-stage budget was the actual
   * limiting factor" for monitoring/logging; the admin-facing count
   * (candidatesDeferred) is the same either way.
   */
  budgetLimited: boolean;
  verdicts: RetailerScoutCandidateVerdict[];
  /** Created + promoted watch targets actually persisted this run. */
  registered: number;
  failedFinalQualification: number;
  /**
   * Verdicts that cleared BOTH the confidence threshold AND the
   * deterministic assessDealWatchTarget gate, but could not be persisted
   * because the bulk upsertVerifiedWatchTargets call itself failed
   * (Part 11 "failed") — distinct from failedFinalQualification, which is a
   * gate rejection, not a write failure.
   */
  registrationFailed: number;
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

/**
 * `budget` defaults to a fresh, full RetailerScanBudget so the standalone
 * "Find Deal Pages" admin action (scout-actions.ts) — which never runs
 * discovery first — keeps working exactly as before. scanRetailerForDeals
 * (scan.ts) instead passes its OWN budget, already partially spent by
 * discovery, so Scout's evidence-fetch allowance below reflects whatever
 * that stage actually left behind.
 */
export async function runRetailerScout(
  sourceId: string,
  budget: RetailerScanBudget = createRetailerScanBudget()
): Promise<RunRetailerScoutResult> {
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
  const emptyResult = (candidatesDeferred: number, budgetLimited: boolean): RunRetailerScoutResult => ({
    status: "ok",
    result: {
      candidatesAnalyzed: 0,
      candidatesDeferred,
      budgetLimited,
      verdicts: [],
      registered: 0,
      failedFinalQualification: 0,
      registrationFailed: 0,
      usage: emptyUsage,
    },
  });

  if (candidates.length === 0) {
    return emptyResult(0, false);
  }

  // Candidates arrive already ranked (highest "worth a look" priority
  // first, prefilterScoutCandidates) — slicing here means the evidence-fetch
  // budget is always spent on the strongest candidates, and anything past
  // it is deferred rather than silently lost (Part 9/11).
  //
  // RESERVED_FOR_DEEPSEEK_AND_REGISTRATION is subtracted from the SHARED
  // budget's remaining capacity BEFORE any of it is spent on evidence
  // fetches — this is what guarantees the codebase can never reach a state
  // where DeepSeek succeeds but the shared budget has nothing left for the
  // bulk watch-registration calls afterward (Step 0 Part 6): by
  // construction, at least RESERVED_FOR_DEEPSEEK_AND_REGISTRATION always
  // remains once evidence fetching finishes below.
  const localCeiling = Math.min(MAX_AI_SCOUT_EVIDENCE_FETCHES, candidates.length);
  const budgetAvailableForEvidence = Math.max(0, budget.remaining - RESERVED_FOR_DEEPSEEK_AND_REGISTRATION);
  const evidenceFetchAllowance = Math.min(localCeiling, budgetAvailableForEvidence);
  const budgetLimited = evidenceFetchAllowance < localCeiling;
  const evidenceCandidates = candidates.slice(0, evidenceFetchAllowance);
  const candidatesDeferred = candidates.length - evidenceCandidates.length;

  if (evidenceCandidates.length === 0) {
    return emptyResult(candidatesDeferred, budgetLimited);
  }

  budget.consume(evidenceCandidates.length, "scout-evidence-fetch");

  const evidenceEntries = await buildScoutEvidence({ candidates: evidenceCandidates, hostname: configuration.hostname });

  if (evidenceEntries.length === 0) {
    return emptyResult(candidatesDeferred, budgetLimited);
  }

  budget.consume(1, "deepseek-scout-call");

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

  let failedFinalQualification = 0;
  const qualifiedTargets: VerifiedWatchTarget[] = [];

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

    // Generic Website Retailer discovery mode accuracy fix: preserve the
    // candidate's own classified page_type ('category' stays 'category')
    // instead of collapsing every verified target to 'sale' — otherwise a
    // validated CATALOG page becomes indistinguishable from a real deal
    // hub, and Mode: Catalog fallback can never be reported accurately.
    const pageType = entry.evidence.existingPageType === "category" ? "category" : "sale";

    qualifiedTargets.push({ rawUrl: verdict.url, normalizedUrl: verdict.url, pageType });
  }

  // ONE bulk call for every qualified target this run, regardless of how
  // many there are — see upsertVerifiedWatchTargets' own doc for why this
  // replaced a former per-target SELECT+upsert loop. Every target passed
  // here has already been verified by the SAME operation (evidence fetch +
  // DeepSeek WATCH + assessDealWatchTarget, above) — no re-fetch.
  // RESERVED_FOR_DEEPSEEK_AND_REGISTRATION guaranteed this budget.consume(2)
  // always has room, by construction (see the reservation above).
  let registered = 0;
  let registrationFailed = 0;

  if (qualifiedTargets.length > 0) {
    budget.consume(2, "watch-target-bulk-registration");

    const registrationOutcome = await upsertVerifiedWatchTargets(source.id, qualifiedTargets);

    if (registrationOutcome.status === "ok") {
      registered = registrationOutcome.result.created + registrationOutcome.result.promoted;
    } else {
      registrationFailed = qualifiedTargets.length;
    }
  }

  return {
    status: "ok",
    result: {
      candidatesAnalyzed: evidenceEntries.length,
      candidatesDeferred,
      budgetLimited,
      verdicts: outcome.verdicts,
      registered,
      failedFinalQualification,
      registrationFailed,
      usage: outcome.usage,
    },
  };
}
