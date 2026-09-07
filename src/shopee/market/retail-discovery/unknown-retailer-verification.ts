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
 */

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";

import { isExcludedResult } from "./domain-filter";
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
}

export interface VerifyUnknownRetailerResult {
  qualifies: boolean;
  /** Always populated — the specific reason for a rejection, or a short confirmation summary on success. Never references DeepSeek/AI; every check here is deterministic. */
  reason: string;
}

/**
 * Checks every deterministic requirement (task section 2) an UNKNOWN
 * domain's candidate page must clear to become `VERIFIED_UNKNOWN_RETAILER`
 * evidence. Never throws.
 */
export function verifyUnknownRetailerCandidate(input: VerifyUnknownRetailerInput): VerifyUnknownRetailerResult {
  if (!input.url.startsWith("https://")) {
    return { qualifies: false, reason: "Not served over HTTPS" };
  }

  const hostname = hostnameOf(input.url);

  if (hostname === null) {
    return { qualifies: false, reason: "Not a valid, parseable URL" };
  }

  if (isExcludedResult(input.url, input.title)) {
    return { qualifies: false, reason: "Marketplace/social/blog/forum/review page — never eligible" };
  }

  if (endsWithAny(hostname, GENERIC_HOSTED_STORE_SUFFIXES)) {
    return { qualifies: false, reason: "Generic hosted-store platform domain with no establishable independent merchant identity" };
  }

  let pathname: string;

  try {
    pathname = new URL(input.url).pathname;
  } catch {
    return { qualifies: false, reason: "Not a valid, parseable URL" };
  }

  if (classifyPageUrl(pathname).pageType !== "product") {
    return { qualifies: false, reason: "URL is not structurally product-specific" };
  }

  if (input.currency !== "MYR") {
    return { qualifies: false, reason: "Price is not denominated in MYR" };
  }

  if (input.availability === "out_of_stock") {
    return { qualifies: false, reason: "Product is not available/orderable" };
  }

  if (input.pageConfirmation !== "confirmed_product") {
    return { qualifies: false, reason: "Page does not show clear, corroborated commerce/product-purchase context" };
  }

  if (input.identityConfidence !== "HIGH") {
    return { qualifies: false, reason: "Product identity match is not high-confidence" };
  }

  return { qualifies: true, reason: "Passed every deterministic verification check" };
}
