/**
 * Explainable 0-100 marketing score. Deliberately NOT the deal score: it measures how worthwhile a PUBLIC POST is.
 * Every component carries its points, maximum and a note citing the fact behind it; penalties are listed separately.
 */

import { MARKETING } from "./config";
import type { MarketingDealFacts, MarketingScore, ScoreComponent, VerifiedEconomics } from "./types";

const HOUR_MS = 3_600_000;
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const r1 = (value: number): number => Math.round(value * 10) / 10;

function component(key: string, label: string, points: number, max: number, note: string): ScoreComponent {
  return { key, label, points: r1(clamp(points, 0, max)), max, note };
}

export interface ScoreInput {
  facts: MarketingDealFacts;
  economics: VerifiedEconomics;
  now: Date;
  /** Hours since this product was last posted anywhere; null = never in the history window. */
  hoursSinceProductPost: number | null;
  /** Penalties produced by fatigue.ts. */
  penalties: ScoreComponent[];
}

export function computeMarketingScore(input: ScoreInput): MarketingScore {
  const { facts, economics, now } = input;
  const intel = facts.intelligence;
  const max = MARKETING.SCORE_MAX;

  // Deal strength: how convincing the independent evidence is.
  const historyPts = economics.historicalLow === "all_time_observed" ? 20 : economics.historicalLow === "90_day" ? 15 : intel?.historicalPosition === "near_90d_low" ? 9 : intel?.historicalPosition === "below_90d_median" ? 4 : 0;
  const marketPts = economics.belowMarketRm !== null ? 6 + (intel && intel.marketRetailerCount >= 2 ? 4 : 0) : 0;
  const dealStrength = component("dealStrength", "Deal strength", historyPts + marketPts, max.dealStrength, `history ${historyPts}, market ${marketPts} (position ${intel?.historicalPosition ?? "n/a"}, ${intel?.marketRetailerCount ?? 0} retailer(s))`);

  // Audience appeal: recognisable brand/model, useful category, real demand.
  const category = (facts.category ?? "").toLowerCase();
  const appealParts = [
    facts.brand ? 6 : 0,
    MARKETING.POPULAR_CATEGORY_HINTS.some((hint) => category.includes(hint)) ? 5 : 0,
    (facts.clicks30d ?? 0) >= MARKETING.POPULAR_CLICKS_30D ? 4 : 0,
  ];
  const audienceAppeal = component("audienceAppeal", "Audience appeal", appealParts.reduce((a, b) => a + b, 0), max.audienceAppeal, `brand ${appealParts[0]}, category ${appealParts[1]}, demand ${appealParts[2]}`);

  // Savings value: absolute RM (log-dampened) and percentage, from verified economics only.
  const rmPts = economics.savingRm !== null ? (10 * Math.log10(1 + economics.savingRm)) / Math.log10(1 + 500) : economics.belowMarketRm !== null ? (6 * Math.log10(1 + economics.belowMarketRm)) / Math.log10(1 + 500) : 0;
  const pctPts = economics.savingPct !== null ? economics.savingPct / 3 : economics.belowMarketPct !== null ? economics.belowMarketPct / 4 : 0;
  const savingsValue = component("savingsValue", "Savings value", clamp(rmPts, 0, 10) + clamp(pctPts, 0, 10), max.savingsValue, `RM saving ${economics.savingRm ?? economics.belowMarketRm ?? 0}, ${economics.savingPct ?? economics.belowMarketPct ?? 0}%`);

  // Confidence in the deal.
  const conf = intel?.dealConfidence === "VERY_HIGH" ? 15 : intel?.dealConfidence === "HIGH" ? 11 : intel?.dealConfidence === "MEDIUM" ? 6 : 0;
  const confidence = component("confidence", "Confidence", conf, max.confidence, `deal confidence ${intel?.dealConfidence ?? "n/a"}`);

  // Freshness: newer deals first, decaying to zero at the freshness limit.
  const ageH = (now.getTime() - Date.parse(facts.dealCreatedAt)) / HOUR_MS;
  const freshness = component("freshness", "Freshness", max.freshness * (1 - clamp(ageH, 0, MARKETING.MAX_DEAL_AGE_HOURS) / MARKETING.MAX_DEAL_AGE_HOURS), max.freshness, `deal is ${Math.max(0, Math.round(ageH))}h old`);

  // Urgency: only from a real, stored expiry.
  const untilExpiryH = facts.expiresAt ? (Date.parse(facts.expiresAt) - now.getTime()) / HOUR_MS : null;
  const urgencyPts = untilExpiryH === null || untilExpiryH <= 0 ? 0 : untilExpiryH <= 24 ? max.urgency : untilExpiryH <= 72 ? 2.5 : 0;
  const urgency = component("urgency", "Urgency", urgencyPts, max.urgency, untilExpiryH === null ? "no stored expiry" : `expires in ${Math.round(untilExpiryH)}h`);

  // Novelty: has this product been promoted lately?
  const since = input.hoursSinceProductPost;
  const noveltyPts = since === null ? max.novelty : since > 24 * 14 ? 5 : since > 24 * 10 ? 2 : 0;
  const novelty = component("novelty", "Novelty", noveltyPts, max.novelty, since === null ? "not posted in the history window" : `last posted ${Math.round(since / 24)}d ago`);

  const components = [dealStrength, audienceAppeal, savingsValue, confidence, freshness, urgency, novelty];

  // Evidence/stock penalties computed here (fatigue penalties come in via input).
  const penalties: ScoreComponent[] = [...input.penalties];

  if (facts.stock === "unknown") penalties.push({ key: "lowStockConfidence", label: "Low stock confidence", points: 3, max: 3, note: "stock status unknown" });
  if (intel && intel.marketRetailerCount === 0 && economics.historicalLow === null) penalties.push({ key: "weakEvidence", label: "Weak evidence", points: 8, max: 8, note: "no independent retailer corroboration and no historical-low signal" });

  const total = components.reduce((sum, c) => sum + c.points, 0) - penalties.reduce((sum, c) => sum + c.points, 0);

  return { total: r1(clamp(total, 0, 100)), components, penalties };
}
