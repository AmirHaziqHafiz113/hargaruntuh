/**
 * The generic human-verification interface business services depend on —
 * provider-neutral, so nothing outside src/security/turnstile/ ever
 * imports Cloudflare Turnstile types directly. Pure type only; see
 * src/security/turnstile/provider.ts for the one implementation this task
 * ships.
 */

import type { PublicActionCheckResult } from "./types";

export interface HumanVerificationProvider {
  /**
   * `token` is whatever the client-side widget produced (Turnstile's
   * `cf-turnstile-response` value today) — `null`/`undefined`/empty are all
   * valid "no token supplied" inputs, never a caller error. Must never
   * throw: a provider-level failure (network error, timeout, malformed
   * response) resolves to `{allowed: false, reason: "unavailable"}`, the
   * same fail-closed shape as "not configured" — see each implementation's
   * own doc for why fail-closed is the right default for THIS interface
   * (unlike a rate limiter, which most callers treat as best-effort
   * defense-in-depth, an unresolved human-verification check must never
   * silently resolve to "allowed").
   */
  verify(token: string | null | undefined, now?: Date): Promise<PublicActionCheckResult>;
}
