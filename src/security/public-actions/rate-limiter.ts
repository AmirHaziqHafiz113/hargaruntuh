/**
 * The generic rate-limit interface every business service depends on.
 * Pure types only — no implementation here (see in-memory-rate-limiter.ts
 * for the one implementation this task ships).
 *
 * -----------------------------------------------------------------------------
 * Identity/scope — the privacy boundary
 * -----------------------------------------------------------------------------
 * Cheapskit intentionally avoids storing IP addresses (see
 * affiliate_clicks' own privacy contract, src/lib/go/record-click.ts). This
 * interface's `identifier` continues that: it is ALWAYS a value the caller
 * already has a legitimate reason to hold (a normalized email already being
 * written to `price_alerts`, a public listing id already in the URL, or the
 * literal string "global" for a site-wide budget) — never a raw IP, never a
 * device/browser fingerprint, and never anything persisted to a database
 * table by this boundary itself (an implementation MAY be backed by
 * something durable later — a KV namespace, a Durable Object — but that
 * store holds only the identifier + a counter, on a short TTL, for rate
 * limiting alone; it does not become a second visitor-identity system).
 *
 * If a future policy genuinely needs per-visitor identity beyond what a
 * caller already legitimately holds, the intended design (not implemented
 * here — no Cloudflare runtime API for this is verified/available in this
 * project yet) is: read Cloudflare's request-scoped IP transiently inside
 * the Worker (`request.headers.get("cf-connecting-ip")` /
 * `request.cf`), combine it with a rotating (e.g. daily) server-side-only
 * HMAC key via `crypto.subtle` to produce a short-lived keyed hash, use
 * THAT as `identifier`, and never persist the raw IP or the hash itself
 * beyond the rate-limit counter's own short TTL. No fingerprinting
 * (browser/device signals) is ever in scope.
 */

import type { PublicActionCheckResult, PublicActionName } from "./types";

/**
 * How `identifier` is composed for a given policy — documentation only
 * (nothing in this interface enforces it), but every RATE_LIMIT_POLICIES
 * entry declares one so a call site's chosen identifier can be checked
 * against what the policy actually expects.
 *
 *   - "email"   — a normalized email address the caller is already
 *                 collecting for the feature itself (price_alert_create).
 *   - "listing" — a public listing id, already present in the request URL,
 *                 not visitor identity at all (go_click_tracking).
 *   - "global"  — one shared budget, no visitor identity whatsoever
 *                 (alert_confirm_attempt / alert_unsubscribe_attempt's
 *                 invalid-token-attempt budgets — see src/alerts/service.ts).
 */
export type RateLimitScope = "email" | "listing" | "global";

export interface RateLimitPolicy {
  action: PublicActionName;
  scope: RateLimitScope;
  /** Requests allowed within one window before further ones are denied. */
  limit: number;
  windowMs: number;
}

export interface RateLimitCheckInput {
  action: PublicActionName;
  /** Already-safe per RateLimitScope's own doc — never a raw IP, never persisted by this boundary. */
  identifier: string;
  now?: Date;
}

export interface PublicActionRateLimiter {
  /**
   * Atomically checks AND consumes one unit of `policy`'s budget for
   * `input.identifier` — never a check-then-separately-consume two-step,
   * which would race under concurrent requests. Must never throw: an
   * implementation-level failure (a KV/Durable Object call erroring, a
   * timeout) resolves to `{allowed: false, reason: "unavailable"}` so a
   * caller's own fail-open/fail-closed decision is made once, at the
   * call site, not duplicated inside every implementation.
   */
  checkAndConsume(input: RateLimitCheckInput, policy: RateLimitPolicy): Promise<PublicActionCheckResult>;

  /**
   * Whether this implementation is safe to rely on in the real, distributed
   * Cloudflare Workers production deployment — NOT whether it currently
   * works at all. The in-memory implementation always returns false here:
   * it is correct and useful for tests/local dev, but each Worker isolate
   * has its own memory, so a limit "shared" across isolates is not actually
   * shared at all. A caller MAY still use it (rate limiting is a
   * defense-in-depth layer, not the sole protection for any action in this
   * codebase), but should not advertise a security guarantee that depends
   * on it. See the task's own "production readiness check" requirement.
   */
  isProductionReady(): boolean;
}
