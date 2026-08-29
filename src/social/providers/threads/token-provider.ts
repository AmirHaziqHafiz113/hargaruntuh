/**
 * ThreadsAccessTokenProvider — mirrors src/social/providers/x/token-provider.ts's
 * own shape and reasoning exactly. Server-only: only this file reads the
 * actual THREADS_ACCESS_TOKEN value.
 *
 * -----------------------------------------------------------------------------
 * Why there is no refresh implementation here — read before adding one
 * -----------------------------------------------------------------------------
 * Unlike X (a separate refresh_token that mints a new access_token),
 * Threads has no separate refresh token at all: refreshing IS replacing
 * the long-lived access token's own value in place
 * (GET https://graph.threads.net/refresh_access_token?grant_type=th_refresh_token&access_token=...
 * — official Meta for Developers docs, see docs/social-publishing-setup.md)
 * — the response is a NEW access_token string that must be used for every
 * subsequent call, and the token must be at least 24 hours old and not yet
 * expired to be eligible.
 *
 * That NEW value has nowhere durable to be written back to: Cheapskit
 * reads THREADS_ACCESS_TOKEN from a Cloudflare Worker environment
 * variable/secret, and a running Worker cannot rewrite its own secret at
 * request time. Implementing "refresh" here without a real place to
 * persist the result would either silently keep using the STALE token
 * (making the refresh call pointless) or require inventing a fake
 * persistence layer — this task's own "If durable token replacement is
 * required, document the missing persistence boundary instead of
 * pretending environment variables can be mutated at runtime" instruction
 * rules out both. See docs/social-publishing-setup.md for the
 * production-readiness requirement this leaves behind.
 *
 * EnvThreadsAccessTokenProvider therefore only ever reads the CURRENT
 * THREADS_ACCESS_TOKEN value — it will simply stop working once that
 * token expires (up to 60 days after it was last issued/refreshed),
 * exactly as documented.
 */

import "server-only";

export interface ThreadsAccessTokenProvider {
  /** Null when no token is configured — the caller (ThreadsPublisher) treats this as "unavailable". */
  getAccessToken(): Promise<string | null>;
}

interface ThreadsAccessTokenEnv {
  THREADS_ACCESS_TOKEN?: string;
  [key: string]: string | undefined;
}

export class EnvThreadsAccessTokenProvider implements ThreadsAccessTokenProvider {
  constructor(private readonly env: ThreadsAccessTokenEnv = process.env) {}

  async getAccessToken(): Promise<string | null> {
    const token = this.env.THREADS_ACCESS_TOKEN;

    return typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
  }
}
