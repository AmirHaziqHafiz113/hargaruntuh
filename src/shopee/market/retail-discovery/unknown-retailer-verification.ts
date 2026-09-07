/**
 * The deterministic gate an UNKNOWN_RETAILER-classified search-discovered candidate
 * must clear before it can become a `VERIFIED_UNKNOWN_RETAILER` observation
 * — task's "UNKNOWN RETAILER ≠ TRUSTED, but UNKNOWN RETAILER ≠
 * AUTOMATICALLY DISCARD" follow-up. Every check is structural/deterministic
 * — DeepSeek is never consulted here (task: "Do not use DeepSeek to decide
 * whether the shop is trustworthy").
 *
 * A candidate that fails ANY check here is discarded entirely — never
 * downgraded further, never partially trusted. This is a strict AND of
 * every signal, not a scored/weighted heuristic: a lower-trust evidence
 * tier should have a HIGHER acceptance bar than the already-trusted paths,
 * not a lower one.
 *
 * -----------------------------------------------------------------------------
 * Production incident fix — final match result, not the raw pre-AI confidence
 * -----------------------------------------------------------------------------
 * This gate used to require `identityConfidence === "HIGH"` outright, which
 * silently rejected every candidate retail-matching.ts had ALREADY accepted
 * via DeepSeek (deterministic MEDIUM + AI SAME_PRODUCT) — production logs
 * showed Tavily discovering 9+9 candidates and 7 successful DeepSeek
 * SAME_PRODUCT-or-not calls, yet the final benchmark stayed
 * MARKET_BENCHMARK_UNAVAILABLE, because every one of those AI-confirmed
 * matches was then re-rejected here for merely being "MEDIUM". This gate
 * now receives the FINAL match result explicitly — `identityConfidence`
 * PLUS `aiOutcome` (retail-matching.ts's `RetailMatchDecision.aiOutcome`,
 * never re-derived) — and accepts identity when EITHER:
 *   A. identityConfidence === "HIGH" (deterministic accept), OR
 *   B. identityConfidence === "MEDIUM" AND aiOutcome === "SAME_PRODUCT"
 *      (DeepSeek already resolved the ambiguity — that IS the successful
 *      identity verification; it is never re-litigated here).
 * LOW, MEDIUM+DIFFERENT_PRODUCT, MEDIUM+UNCERTAIN, and MEDIUM+AI-unavailable
 * all still reject — nothing about this weakens the bar beyond restoring
 * credit for a match DeepSeek already confirmed.
 */

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";

import { isExcludedResult } from "./domain-filter";
import type { CandidateRejectionReason } from "./diagnostics";
import type { AiMatchOutcome } from "../retail-matching";
import type { IdentityConfidence } from "../types";
import type { RetailCandidateAvailability, RetailCandidatePageConfirmation } from "../retail-types";

