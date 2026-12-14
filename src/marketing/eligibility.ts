/**
 * Deterministic marketing eligibility: "is this deal safe and sensible to talk about publicly?". Runs BEFORE any
 * content generation and before AI. Deal QUALITY gates (Stage 11 safety, real evidence) are hard blockers; MARKETING
 * VALUE (is it worth a post) is the score + threshold, kept separate in plan.ts.
 */

import { MARKETING } from "./config";
import { hasPromotableSaving } from "./economics";
import type { EligibilityCode, EligibilityResult, MarketingDealFacts, VerifiedEconomics } from "./types";

const HOUR_MS = 3_600_000;
const ageHours = (iso: string | null, now: Date): number => (iso ? (now.getTime() - Date.parse(iso)) / HOUR_MS : Number.POSITIVE_INFINITY);

export function checkMarketingEligibility(facts: MarketingDealFacts, economics: VerifiedEconomics, now: Date): EligibilityResult {
  const blockers: EligibilityCode[] = [];
  const reasons: string[] = [];
  const warnings: string[] = [];

  const block = (code: EligibilityCode, reason: string) => {
    blockers.push(code);
    reasons.push(reason);
  };

  if (facts.dealStatus !== "active") block("deal_not_active", `Deal status is "${facts.dealStatus}", not active.`);
  if (Date.parse(facts.startsAt) > now.getTime()) block("deal_not_started", "Deal has not started yet.");
  if (facts.expiresAt && Date.parse(facts.expiresAt) <= now.getTime()) block("deal_expired", "Deal has expired.");
  if (facts.stock === "out_of_stock") block("out_of_stock", "The listing is out of stock.");
  if (!facts.hasDestination) block("missing_destination", "The listing has no affiliate or product URL to send people to.");
  if (!facts.productSlug) block("missing_product_slug", "The product has no public Cheapskit page to link to.");
  if (!facts.hasImage) block("missing_image", "No product image is available for the post.");

  const intel = facts.intelligence;

  if (!intel) {
    block("no_intelligence_snapshot", "No price-intelligence evidence is stored for this deal.");
  } else {
    if (!intel.safeForAutomatedActivation) block("stage11_unsafe", `Price intelligence marked this deal unsafe${intel.unsafeReasons.length ? `: ${intel.unsafeReasons[0]}` : ""}.`);
    if (economics.reference === null && economics.historicalLow === null && economics.marketMedian === null) {
      block("no_independent_reference", "No independent reference price or market/history evidence supports a claim (a seller's own original price does not count).");
    }
    if (intel.confidence === "LOW" || intel.confidence === "INSUFFICIENT" || intel.dealConfidence === "LOW" || intel.dealConfidence === "INSUFFICIENT") {
      block("low_confidence", `Evidence confidence is too low (${intel.confidence}/${intel.dealConfidence}).`);
    }
    if (ageHours(intel.computedAt, now) > MARKETING.MAX_SNAPSHOT_AGE_HOURS) block("stale_evidence", "The price-intelligence evidence is older than the allowed window.");
  }

  if (ageHours(facts.listingLastSeenAt, now) > MARKETING.MAX_LISTING_STALE_HOURS) block("stale_price", "The listing price has not been confirmed recently.");
  if (ageHours(facts.dealCreatedAt, now) > MARKETING.MAX_DEAL_AGE_HOURS) block("stale_deal", "The deal is too old to promote as new.");
  if (!hasPromotableSaving(economics) && blockers.length === 0) block("no_real_saving", "No independently supported saving is large enough to promote.");

  if (facts.stock === "unknown") warnings.push("Stock status is unknown — no availability claim will be made.");
  if (!facts.brand) warnings.push("Product brand is unknown — weaker audience appeal.");
  if (facts.managementSource === "manual") warnings.push("Deal is manually managed.");

  return { eligible: blockers.length === 0, blockers, reasons, warnings };
}
