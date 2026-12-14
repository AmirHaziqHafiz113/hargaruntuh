/**
 * Duplicate / fatigue control. Time-windowed and graded: the same deal and the same product are suppressed hard,
 * merchant and category exposure only subtract score. A genuinely major new price drop bypasses the product/deal
 * cooldown, so a product is never muted forever.
 *
 * Only posts that actually exposed (or will expose) the product count: drafts that were rejected/cancelled do not.
 */

import { MARKETING } from "./config";
import type { FatigueResult, MarketingDealFacts, PriorPost, ScoreComponent } from "./types";

const HOUR_MS = 3_600_000;
const COUNTING_STATUSES = new Set(["draft", "pending_review", "approved", "scheduled", "publishing", "published", "failed"]);

const hoursSince = (iso: string, now: Date): number => (now.getTime() - Date.parse(iso)) / HOUR_MS;

export function hoursSinceProductPost(facts: MarketingDealFacts, history: readonly PriorPost[], now: Date): number | null {
  const times = history.filter((post) => post.productId === facts.productId && COUNTING_STATUSES.has(post.status)).map((post) => hoursSince(post.at, now));

  return times.length === 0 ? null : Math.min(...times);
}

export function evaluateFatigue(facts: MarketingDealFacts, history: readonly PriorPost[], platform: string | null, now: Date): FatigueResult {
  const cfg = MARKETING.FATIGUE;
  const counted = history.filter((post) => COUNTING_STATUSES.has(post.status));
  const penalties: ScoreComponent[] = [];
  const warnings: string[] = [];

  const sameDeal = counted.filter((post) => post.dealId === facts.dealId && (platform === null || post.platform === platform) && hoursSince(post.at, now) < cfg.SAME_DEAL_HOURS);
  const sameProduct = counted.filter((post) => post.productId === facts.productId && (platform === null || post.platform === platform));
  const recentProduct = sameProduct.filter((post) => hoursSince(post.at, now) < cfg.SAME_PRODUCT_HARD_HOURS);
  const softProduct = sameProduct.filter((post) => {
    const h = hoursSince(post.at, now);

    return h >= cfg.SAME_PRODUCT_HARD_HOURS && h < cfg.SAME_PRODUCT_SOFT_HOURS;
  });

  // Major new price drop: compared with the LOWEST price any recent post advertised for this product.
  const priorPrices = [...sameDeal, ...recentProduct, ...softProduct].map((post) => post.priceAtPost).filter((price): price is number => price !== null);
  const lowestPosted = priorPrices.length > 0 ? Math.min(...priorPrices) : null;
  const majorDrop =
    lowestPosted !== null &&
    lowestPosted - facts.currentPrice >= cfg.MAJOR_DROP_RM &&
    ((lowestPosted - facts.currentPrice) / lowestPosted) * 100 >= cfg.MAJOR_DROP_PCT;

  let suppress = false;
  let reason: string | null = null;
  let bypassed = false;

  if (sameDeal.length > 0) {
    if (majorDrop) {
      bypassed = true;
      warnings.push("Same deal was posted recently, but the price has dropped substantially since — cooldown bypassed.");
    } else {
      suppress = true;
      reason = "Same deal already posted on this platform within the last 7 days.";
    }
  } else if (recentProduct.length > 0) {
    if (majorDrop) {
      bypassed = true;
      warnings.push("Product was posted in the last 3 days, but the price has dropped substantially since — cooldown bypassed.");
    } else {
      suppress = true;
      reason = "Same product already posted on this platform within the last 3 days.";
    }
  } else if (softProduct.length > 0 && !majorDrop) {
    penalties.push({ key: "recentProductPost", label: "Recent product post", points: cfg.SAME_PRODUCT_SOFT_PENALTY, max: cfg.SAME_PRODUCT_SOFT_PENALTY, note: "product posted within the last 10 days" });
    warnings.push("Product was posted within the last 10 days (score penalty).");
  }

  if (sameDeal.length > 0 && !suppress) {
    penalties.push({ key: "duplicateExposure", label: "Duplicate exposure", points: 10, max: 10, note: "deal posted before; allowed only because of a major price drop" });
  }

  const merchantPosts = facts.merchant ? counted.filter((post) => post.merchant === facts.merchant && hoursSince(post.at, now) < cfg.MERCHANT_WINDOW_HOURS).length : 0;
  if (merchantPosts > 0) {
    const points = Math.min(cfg.MERCHANT_PENALTY_MAX, merchantPosts * cfg.MERCHANT_PENALTY_PER_POST);

    penalties.push({ key: "recentMerchantPost", label: "Recent merchant posts", points, max: cfg.MERCHANT_PENALTY_MAX, note: `${merchantPosts} post(s) for ${facts.merchant} in 24h` });
  }

  const categoryPosts = facts.category ? counted.filter((post) => post.category === facts.category && hoursSince(post.at, now) < cfg.CATEGORY_WINDOW_HOURS).length : 0;
  if (categoryPosts >= 2) {
    const points = Math.min(cfg.CATEGORY_PENALTY_MAX, categoryPosts * cfg.CATEGORY_PENALTY_PER_POST);

    penalties.push({ key: "recentCategorySaturation", label: "Category saturation", points, max: cfg.CATEGORY_PENALTY_MAX, note: `${categoryPosts} post(s) in ${facts.category} in 24h` });
    warnings.push(`${categoryPosts} recent posts in this category — diversity penalty applied.`);
  }

  return { suppress, reason, bypassedCooldown: bypassed, penalties, warnings };
}