/** Generic e-commerce-platform storefronts where no independent merchant identity can be established from the domain alone (task: "not generic hosted-store domain if merchant identity cannot be established") — the SAME list domain-credibility.ts used before this feature existed a UNKNOWN/VERIFIED split, kept here since it's specifically about verification, not classification. */
const GENERIC_HOSTED_STORE_SUFFIXES = ["myshopify.com", "wixsite.com", "weebly.com", "blogspot.com", "wordpress.com", "linktr.ee", "sites.google.com"];

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function endsWithAny(hostname: string, suffixes: string[]): boolean {
  return suffixes.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

export interface VerifyUnknownRetailerInput {
  url: string;
  title: string;
  currency: string;
  availability: RetailCandidateAvailability;
  pageConfirmation: RetailCandidatePageConfirmation;
  identityConfidence: IdentityConfidence;
  /** The FINAL matching signal from retail-matching.ts's RetailMatchDecision — "NOT_USED" when the deterministic layer alone decided (HIGH or LOW). Required so this gate can tell "AI-confirmed MEDIUM" apart from a bare MEDIUM label, rather than re-deriving (and getting wrong) what AI resolution actually happened. */
  aiOutcome: AiMatchOutcome | "NOT_USED";
}

export type IdentityResolution = "DETERMINISTIC_HIGH" | "AI_CONFIRMED_SAME_PRODUCT";

export interface VerifyUnknownRetailerResult {
  qualifies: boolean;
  /** Always populated — the specific reason for a rejection, or a short confirmation summary on success. Never references DeepSeek/AI content; every check here is deterministic. */
  reason: string;
  /** Stable, log-safe rejection reason — undefined when `qualifies` is true. */
  reasonCode?: CandidateRejectionReason;
  /** Populated only when `qualifies` is true — which of the two acceptable identity paths (task section 2 A/B) this candidate took. */
  identityResolution?: IdentityResolution;
}

function isIdentityAccepted(identityConfidence: IdentityConfidence, aiOutcome: AiMatchOutcome | "NOT_USED"): IdentityResolution | null {
  if (identityConfidence === "HIGH") {
    return "DETERMINISTIC_HIGH";
  }

  if (identityConfidence === "MEDIUM" && aiOutcome === "SAME_PRODUCT") {
    return "AI_CONFIRMED_SAME_PRODUCT";
  }

  return null;
}

/**
 * Checks every deterministic requirement (task section 2) an UNKNOWN
 * domain's candidate page must clear to become `VERIFIED_UNKNOWN_RETAILER`
 * evidence. Never throws.
 */
export function verifyUnknownRetailerCandidate(input: VerifyUnknownRetailerInput): VerifyUnknownRetailerResult {
  if (!input.url.startsWith("https://")) {
    return { qualifies: false, reason: "Not served over HTTPS", reasonCode: "OTHER_SAFE_REASON" };
  }

  const hostname = hostnameOf(input.url);

  if (hostname === null) {
    return { qualifies: false, reason: "Not a valid, parseable URL", reasonCode: "OTHER_SAFE_REASON" };
  }

  if (isExcludedResult(input.url, input.title)) {
    return { qualifies: false, reason: "Marketplace/social/blog/forum/review page — never eligible", reasonCode: "URL_FILTERED" };
  }

  if (endsWithAny(hostname, GENERIC_HOSTED_STORE_SUFFIXES)) {
    return { qualifies: false, reason: "Generic hosted-store platform domain with no establishable independent merchant identity", reasonCode: "GENERIC_HOSTED_STORE" };
  }

  let pathname: string;

  try {
    pathname = new URL(input.url).pathname;
  } catch {
    return { qualifies: false, reason: "Not a valid, parseable URL", reasonCode: "OTHER_SAFE_REASON" };
  }

  if (classifyPageUrl(pathname).pageType !== "product") {
    return { qualifies: false, reason: "URL is not structurally product-specific", reasonCode: "NOT_PRODUCT_PAGE" };
  }

  if (input.currency !== "MYR") {
    return { qualifies: false, reason: "Price is not denominated in MYR", reasonCode: "NON_MYR" };
  }

  if (input.availability === "out_of_stock") {
    return { qualifies: false, reason: "Product is not available/orderable", reasonCode: "NOT_AVAILABLE" };
  }

  if (input.pageConfirmation !== "confirmed_product") {
    return { qualifies: false, reason: "Page does not show clear, corroborated commerce/product-purchase context", reasonCode: "NOT_PRODUCT_PAGE" };
  }

  const identityResolution = isIdentityAccepted(input.identityConfidence, input.aiOutcome);

  if (!identityResolution) {
    const reasonCode: CandidateRejectionReason =
      input.identityConfidence === "LOW"
        ? "IDENTITY_LOW"
        : input.aiOutcome === "DIFFERENT_PRODUCT"
          ? "AI_DIFFERENT_PRODUCT"
          : input.aiOutcome === "UNAVAILABLE"
            ? "AI_UNAVAILABLE"
            : "AI_UNCERTAIN";

    return { qualifies: false, reason: "Product identity match was not accepted (neither deterministic HIGH nor AI-confirmed SAME_PRODUCT)", reasonCode };
  }

  return { qualifies: true, reason: "Passed every deterministic verification check", identityResolution };
}
