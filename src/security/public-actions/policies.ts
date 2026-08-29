/**
 * Explicit, per-action rate-limit policies — every number below is an
 * initial MVP value with its own documented reasoning, never an arbitrary
 * magic constant (task's own "do not hard-code arbitrary numbers without
 * documenting them" requirement). Revisit once this site has real traffic
 * data to tune against; these are deliberately conservative starting
 * points, not the result of load testing.
 */

import type { RateLimitPolicy } from "./rate-limiter";
import type { PublicActionName } from "./types";

const ONE_MINUTE_MS = 60 * 1000;
const FIVE_MINUTES_MS = 5 * ONE_MINUTE_MS;
const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;

export const RATE_LIMIT_POLICIES: Record<PublicActionName, RateLimitPolicy> = {
  /**
   * "Low volume per visitor/IP/email combination" (task's own wording).
   * Keyed by normalized email only today (no IP capture wired — see
   * rate-limiter.ts's own privacy doc). 5 creation/renewal attempts per
   * hour is comfortably above any legitimate visitor's real usage (tracking
   * a handful of products on a shopping trip) while bounding how many
   * confirmation emails one address could ever trigger Cheapskit to
   * attempt sending in an hour, once a real provider exists.
   */
  price_alert_create: {
    action: "price_alert_create",
    scope: "email",
    limit: 5,
    windowMs: ONE_HOUR_MS,
  },

  /**
   * Governs INVALID confirmation-token attempts only (src/alerts/service.ts
   * skips this entirely for a token that turns out valid) — a global
   * budget, not per-visitor, since no visitor-identity signal exists yet
   * (see rate-limiter.ts's own doc on why "global" is the honest scope
   * here rather than inventing one). 30 invalid attempts per 5 minutes,
   * site-wide, is generous for the honest-mistake case (a stale bookmark,
   * a mistyped URL) while still bounding a sustained brute-force campaign
   * against the 256-bit token space (src/alerts/tokens.ts) — that token
   * entropy is the PRIMARY defense; this budget is defense-in-depth on top
   * of it, not the only thing standing between a guess and success.
   */
  alert_confirm_attempt: {
    action: "alert_confirm_attempt",
    scope: "global",
    limit: 30,
    windowMs: FIVE_MINUTES_MS,
  },

  /** Same reasoning and same initial numbers as alert_confirm_attempt — a separate policy entry (not a shared one) so the two can be tuned independently once real traffic exists. */
  alert_unsubscribe_attempt: {
    action: "alert_unsubscribe_attempt",
    scope: "global",
    limit: 30,
    windowMs: FIVE_MINUTES_MS,
  },

  /**
   * NEVER gates the redirect itself (src/app/go/[listingId]/route.ts) —
   * only whether ONE `affiliate_clicks` row gets written for this click.
   * Keyed by the public listing id (already in the URL, not visitor
   * identity) — this is burst/analytics-poisoning protection for a SINGLE
   * listing being hammered, not a per-visitor limit. 30 clicks/minute on
   * one listing is far above realistic organic traffic to a single deal
   * link (Cheapskit's whole catalog is a handful of listings today) while
   * bounding how many synthetic rows a script hammering one link could
   * write per minute.
   */
  go_click_tracking: {
    action: "go_click_tracking",
    scope: "listing",
    limit: 30,
    windowMs: ONE_MINUTE_MS,
  },
};
