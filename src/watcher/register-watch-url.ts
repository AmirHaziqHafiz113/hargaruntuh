/**
 * registerWatchUrl — the "Add Watch URL" admin action's core logic (Watcher
 * V2/V3 follow-up: a known, admin-verified deal hub like Senheng's
 * /hot-deals/ can be permanently stuck at page_type='other', or entirely
 * outside bounded discovery's crawl footprint — see discover.ts/classify.ts's
 * own docs for why rediscovery can never fix that on its own). This lets an
 * admin register a SPECIFIC, already-known URL directly, bypassing bounded/
 * heuristic discovery entirely, while still verifying it with one real fetch
 * through the exact same pipeline the Watch Diagnostic and the real watcher
 * use before ever writing anything.
 *
 * Deliberately does NOT import requireAdmin(), FormData, or revalidatePath —
 * same split as discovery-runner.ts: the caller
 * (src/lib/admin/retailers/watch-url-actions.ts) owns authentication and
 * presentation, this module owns resolution + verification + persistence.
 *
 * One fetch only per call. Never throws — every failure mode resolves to a
 * typed result, same "degrade, never fail" posture as inspectWatchPage.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { createSingleFetchBudget, safeFetchText, type SafeFetchFailureReason } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { upsertManualWatchUrl } from "@/ingestion/adapters/web-crawl/discovery/repository";
import { isWithinSourceScope, normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { assessDealWatchTarget } from "./assess-watch-target";
import { extractDealPageProductSignals } from "./product-card-extractor";

export type RegisterWatchUrlResult =
  | { status: "source_not_found" }
  | { status: "unsupported_source_type" }
  | { status: "source_inactive" }
  | { status: "invalid_configuration" }
  | { status: "invalid_url"; reason: string }
  | { status: "out_of_scope"; reason: string }
  | { status: "fetch_failed"; reason: SafeFetchFailureReason; httpStatus?: number }
  | { status: "not_watchable"; reason: string }
  | { status: "error" }
  | { status: "registered"; pageId: string; created: boolean; promoted: boolean };

export interface RegisterWatchUrlInput {
  dataSourceId: string;
  rawUrl: string;
}

const ACCEPTED_CONTENT_TYPES = ["text/html", "application/xhtml+xml"];

interface SourceRow {
  id: string;
  source_type: string;
  is_active: boolean;
  configuration: unknown;
}

async function loadSource(dataSourceId: string): Promise<SourceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("id, source_type, is_active, configuration")
    .eq("id", dataSourceId)
    .maybeSingle();

  if (error) {
    console.error("[register-watch-url] source lookup failed:", error.message);

    return null;
  }

  return (data as SourceRow | null) ?? null;
}

export async function registerWatchUrl(input: RegisterWatchUrlInput): Promise<RegisterWatchUrlResult> {
  const source = await loadSource(input.dataSourceId);

  if (!source) {
    return { status: "source_not_found" };
  }

  if (source.source_type !== WEB_CRAWL_SOURCE_TYPE) {
    return { status: "unsupported_source_type" };
  }

  if (!source.is_active) {
    return { status: "source_inactive" };
  }

  const configuration = parseWebCrawlConfiguration(source.configuration);

  if (!configuration) {
    return { status: "invalid_configuration" };
  }

  const normalized = normalizeCandidateUrl(input.rawUrl, configuration.rootUrl);

  if (!normalized.ok) {
    return { status: "invalid_url", reason: normalized.reason };
  }

  if (!isWithinSourceScope(normalized.value.hostname, configuration.hostname)) {
    return { status: "out_of_scope", reason: `${normalized.value.hostname} is not part of this source's website` };
  }

  const fetchResult = await safeFetchText({
    url: normalized.value.href,
    scopeHostname: configuration.hostname,
    acceptedContentTypes: ACCEPTED_CONTENT_TYPES,
    // Production bug fix (task section 5): a fresh, OPERATION-SCOPED
    // budget allocated right here, every call — never shared with a
    // discovery/scout run's own budget, never a module-level counter.
    // Previously hardcoded to `{ remaining: 1 }`, which was only enough
    // for a URL that resolves with ZERO redirects — safeFetchText spends
    // one unit per redirect hop, so any realistic retailer URL with even
    // one redirect (http->https, www normalization, a CDN/WAF redirect)
    // exhausted this on the very first hop and refused the second,
    // reported to the admin as "Couldn't fetch that page: budget
    // exhausted" for a page that fetches completely normally in a
    // browser. createSingleFetchBudget derives the correct, still-small,
    // still-bounded size from the SAME maxRedirects value passed below —
    // never unlimited, never reused across requests.
    budget: createSingleFetchBudget(DEFAULT_DISCOVERY_LIMITS.maxRedirects),
    timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
    maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
    maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    operation: "manual_validation",
  });

  if (!fetchResult.ok) {
    return { status: "fetch_failed", reason: fetchResult.reason, httpStatus: fetchResult.httpStatus };
  }

  let hostname: string;
  let pathname = "/";

  try {
    const finalUrl = new URL(fetchResult.url);

    hostname = finalUrl.hostname;
    pathname = finalUrl.pathname;
  } catch {
    return { status: "invalid_url", reason: "Malformed final URL" };
  }

  const { productLinkCount, structuredProductCount } = extractDealPageProductSignals(fetchResult.text, fetchResult.url, hostname);
  const qualification = assessDealWatchTarget({ pathname, productLinkCount, structuredProductCount });

  if (!qualification.watchable) {
    return { status: "not_watchable", reason: qualification.reason };
  }

  const outcome = await upsertManualWatchUrl({
    dataSourceId: source.id,
    rawUrl: input.rawUrl,
    normalizedUrl: normalized.value.href,
  });

  if (outcome.status === "error") {
    return { status: "error" };
  }

  return {
    status: "registered",
    pageId: outcome.result.id,
    created: outcome.result.created,
    promoted: outcome.result.promoted,
  };
}
