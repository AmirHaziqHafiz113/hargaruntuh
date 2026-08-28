/**
 * Pure, provider-independent price-alert trigger evaluation. No database, no
 * network — src/alerts/evaluate-service.ts loads the actual price context
 * and calls this to decide.
 *
 * -----------------------------------------------------------------------------
 * Rules — read before changing
 * -----------------------------------------------------------------------------
 *   target_price:        trigger when currentPrice <= targetPrice.
 *   any_price_drop:      trigger only when currentPrice is GENUINELY lower
 *                         than the previous DISTINCT observed price.
 *   new_all_time_low:    trigger only when currentPrice is strictly below
 *                         every price observed before it.
 *
 * The one rule every mode except target_price shares: a listing's FIRST
 * observed price is not a "drop" and is not a "new low" relative to
 * anything — there is nothing to compare it against yet. PriceStateContext
 * (types.ts) makes this the caller's responsibility to be honest about:
 * `previousDistinctPrice`/`priorAllTimeLow` are null precisely when no such
 * history exists, and this module treats null as "cannot conclude a drop or
 * a new low occurred" rather than fabricating one. `target_price` is the one
 * exception — a fresh listing's very first observed price CAN legitimately
 * already satisfy a target, so that mode alone does not require history.
 */

import type { AlertEvaluationInput, AlertTriggerVerdict, PriceStateContext } from "./types";

function evaluateTargetPrice(input: AlertEvaluationInput, price: PriceStateContext): AlertTriggerVerdict {
  // input.targetPrice is guaranteed non-null for trigger_mode "target_price"
  // by the price_alerts_target_price_required CHECK constraint
  // (supabase/migrations/0014_price_alerts.sql) and by
  // src/alerts/target-price.ts's own validation at creation time.
  const targetPrice = input.targetPrice as number;
  const triggered = price.currentPrice <= targetPrice;

  return {
    triggered,
    eventType: "target_price",
    reason: triggered
      ? `Current price ${price.currentPrice} is at or below the target ${targetPrice}.`
      : `Current price ${price.currentPrice} has not yet reached the target ${targetPrice}.`,
  };
}

function evaluateAnyPriceDrop(price: PriceStateContext): AlertTriggerVerdict {
  if (price.previousDistinctPrice === null) {
    return {
      triggered: false,
      eventType: "any_price_drop",
      reason: "First observed price for this listing — not a drop, nothing to compare against yet.",
    };
  }

  const triggered = price.currentPrice < price.previousDistinctPrice;

  return {
    triggered,
    eventType: "any_price_drop",
    reason: triggered
      ? `Price dropped from ${price.previousDistinctPrice} to ${price.currentPrice}.`
      : `Price (${price.currentPrice}) did not drop below the previous distinct price (${price.previousDistinctPrice}).`,
  };
}

function evaluateNewAllTimeLow(price: PriceStateContext): AlertTriggerVerdict {
  if (price.priorAllTimeLow === null) {
    return {
      triggered: false,
      eventType: "new_all_time_low",
      reason: "First observed price for this listing — no prior history to be a new low against yet.",
    };
  }

  const triggered = price.currentPrice < price.priorAllTimeLow;

  return {
    triggered,
    eventType: "new_all_time_low",
    reason: triggered
      ? `New all-time low: ${price.currentPrice}, below the prior low of ${price.priorAllTimeLow}.`
      : `Price (${price.currentPrice}) is not below the prior all-time low (${price.priorAllTimeLow}).`,
  };
}

/** The one entry point: a factual trigger/no-trigger verdict for one alert against one price observation. Never fabricates history — see the module doc. */
export function evaluatePriceAlert(input: AlertEvaluationInput, price: PriceStateContext): AlertTriggerVerdict {
  switch (input.triggerMode) {
    case "target_price":
      return evaluateTargetPrice(input, price);
    case "any_price_drop":
      return evaluateAnyPriceDrop(price);
    case "new_all_time_low":
      return evaluateNewAllTimeLow(price);
  }
}
