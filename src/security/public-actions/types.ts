/**
 * Shared contracts for the public abuse-protection foundation
 * (src/security/public-actions/*, src/security/turnstile/*). Pure types
 * only — no database, no network, no Cloudflare-specific API. Every
 * business service (src/alerts/service.ts, src/lib/go/click-policy.ts, ...)
 * depends on THESE types, never on a Cloudflare binding or the Turnstile
 * siteverify shape directly — that is the whole point of this boundary
 * (task's own "business services must not know Cloudflare-specific APIs
 * directly").
 */

/**
 * The one result shape every check in this boundary returns — rate
 * limiting, human verification, or a future policy this task doesn't name
 * yet. `reason` is only ever one of these three safe, generic values: never
 * a raw provider error code, never anything that could help an attacker
 * distinguish "wrong token" from "you're rate limited" from "the feature
 * isn't configured" in a way that would aid enumeration or evasion.
 *
 *   - "rate_limited"        — a PublicActionRateLimiter denied the request.
 *   - "verification_failed" — a HumanVerificationProvider denied the
 *                              request (missing/invalid/expired token, or a
 *                              provider-reported failure).
 *   - "unavailable"         — the underlying check could not run at all
 *                              (not configured, provider unreachable,
 *                              timed out). Callers decide per-feature
 *                              whether "unavailable" means "fail open" or
 *                              "fail closed" — this boundary never decides
 *                              that itself. See each call site's own doc.
 */
export interface PublicActionCheckResult {
  allowed: boolean;
  reason?: "rate_limited" | "verification_failed" | "unavailable";
}

/**
 * The closed set of public actions this foundation currently protects.
 * Adding a new protected action means adding a name here AND a policy in
 * policies.ts — deliberately not an arbitrary string, so a call site can
 * never key a rate limit off a typo'd action name that silently never
 * matches its intended policy.
 */
export const PUBLIC_ACTION_NAMES = [
  "price_alert_create",
  "alert_confirm_attempt",
  "alert_unsubscribe_attempt",
  "go_click_tracking",
] as const;

export type PublicActionName = (typeof PUBLIC_ACTION_NAMES)[number];
