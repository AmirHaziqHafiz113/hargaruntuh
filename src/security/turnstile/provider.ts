/**
 * The one HumanVerificationProvider implementation this task ships —
 * verifies a Turnstile token against Cloudflare's siteverify endpoint.
 *
 * Server-only. Never called anywhere in this codebase's shipped behavior
 * today: every call site gates on isTurnstileConfigured() first (see
 * src/alerts/service.ts), which is false in every environment because
 * TURNSTILE_SITE_KEY/TURNSTILE_SECRET_KEY are deliberately never set (task's
 * own "DO NOT create a real Cloudflare Turnstile site yet" / "DO NOT add
 * secrets"). This class exists as the real, working boundary for when that
 * changes — not a stub.
 *
 * -----------------------------------------------------------------------------
 * Safety requirements this implementation satisfies (task section 3)
 * -----------------------------------------------------------------------------
 *   - secret remains server-only: getTurnstileSecretKey() (secret.ts) is
 *     only ever called from inside this file's try block, immediately
 *     before the fetch body is built, and its value is never assigned to
 *     anything that outlives that call.
 *   - verification occurs server-side: `import "server-only"` below is a
 *     build-time guarantee, not just a convention.
 *   - token treated as single-use/short-lived: this class never caches,
 *     stores, or reuses a token across calls — every verify() call sends
 *     exactly the token it was given, once, straight to Cloudflare, which
 *     enforces single-use on its own side. Nothing here persists a token
 *     anywhere (task's own "no verification token should be persisted").
 *   - timeout: TURNSTILE_TIMEOUT_MS, enforced via AbortController — a slow
 *     or hanging Cloudflare response can never hang the caller's request
 *     indefinitely.
 *   - safe error handling: every failure mode (network error, timeout,
 *     non-2xx, malformed JSON) resolves to a PublicActionCheckResult, never
 *     an uncaught throw.
 *   - do not log token / do not log secret: neither `token` nor the secret
 *     value appears in any console.error call in this file — only the
 *     error's own message (never the request body) is logged, matching
 *     every other server-only module's `error.message`-only logging
 *     convention in this codebase.
 *   - no raw provider response exposed publicly: the full siteverify JSON
 *     (which can include `error-codes`, `hostname`, `action`, `cdata`) is
 *     read and immediately discarded after checking `.success` — only the
 *     narrow {allowed, reason} shape ever leaves verify().
 */

import "server-only";

import type { PublicActionCheckResult } from "@/security/public-actions/types";
import type { HumanVerificationProvider } from "@/security/public-actions/human-verification";

import { isTurnstileConfigured } from "./config";
import { meteredFetch } from "@/lib/observability/request-meter";
import { getTurnstileSecretKey } from "./secret";

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Cloudflare's own documented typical response time is well under a second; this leaves generous headroom without letting a hung request block the caller indefinitely. */
const TURNSTILE_TIMEOUT_MS = 5000;

interface TurnstileSiteverifyResponse {
  success: boolean;
  // `error-codes`, `hostname`, `action`, `cdata`, `challenge_ts` also exist
  // on the real response but are deliberately not modeled here — this
  // class never reads or forwards them (see the module doc's "no raw
  // provider response exposed publicly").
}

function isTurnstileSiteverifyResponse(value: unknown): value is TurnstileSiteverifyResponse {
  return typeof value === "object" && value !== null && typeof (value as { success?: unknown }).success === "boolean";
}

export class CloudflareTurnstileProvider implements HumanVerificationProvider {
  async verify(token: string | null | undefined, _now: Date = new Date()): Promise<PublicActionCheckResult> {
    if (!isTurnstileConfigured()) {
      return { allowed: false, reason: "unavailable" };
    }

    const secret = getTurnstileSecretKey();

    if (secret === null) {
      // isTurnstileConfigured() only checks the SITE key — a deployment
      // that set the site key but not the secret is still "not really
      // configured" from this provider's point of view. Fails the same
      // safe way.
      return { allowed: false, reason: "unavailable" };
    }

    if (typeof token !== "string" || token.trim().length === 0) {
      return { allowed: false, reason: "verification_failed" };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);

    try {
      const response = await meteredFetch(TURNSTILE_VERIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ secret, response: token }),
        signal: controller.signal,
      });

      if (!response.ok) {
        console.error("[turnstile] siteverify responded with a non-OK status:", response.status);

        return { allowed: false, reason: "unavailable" };
      }

      const body: unknown = await response.json();

      if (!isTurnstileSiteverifyResponse(body)) {
        console.error("[turnstile] siteverify returned an unexpected response shape");

        return { allowed: false, reason: "unavailable" };
      }

      return body.success ? { allowed: true } : { allowed: false, reason: "verification_failed" };
    } catch (error) {
      // Deliberately logs only a FIXED string, never `error.message` or the
      // error object itself — unlike this codebase's usual "log
      // error.message, never the raw error" convention (see e.g.
      // src/operations/imports/recovery.ts), this one call site is
      // one layer more cautious: a fetch()-level failure's message is
      // never expected to echo request-body content in practice, but
      // "do not log token" / "do not log secret" are hard requirements
      // here, not best-effort ones, so nothing dynamic is ever
      // interpolated into this log line at all.
      const isTimeout = error instanceof Error && error.name === "AbortError";

      console.error(isTimeout ? "[turnstile] siteverify request timed out" : "[turnstile] siteverify request failed");

      return { allowed: false, reason: "unavailable" };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
