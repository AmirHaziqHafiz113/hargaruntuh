/**
 * Content angles. An angle is offered ONLY when stored evidence supports it; this module never invents urgency,
 * lowest-ever, limited-stock or market claims. The chosen angle is the highest-priority supported one.
 */

import { MARKETING } from "./config";
import type { AngleChoice, MarketingAngle, MarketingDealFacts, VerifiedEconomics } from "./types";

const rm = (value: number): string => `RM${value.toLocaleString("en-MY", { maximumFractionDigits: 2 })}`;

export function chooseAngle(facts: MarketingDealFacts, economics: VerifiedEconomics): AngleChoice | null {
  const supported: Array<{ angle: MarketingAngle; evidence: string }> = [];
  const add = (angle: MarketingAngle, evidence: string) => supported.push({ angle, evidence });

  if (economics.historicalLow === "all_time_observed") add("HISTORICAL_LOW", "Cheapskit's own meaningful price history shows this is the lowest price it has observed.");
  else if (economics.historicalLow === "90_day") add("HISTORICAL_LOW", "Cheapskit's meaningful price history shows this is the lowest price in the last 90 days.");

  if (economics.belowMarketRm !== null && economics.belowMarketPct !== null && economics.marketMedian !== null) {
    add("BELOW_MARKET", `Independent Malaysian retailer evidence puts the typical price at ${rm(economics.marketMedian)}; this is ${rm(economics.belowMarketRm)} (${economics.belowMarketPct}%) below it.`);
  }

  if (economics.savingRm !== null && economics.savingRm >= MARKETING.BIG_RM_SAVING) add("BIG_RM_SAVING", `Verified saving of ${rm(economics.savingRm)} against an independent reference.`);
  if (economics.savingPct !== null && economics.savingPct >= MARKETING.BIG_PERCENT) add("BIG_PERCENT_DISCOUNT", `Verified ${economics.savingPct}% below an independent reference.`);

  if (facts.currentPrice >= MARKETING.PREMIUM_PRICE && (economics.savingRm ?? 0) >= MARKETING.PREMIUM_MIN_SAVING) add("PREMIUM_DEAL", `Higher-priced item (${rm(facts.currentPrice)}) with a verified ${rm(economics.savingRm ?? 0)} saving.`);

  if (economics.savingPct !== null && economics.savingPct >= MARKETING.PRICE_DROP_MIN_PCT && economics.reference !== null) add("PRICE_DROP", `Price is ${economics.savingPct}% below its independent reference (${rm(economics.reference)}).`);

  if ((facts.clicks30d ?? 0) >= MARKETING.POPULAR_CLICKS_30D) add("POPULAR_PRODUCT", `${facts.clicks30d} Cheapskit visitors clicked this product in the last 30 days.`);

  if (economics.lowStock) add("LIMITED_STOCK", "The listing itself reports low stock.");

  if (supported.length === 0 && economics.savingPct !== null && economics.savingPct >= MARKETING.MIN_SAVING_PCT) add("VALUE_PICK", `Verified ${economics.savingPct}% saving on a well-evidenced deal.`);

  if (supported.length === 0) return null;

  // Priority is the order evidence was added above (strongest claim first), except LIMITED_STOCK which only leads when
  // nothing stronger exists — a scarcity note is a weaker reason to click than a verified price fact.
  const best = supported[0];

  return { angle: best.angle, evidence: supported.filter((entry) => entry.angle === best.angle).map((entry) => entry.evidence), supported: [...new Set(supported.map((entry) => entry.angle))] };
}
