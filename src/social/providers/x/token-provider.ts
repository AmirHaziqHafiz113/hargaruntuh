/**
 * XAccessTokenProvider — the abstraction XPublisher depends on, never
 * `process.env` directly (task section 4's own "do not tightly couple the
 * publisher to process.env" instruction). Server-only: only this file ever
 * reads the actual X_ACCESS_TOKEN VALUE (src/social/providers/x/config.ts
 * only checks presence — see that file's own split rationale, mirroring
 * src/security/turnstile/{config,secret}.ts).
 *
 * -----------------------------------------------------------------------------
 * Why there is no refresh implementation here — read before adding one
 * -----------------------------------------------------------------------------
 * X's OAuth 2.0 refresh grant (POST https://api.x.com/2/oauth2/token,
 * grant_type=refresh_token — official docs.x.com OAuth 2.0 guide) can
 * return a NEW refresh_token that replaces the one just used (standard
 * OAuth 2.0 refresh-token-rotation behavior per RFC 6749 §6, and commonly
 * documented as X's actual behavior) — meaning a successful refresh
 * requires PERSISTING that new value somewhere durable for the NEXT
 * refresh to work, or every second refresh attempt fails.
 *
 * Cheapskit has no such durable store today: X_REFRESH_TOKEN is a
 * Cloudflare Worker environment variable/secret, and a running Worker
 * cannot rewrite its own secrets at request time (that needs a separate,
 * privileged call to the Cloudflare API/dashboard, which this codebase does
 * not have and this task does not add). Implementing "refresh" without
 * that persistence would either (a) silently reuse the same now-invalidated
 * refresh_token on the next attempt and fail, or (b) require inventing a
 * fake persistence layer — this task's own "If X refresh-token rotation
 * requires durable token persistence and the current Cheapskit architecture
 * does not yet safely support it, DO NOT fake it" instruction rules out
 * both. See docs/social-publishing-setup.md for the production-readiness
 * requirement this leaves behind.
 *
 * EnvXAccessTokenProvider therefore only ever reads the CURRENT
 * X_ACCESS_TOKEN value — it will simply stop working once that token
 * expires, exactly as documented. That is the honest, current capability,
 * not a bug to route around here.
 */

import "server-only";

export interface XAccessTokenProvider {
  /** Null when no token is configured — the caller (XPublisher) treats this as "unavailable", the same as an unconfigured provider. */
  getAccessToken(): Promise<string | null>;
}

interface XAccessTokenEnv {
  X_ACCESS_TOKEN?: string;
  [key: string]: string | undefined;
}

/** Reads the currently-configured token from environment/secrets only — never refreshes, never persists anything. */
export class EnvXAccessTokenProvider implements XAccessTokenProvider {
  constructor(private readonly env: XAccessTokenEnv = process.env) {}

  async getAccessToken(): Promise<string | null> {
    const token = this.env.X_ACCESS_TOKEN;

    return typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
  }
}
