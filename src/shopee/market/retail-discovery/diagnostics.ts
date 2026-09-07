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
}

/** One safe, bounded log line per candidate decision — task section 4. */
export function logCandidateOutcome(input: LogCandidateOutcomeInput): void {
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
