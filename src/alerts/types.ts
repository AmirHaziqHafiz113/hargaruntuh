/**
 * Shared contracts for the price-alert engine — the foundation for letting
 * an anonymous visitor (no consumer account system exists yet, see this
 * module's own doc trail) ask to be emailed when a product's price moves.
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the DB-touching half of this engine (service.ts, evaluate-service.ts) is
 * server-only.
 */

export const PRICE_ALERT_TRIGGER_MODES = ["target_price", "any_price_drop", "new_all_time_low"] as const;
export type PriceAlertTriggerMode = (typeof PRICE_ALERT_TRIGGER_MODES)[number];

/**
 * pending_confirmation -> active -> (target_price only) triggered
 *                                 -> paused <-> active
 * any status except unsubscribed -> unsubscribed (terminal)
 *
 * See src/alerts/lifecycle.ts for the full transition table and rationale —
 * in particular why `triggered` is reachable ONLY by `target_price` mode
 * (a one-shot goal, once met) while `any_price_drop`/`new_all_time_low`
 * stay `active` after firing (repeating alerts).
 */
export const PRICE_ALERT_STATUSES = ["pending_confirmation", "active", "triggered", "paused", "unsubscribed"] as const;
export type PriceAlertStatus = (typeof PRICE_ALERT_STATUSES)[number];

/** One row of `price_alerts`, in application shape. Never sent to a browser client directly — every reader goes through server-side code that decides what a caller is actually allowed to see (e.g. a masked email in the admin table). */
export interface PriceAlert {
  id: string;
  email: string;
  productId: string;
  /** Null for a product-level alert (see src/alerts/lowest-price.ts) — set only for the optional listing-specific variant. */
  listingId: string | null;
  /** Set only when triggerMode is "target_price". */
  targetPrice: number | null;
  triggerMode: PriceAlertTriggerMode;
  status: PriceAlertStatus;
  confirmationExpiresAt: string | null;
  confirmedAt: string | null;
  lastTriggeredAt: string | null;
  createdAt: string;
  updatedAt: string;
}

// -----------------------------------------------------------------------------
// Evaluation
// -----------------------------------------------------------------------------

/** What the evaluation engine (src/alerts/evaluation.ts) needs to know about one alert — deliberately narrower than the full PriceAlert row. */
export interface AlertEvaluationInput {
  triggerMode: PriceAlertTriggerMode;
  targetPrice: number | null;
}

/**
 * The price facts a trigger decision needs. `previousPrice`/`allTimeLow` are
 * both null when there is no prior distinct observation yet — see
 * evaluation.ts's own "first observation never triggers" rule, the one this
 * type exists to make impossible to skip: a caller cannot pass "there was a
 * drop" without also being honest about whether history actually supports
 * that claim.
 */
export interface PriceStateContext {
  currentPrice: number;
  /** The immediately preceding DISTINCT observed price, or null if this is the first observation ever recorded. */
  previousDistinctPrice: number | null;
  /** The lowest price ever observed BEFORE this current observation, or null if this is the first observation ever recorded. */
  priorAllTimeLow: number | null;
}

export type AlertTriggerEventType = PriceAlertTriggerMode;

export interface AlertTriggerVerdict {
  triggered: boolean;
  eventType: AlertTriggerEventType;
  /** Human-readable, factual reason — never fabricated urgency. Set whether triggered or not, for observability. */
  reason: string;
}
