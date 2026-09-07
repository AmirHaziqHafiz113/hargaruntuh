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
