/**
 * Deterministic post-generation claim validation. Prompts are NOT trusted: whatever produced a piece of copy
 * (a template or DeepSeek), every price, percentage and factual phrase in it is checked against the verified economics.
 * A single violation makes the copy unpublishable.
 */

import { MARKETING } from "./config";
import type { ClaimViolation, MarketingPlatform, ValidationResult, VerifiedEconomics } from "./types";

export interface ClaimFacts {
  currentPrice: number;
  economics: VerifiedEconomics;
  /** True only when the stored reference is an official RRP (so "RRP" wording is legitimate). */
  rrpAvailable: boolean;
  /** True only when real click demand backs the word "popular". */
  popularSupported: boolean;
  destinationUrl: string;
  platform: MarketingPlatform;
}

const MAX_LENGTH: Record<MarketingPlatform, number> = { x: MARKETING.X_MAX_LENGTH, threads: MARKETING.THREADS_MAX_LENGTH };

const RM_PATTERN = /rm\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/gi;
const PERCENT_PATTERN = /(\d{1,3}(?:\.\d+)?)\s?%/g;
const URL_PATTERN = /https?:\/\/[^\s)]+/gi;

const near = (a: number, b: number, tolerance: number): boolean => Math.abs(a - b) <= tolerance;

export function validateCopy(text: string, facts: ClaimFacts): ValidationResult {
  const violations: ClaimViolation[] = [];
  const add = (code: string, detail: string) => violations.push({ code, detail });
  const lower = text.toLowerCase();
  const e = facts.economics;

  if (text.trim().length === 0) add("empty", "Copy is empty.");
  if (text.length > MAX_LENGTH[facts.platform]) add("too_long", `Copy is ${text.length} characters; ${facts.platform} allows ${MAX_LENGTH[facts.platform]}.`);

  // --- numbers -------------------------------------------------------------------------------------------------
  const allowedAmounts = [facts.currentPrice, e.reference, e.savingRm, e.marketMedian, e.belowMarketRm].filter((value): value is number => value !== null);

  for (const match of text.matchAll(RM_PATTERN)) {
    const amount = Number(match[1].replace(/,/g, ""));

    if (!allowedAmounts.some((allowed) => near(amount, allowed, 0.51))) add("unsupported_amount", `RM${match[1]} is not supported by the verified figures.`);
  }

  const allowedPercents = [e.savingPct, e.belowMarketPct].filter((value): value is number => value !== null);

  for (const match of text.matchAll(PERCENT_PATTERN)) {
    const percent = Number(match[1]);

    if (!allowedPercents.some((allowed) => near(percent, allowed, 1))) add("unsupported_percent", `${match[1]}% is not supported by the verified figures.`);
  }

  // A "% off / % cheaper" claim must come from the matching metric, not the other one.
  if (/%\s*(cheaper|below)\s+(than\s+)?(the\s+)?(market|other|elsewhere)/.test(lower) && e.belowMarketPct === null) add("unsupported_market_claim", "A below-market percentage was claimed without market evidence.");

  // --- price-history claims -----------------------------------------------------------------------------------
  if (/\b(best price|lowest price in malaysia|cheapest in malaysia|cheapest online|cheapest anywhere|lowest anywhere)\b/.test(lower)) add("unprovable_best_price", "Best/cheapest-in-market claims cannot be proven.");

  if (/\b(lowest|cheapest|all[- ]time low|record low)\b/.test(lower)) {
    const ninetyDay = /90[- ]day|three months|3 months/.test(lower);
    const allTime = /\bever\b|all[- ]time|record low|on record|tracked|we'?ve (seen|tracked)|history/.test(lower);

    if (ninetyDay && e.historicalLow === null) add("unsupported_historical_low", "A 90-day-low claim needs meaningful price history showing it.");
    else if (!ninetyDay && allTime && e.historicalLow !== "all_time_observed") add("unsupported_historical_low", "A lowest-ever/all-time claim needs history showing the lowest observed price.");
    else if (!ninetyDay && !allTime && e.historicalLow === null) add("unsupported_historical_low", "A lowest-price claim needs stored price history showing it.");
  }

  // --- market / reference claims ------------------------------------------------------------------------------
  if (/(below|under|cheaper than)\s+(the\s+)?(market|other (retailers|stores|shops)|elsewhere|competitors?)|market (price|average|median)|\bother (malaysian )?(retailers|stores|shops)\b|\belsewhere\b/.test(lower) && e.belowMarketRm === null) {
    add("unsupported_market_claim", "A below-market claim needs independent retailer evidence.");
  }

  if (/\b(original price|marked down from|slashed from|crossed[- ]out|strike[- ]?through)\b/.test(lower)) add("seller_price_claim", "A seller's own original/strike-through price must not be presented as a reference.");
  if (/\b(rrp|msrp|official price|retail price)\b/.test(lower) && !facts.rrpAvailable) add("unsupported_rrp", "RRP wording requires a stored official RRP.");
  if (/\b(usual|typical|normal|regular) price\b/.test(lower) && e.reference === null && e.marketMedian === null) add("unsupported_reference", "A usual/typical-price claim needs an independent reference.");

  // --- scarcity, urgency, demand ------------------------------------------------------------------------------
  if (/\b(selling fast|flying off|almost (sold|gone)|sells? out|hot seller|going fast)\b/.test(lower)) add("fabricated_demand", "Demand/scarcity-velocity claims cannot be evidenced.");
  if (/\b(limited stock|low stock|few left|last (few|pieces?|units?)|running out|while stocks? last|stocks? (is|are) (low|limited))\b/.test(lower) && !e.lowStock) add("fabricated_scarcity", "A limited-stock claim needs the listing to report low stock.");
  if (/\b(today only|ends? (tonight|today|soon)|last chance|last day|hurry|don'?t miss|act fast|countdown|flash sale|limited[- ]time|expires? (today|tonight|soon))\b/.test(lower) && !e.endsWithin24h) add("fabricated_urgency", "An urgency claim needs a real stored expiry within 24 hours.");
  if (/\b(popular|trending)\b/.test(lower) && !facts.popularSupported) add("unsupported_popularity", "A popularity claim needs real click demand.");
  if (/\b(bestsellers?|best[- ]selling|viral|top[- ]rated|everyone|must[- ]have)\b/.test(lower)) add("unprovable_popularity", "Bestseller/viral/top-rated claims cannot be evidenced.");

  // --- offers and guarantees we have no data for --------------------------------------------------------------
  if (/\b(free shipping|free delivery|cod|voucher|coupon|promo code|cashback|bundle|free gift)\b/.test(lower)) add("unsupported_offer", "Shipping, voucher and gift offers are not part of the stored evidence.");
  if (/\bguarantee[ds]?\b|100% (original|authentic|legit)/.test(lower)) add("unsupported_guarantee", "Guarantees cannot be made.");

  // --- link integrity -----------------------------------------------------------------------------------------
  const urls: string[] = text.match(URL_PATTERN) ?? [];

  if (!urls.includes(facts.destinationUrl)) add("missing_link", "The Cheapskit link is missing.");
  if (urls.some((url) => url !== facts.destinationUrl)) add("foreign_url", "Copy contains a link other than the Cheapskit destination.");
  if ((text.match(/#\w+/g) ?? []).length > 4) add("too_many_hashtags", "More than 4 hashtags.");

  return { valid: violations.length === 0, violations };
}
