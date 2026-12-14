/**
 * Bounded, safe diagnostics for retail-discovery candidate processing —
 * production showed Tavily running successfully (query results, DeepSeek
 * matching calls) but gave no visibility into WHY each candidate was then
 * discarded before becoming a benchmark observation. These two log lines
 * are the ONLY place that gap is closed.
 *
 * Every field is a bounded enum, a hostname (never a full URL — no query
 * strings, no tracking parameters), a boolean, or a short fixed vocabulary
 * value. NEVER logged, anywhere in this module: full URLs, page HTML,
 * Tavily snippets/content, API keys, or DeepSeek prompts/responses — none
 * of those are even accepted as parameters here, so a caller cannot
 * accidentally pass one through.
 */

import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Optional in-memory tap on the diagnostic lines below, scoped to ONE async flow (AsyncLocalStorage, so concurrent
 * requests never see each other's events). A caller that wants a compact post-run summary (the Market Intelligence job)
 * wraps its acquisition in runWithDiscoverySink; with no sink open these functions behave exactly as before.
 * The sink only ever receives the same bounded fields that are logged — never URLs, bodies or headers.
 */
export interface DiscoverySink {
  candidate(input: LogCandidateOutcomeInput): void;
  summary(input: LogMarketDiscoverySummaryInput): void;
}

const sinkStorage = new AsyncLocalStorage<DiscoverySink>();

export function runWithDiscoverySink<T>(sink: DiscoverySink, fn: () => Promise<T>): Promise<T> {
  return sinkStorage.run(sink, fn);
}

export const CANDIDATE_REJECTION_REASONS = [
  "URL_FILTERED",
  "FETCH_FAILED",
  "EXTRACTION_FAILED",
  "NO_PRICE",
  "NON_MYR",
  "NOT_AVAILABLE",
  "NOT_PRODUCT_PAGE",
  "IDENTITY_LOW",
  "AI_DIFFERENT_PRODUCT",
  "AI_UNCERTAIN",
  "AI_UNAVAILABLE",
  "UNKNOWN_RETAILER_VERIFICATION_FAILED",
  "GENERIC_HOSTED_STORE",
  "OTHER_SAFE_REASON",
] as const;
export type CandidateRejectionReason = (typeof CANDIDATE_REJECTION_REASONS)[number];

/**
 * Safe, categorical reason a candidate page fetch failed (or parsed to nothing). Never carries a URL, header, body or
 * error message — only a fixed word (and an HTTP status class/code for http failures).
 */
export type FetchFailureCategory =
  | "fetch_http_401"
  | "fetch_http_403"
  | "fetch_http_404"
  | "fetch_http_429"
  | "fetch_http_4xx"
  | "fetch_http_5xx"
  | "fetch_http_other"
  | "fetch_timeout"
  | "fetch_redirect_rejected"
  | "fetch_network_error"
  | "fetch_request_headroom"
  | "fetch_budget_exhausted"
  | "fetch_unsupported_response"
  | "fetch_url_rejected"
  | "fetch_parse_failure";

export function categorizeFetchFailure(reason: string, httpStatus?: number): FetchFailureCategory {
  switch (reason) {
    case "http_error":
      if (httpStatus === 401 || httpStatus === 403 || httpStatus === 404 || httpStatus === 429) return `fetch_http_${httpStatus}`;
      if (httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500) return "fetch_http_4xx";
      if (httpStatus !== undefined && httpStatus >= 500 && httpStatus < 600) return "fetch_http_5xx";

      return "fetch_http_other";
    case "timeout":
      return "fetch_timeout";
    case "too_many_redirects":
    case "redirect_out_of_scope":
    case "redirect_missing_location":
      return "fetch_redirect_rejected";
    case "request_refused":
      return "fetch_request_headroom";
    case "budget_exhausted":
      return "fetch_budget_exhausted";
    case "unsupported_content_type":
    case "response_too_large":
      return "fetch_unsupported_response";
    case "invalid_url":
    case "out_of_scope":
      return "fetch_url_rejected";
    case "parse_failure":
      return "fetch_parse_failure";
    default:
      return "fetch_network_error";
  }
}

export type CandidateAiMatch = "SAME_PRODUCT" | "DIFFERENT_PRODUCT" | "UNCERTAIN" | "UNAVAILABLE" | "NOT_USED";
export type CandidateCredibility = "OFFICIAL_BRAND" | "KNOWN_RETAILER" | "UNKNOWN_RETAILER" | "VERIFIED_UNKNOWN_RETAILER";

export interface LogCandidateOutcomeInput {
  /** Hostname only — never the full URL (no path, no query string, no tracking parameters). */
  domain: string;
  /** Which discovery pass this candidate came from, e.g. "tavily_query_1", "tavily_query_2", "sitemap". */
  stage: string;
  outcome: "accepted" | "rejected";
  reason?: CandidateRejectionReason;
  identityConfidence?: "HIGH" | "MEDIUM" | "LOW";
  aiMatch?: CandidateAiMatch;
  pageConfirmation?: "confirmed_product" | "probable_product";
  pricePresent: boolean;
  availability?: "in_stock" | "out_of_stock" | "unknown";
  credibility?: CandidateCredibility;
  /** Fixed-vocabulary sub-reason: a FetchFailureCategory for fetch failures, or an identity cause (see classifyIdentityRejection). */
  detail?: string;
}

/** One safe, bounded log line per candidate decision — task section 4. */
export function logCandidateOutcome(input: LogCandidateOutcomeInput): void {
  try {
    sinkStorage.getStore()?.candidate(input);
  } catch {
    // A diagnostics tap must never affect matching.
  }

  console.log("[retail-discovery-candidate]", {
    domain: input.domain,
    stage: input.stage,
    outcome: input.outcome,
    reason: input.reason,
    identityConfidence: input.identityConfidence,
    aiMatch: input.aiMatch,
    pageConfirmation: input.pageConfirmation,
    pricePresent: input.pricePresent,
    availability: input.availability,
    credibility: input.credibility,
    detail: input.detail,
  });
}

export interface LogAcceptedObservationInput {
  /** Hostname only — never the full URL/query string. */
  domain: string;
  sourceType: string;
  price: number;
  identityResolution: "DETERMINISTIC_HIGH" | "AI_CONFIRMED_SAME_PRODUCT";
}

/** One safe summary log line per accepted observation — task section 5. */
export function logAcceptedObservation(input: LogAcceptedObservationInput): void {
  console.log("[retail-observation-accepted]", input);
}

/**
 * Production bug fix (task Part B section 10): DESSINI's Malaysia retail
 * page existed but the acquisition pipeline never found it — logCandidateOutcome
 * above already explains why any ONE candidate was rejected, but gave no
 * bird's-eye view of a whole DISCOVERY QUERY (how many raw results came
 * back, how many were accepted/rejected overall, and the single dominant
 * reason nothing came of it). This is that missing summary — one line per
 * discovery-provider call (e.g. one Tavily query), not per candidate.
 */
export const DISCOVERY_FINAL_REASONS = [
  "DOMAIN_FILTERED",
  "FETCH_FAILED",
  "PRICE_EXTRACTION_FAILED",
  "PRODUCT_MATCH_REJECTED",
  "CREDIBILITY_REJECTED",
  "NETWORK_BUDGET_EXHAUSTED",
  "ACCEPTED",
] as const;
export type DiscoveryFinalReason = (typeof DISCOVERY_FINAL_REASONS)[number];

export interface LogMarketDiscoverySummaryInput {
  /** A short, already-compact product-identity phrase (see tavily-retail-url-discovery.ts's buildCompactProductPhrase) — NEVER the raw Shopee SEO title, never a full URL/query string, never a Tavily snippet. */
  query: string;
  provider: string;
  resultCount: number;
  acceptedCandidateCount: number;
  rejectedCandidateCount: number;
  finalObservationCount: number;
  finalReason: DiscoveryFinalReason;
}

/** One safe, bounded summary log line per discovery-provider call — task section 10. */
export function logMarketDiscoverySummary(input: LogMarketDiscoverySummaryInput): void {
  try {
    sinkStorage.getStore()?.summary(input);
  } catch {
    // A diagnostics tap must never affect matching.
  }

  console.log("[shopee-market-discovery]", input);
}

/**
 * Maps the fine-grained per-candidate rejection vocabulary (above) onto the
 * coarser summary vocabulary this task asks for (task section 10's own
 * fixed list) — one place, so the summary log's `finalReason` always uses
 * exactly that vocabulary regardless of which detailed reason actually
 * fired.
 */
export function toDiscoveryFinalReason(reason: CandidateRejectionReason | null): DiscoveryFinalReason {
  switch (reason) {
    case "URL_FILTERED":
      return "DOMAIN_FILTERED";
    case "FETCH_FAILED":
    case "NOT_PRODUCT_PAGE":
      return "FETCH_FAILED";
    case "EXTRACTION_FAILED":
    case "NO_PRICE":
    case "NON_MYR":
      return "PRICE_EXTRACTION_FAILED";
    case "IDENTITY_LOW":
    case "AI_DIFFERENT_PRODUCT":
    case "AI_UNCERTAIN":
    case "AI_UNAVAILABLE":
    case "NOT_AVAILABLE":
      return "PRODUCT_MATCH_REJECTED";
    case "UNKNOWN_RETAILER_VERIFICATION_FAILED":
    case "GENERIC_HOSTED_STORE":
      return "CREDIBILITY_REJECTED";
    default:
      return "FETCH_FAILED";
  }
}
