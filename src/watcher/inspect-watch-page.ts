/**
 * inspectWatchPage — the "Inspect Watch Page" admin diagnostic (Watcher V2
 * follow-up: real Senheng deal hubs are returning productsSeen=0, and we
 * need to know WHY before touching architecture). Server-only.
 *
 * Deliberately NOT checkDealWatchPage: this performs exactly ONE
 * safeFetchText() request against an admin-supplied URL and reports every
 * intermediate signal the watcher's existing extraction/qualification
 * pipeline produces — it never persists anything (no discovered_pages
 * write, no fingerprint write, no `not_watchable` flip) and it never reads
 * or requires an existing `discovered_pages` row. A qualification result is
 * still computed and reported (via the SAME assessDealWatchTarget the real
 * check uses), but purely for display.
 *
 * Reuses the exact same building blocks checkDealWatchPage does:
 *   - safeFetchText (fetch)
 *   - extractDealPageProductSignals (product-card-extractor.ts)
 *   - assessDealWatchTarget (assess-watch-target.ts)
 * plus two diagnostic-only additions that do NOT feed the real watcher:
 *   - countJsonLdEntities (raw JSON-LD Product/ItemList tally)
 *   - classifyWatchPageRendering / auditEmbeddedProductData (rendering-classification.ts)
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { createSingleFetchBudget, safeFetchText, type SafeFetchFailureReason } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";
import type { AvailabilityStatus } from "@/ingestion/adapters/web-crawl/types";

import { assessDealWatchTarget } from "./assess-watch-target";
import { countJsonLdEntities } from "./jsonld-entity-count";
import { extractDealPageProductSignals } from "./product-card-extractor";
import { auditEmbeddedProductData, classifyWatchPageRendering, type EmbeddedDataAudit, type RenderingAssessment } from "./rendering-classification";

export interface WatchPageDiagnosticSignal {
  url: string;
  title: string | null;
  currentPrice: number | null;
  referencePrice: number | null;
  availability: AvailabilityStatus | null;
  discountPercent: number | null;
}

export type WatchPageDiagnosticResult =
  | { status: "invalid_url"; requestedUrl: string; reason: string }
  | { status: "fetch_failed"; requestedUrl: string; reason: SafeFetchFailureReason; httpStatus?: number }
  | {
      status: "ok";
      requestedUrl: string;
      finalUrl: string;
      contentType: string;
      responseBytes: number;
      productLinkCount: number;
      jsonLdProductCount: number;
      jsonLdItemListCount: number;
      /** Distinct, URL-deduped structured signals — the same count the real watcher qualifies against. */
      structuredProductCount: number;
      /** Total distinct WatchProductSignal records (structured + bare-link) the real extractor would produce. */
      totalSignals: number;
      /** First 25 signals only — display evidence, not a full dump. */
      signals: WatchPageDiagnosticSignal[];
      qualification: { watchable: boolean; reason: string };
      rendering: RenderingAssessment;
      embeddedDataAudit: EmbeddedDataAudit;
    };

const ACCEPTED_CONTENT_TYPES = ["text/html", "application/xhtml+xml"];
const MAX_DISPLAYED_SIGNALS = 25;

/**
 * Runs the diagnostic against one admin-supplied URL. Never throws — every
 * failure mode (malformed URL, fetch failure) resolves to a typed result,
 * same "degrade, never fail" posture as checkDealWatchPage. Read-only: no
 * database call of any kind happens in this module.
 */
export async function inspectWatchPage(rawUrl: string): Promise<WatchPageDiagnosticResult> {
  const normalized = normalizeCandidateUrl(rawUrl, rawUrl);

  if (!normalized.ok) {
    return { status: "invalid_url", requestedUrl: rawUrl, reason: normalized.reason };
  }

  const fetchResult = await safeFetchText({
    url: normalized.value.href,
    // No configured retailer hostname to scope against — an ad hoc admin
    // diagnostic URL IS the scope, same reasoning safeFetchText's own doc
    // gives for the initial robots.txt/root fetch.
    scopeHostname: null,
    acceptedContentTypes: ACCEPTED_CONTENT_TYPES,
    budget: createSingleFetchBudget(DEFAULT_DISCOVERY_LIMITS.maxRedirects),
    timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
    maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
    maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
    operation: "watch_page",
  });

  if (!fetchResult.ok) {
    return { status: "fetch_failed", requestedUrl: rawUrl, reason: fetchResult.reason, httpStatus: fetchResult.httpStatus };
  }

  let hostname: string;
  let pathname = "/";

  try {
    const finalUrl = new URL(fetchResult.url);

    hostname = finalUrl.hostname;
    pathname = finalUrl.pathname;
  } catch {
    return { status: "invalid_url", requestedUrl: rawUrl, reason: "Malformed final URL" };
  }

  const { signals, productLinkCount, structuredProductCount } = extractDealPageProductSignals(fetchResult.text, fetchResult.url, hostname);
  const { productCount: jsonLdProductCount, itemListCount: jsonLdItemListCount } = countJsonLdEntities(fetchResult.text);
  const qualification = assessDealWatchTarget({ pathname, productLinkCount, structuredProductCount });
  const rendering = classifyWatchPageRendering(fetchResult.text, structuredProductCount, productLinkCount);
  const embeddedDataAudit = auditEmbeddedProductData(fetchResult.text);

  return {
    status: "ok",
    requestedUrl: rawUrl,
    finalUrl: fetchResult.url,
    contentType: fetchResult.contentType,
    responseBytes: new TextEncoder().encode(fetchResult.text).length,
    productLinkCount,
    jsonLdProductCount,
    jsonLdItemListCount,
    structuredProductCount,
    totalSignals: signals.length,
    signals: signals.slice(0, MAX_DISPLAYED_SIGNALS),
    qualification,
    rendering,
    embeddedDataAudit,
  };
}
