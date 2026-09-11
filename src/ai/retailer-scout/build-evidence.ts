/**
 * Builds bounded, structured evidence (Part E) for a prefiltered set of
 * candidate pages — ONE real fetch per candidate, reusing the exact same
 * safeFetchText -> extractDealPageProductSignals pipeline
 * register-watch-url.ts already trusts for "verify a single page". No DOM
 * parser, no raw HTML ever leaves this module — every field on the
 * returned evidence is a bounded count, a capped sample array, or a
 * length-capped string.
 *
 * A fetch failure for one candidate simply drops that candidate from the
 * batch (never fails the whole Scout run) — same "degrade per-item"
 * posture as discovery/watcher code.
 */

import "server-only";

import { DEFAULT_DISCOVERY_LIMITS } from "@/ingestion/adapters/web-crawl/discovery/config";
import { createSingleFetchBudget, safeFetchText, type FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import type { DiscoveredPageRow } from "@/ingestion/adapters/web-crawl/discovery/repository";

import { extractDealPageProductSignals } from "@/watcher/product-card-extractor";

import { MAX_PAGE_TITLE_LENGTH, MAX_SAMPLE_DISCOUNTS, MAX_SAMPLE_PRODUCT_TITLES } from "./config";
import type { RetailerScoutCandidateEvidence } from "./types";

/** Kept alongside each evidence entry so run-retailer-scout.ts can run the deterministic assessDealWatchTarget gate later WITHOUT a second fetch. */
export interface ScoutEvidenceEntry {
  evidence: RetailerScoutCandidateEvidence;
  pathname: string;
}

export interface BuildScoutEvidenceInput {
  candidates: DiscoveredPageRow[];
  hostname: string;
}

const ACCEPTED_CONTENT_TYPES = ["text/html", "application/xhtml+xml"];
const TITLE_TAG_PATTERN = /<title[^>]*>([\s\S]*?)<\/title>/i;

function decodeBasicEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function extractPageTitle(html: string): string | null {
  const match = html.match(TITLE_TAG_PATTERN);

  if (!match) {
    return null;
  }

  const decoded = decodeBasicEntities(match[1].replace(/\s+/g, " "));

  if (decoded.length === 0) {
    return null;
  }

  return decoded.length > MAX_PAGE_TITLE_LENGTH ? `${decoded.slice(0, MAX_PAGE_TITLE_LENGTH - 1)}…` : decoded;
}

/**
 * Fetches every prefiltered candidate (bounded to candidates.length LOGICAL
 * fetches — never more, since the caller has already capped the list at
 * MAX_AI_SCOUT_CANDIDATES) and derives Part E's compact evidence shape from
 * each successfully-fetched page.
 *
 * Production bug fix (same class as register-watch-url.ts's "budget
 * exhausted" incident, section 5): `safeFetchText` spends one budget unit
 * PER REDIRECT HOP, not once per logical candidate. A budget sized to
 * exactly `candidates.length` meant an EARLY candidate's own redirect
 * (http->https, www normalization — common for real retailer pages) could
 * silently starve a LATER candidate's fetch, dropping it from evidence for
 * a reason that had nothing to do with how many candidates were requested.
 * `createSingleFetchBudget(maxRedirects)` per candidate, summed, keeps the
 * exact same "bounded to this candidate list, never more" ceiling while
 * actually allowing every candidate its own full redirect allowance.
 */
export async function buildScoutEvidence(input: BuildScoutEvidenceInput): Promise<ScoutEvidenceEntry[]> {
  const perCandidateBudget = createSingleFetchBudget(DEFAULT_DISCOVERY_LIMITS.maxRedirects).remaining;
  const budget: FetchBudget = { remaining: input.candidates.length * perCandidateBudget };
  const entries: ScoutEvidenceEntry[] = [];

  for (const candidate of input.candidates) {
    const fetchResult = await safeFetchText({
      url: candidate.normalizedUrl,
      scopeHostname: input.hostname,
      acceptedContentTypes: ACCEPTED_CONTENT_TYPES,
      budget,
      timeoutMs: DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs,
      maxRedirects: DEFAULT_DISCOVERY_LIMITS.maxRedirects,
      maxResponseBytes: DEFAULT_DISCOVERY_LIMITS.maxResponseBytes,
      operation: "discovery",
    });

    if (!fetchResult.ok) {
      continue;
    }

    let pathname = "/";

    try {
      pathname = new URL(fetchResult.url).pathname;
    } catch {
      continue;
    }

    const { signals, productLinkCount, structuredProductCount } = extractDealPageProductSignals(
      fetchResult.text,
      fetchResult.url,
      input.hostname
    );

    const sampleProductTitles: string[] = [];
    const sampleDiscounts: number[] = [];
    let discountBadgeCount = 0;

    for (const signal of signals) {
      if (signal.title && sampleProductTitles.length < MAX_SAMPLE_PRODUCT_TITLES && !sampleProductTitles.includes(signal.title)) {
        sampleProductTitles.push(signal.title);
      }

      if (signal.discountPercent !== null) {
        discountBadgeCount += 1;

        if (sampleDiscounts.length < MAX_SAMPLE_DISCOUNTS && !sampleDiscounts.includes(signal.discountPercent)) {
          sampleDiscounts.push(signal.discountPercent);
        }
      }
    }

    entries.push({
      pathname,
      evidence: {
        url: candidate.normalizedUrl,
        pathname,
        pageTitle: extractPageTitle(fetchResult.text),
        existingPageType: candidate.pageType,
        productLinkCount,
        structuredProductCount,
        productSignalCount: signals.length,
        sampleProductTitles,
        discountBadgeCount,
        sampleDiscounts,
        anchorText: null,
        discoveryMethod: candidate.discoveryMethod,
      },
    });
  }

  return entries;
}
