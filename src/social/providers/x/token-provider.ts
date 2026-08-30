/**
 * XAccessTokenProvider — the abstraction XPublisher depends on, never
 * `process.env` or the credential repository directly. Two
 * implementations:
 *
 *   - EnvXAccessTokenProvider: reads a static X_ACCESS_TOKEN env var only,
 *     never refreshes. Kept as a legacy/local-development path and as
 *     DurableXAccessTokenProvider's own fallback when no durable OAuth
 *     credential has ever been connected.
 *
 *   - DurableXAccessTokenProvider (the default XPublisher now uses): reads
 *     the durable, encrypted credential this task's OAuth connect flow
 *     writes (src/social/publishing/credentials/repository.ts), decrypts
 *     it, and refreshes proactively when close to expiry — persisting any
 *     rotated tokens back atomically.
 *
 * -----------------------------------------------------------------------------
 * Precedence (task section 9 — "do not create ambiguous behavior")
 * -----------------------------------------------------------------------------
 *   1. A durable OAuth credential row exists AND its access token
 *      decrypts successfully -> use it (refreshing first if it is close
 *      to/past expiry).
 *   2. No durable credential row exists at all (never connected, or
 *      disconnected and cleared) -> fall back to the static legacy
 *      X_ACCESS_TOKEN env var, if present.
 *   3. A durable credential row EXISTS but its access token cannot be
 *      decrypted (SOCIAL_TOKEN_ENCRYPTION_KEY missing, rotated, or wrong)
 *      -> unavailable (null). Deliberately does NOT fall back to the
 *      legacy token in this case: a broken durable credential is a real,
 *      distinct problem (most likely the encryption key changed) that a
 *      silent fallback to a possibly-forgotten static token would mask
 *      rather than surface.
 *
 * -----------------------------------------------------------------------------
 * Refresh behavior (task section 10)
 * -----------------------------------------------------------------------------
 * Refreshes when within X_OAUTH_REFRESH_BUFFER_MS of expiry (or already
 * past it). A successful refresh persists the new access token, and the
 * new refresh token IF X returned one — if X's response omits
 * refresh_token, the EXISTING encrypted refresh token is kept as-is
 * (never discarded just because a refresh happened without rotation). A
 * FAILED refresh never destroys the existing credential row — nothing is
 * written, and this falls back to returning the still-technically-usable
 * current access token if it has not yet actually expired (only the
 * proactive/early refresh attempt failed), or null once it truly has.
 *
 * -----------------------------------------------------------------------------
 * Concurrent refresh storms
 * -----------------------------------------------------------------------------
 * The persistence step uses updateSocialProviderCredentialTokens()'s
 * conditional update (guarded on the exact `updated_at` this provider
 * read) — see src/social/publishing/credentials/repository.ts. When that
 * update reports "lost" (another concurrent call already refreshed and
 * persisted first), this re-reads the credential and uses whatever is
 * there now, rather than persisting a second, possibly-conflicting
 * rotated refresh token over the winner's.
 *
 * KNOWN REMAINING RACE (documented, not eliminated): two requests can
 * both read the SAME not-yet-refreshed credential and both call X's
 * refresh endpoint concurrently, before either has written back. X's
 * token endpoint is the final arbiter of what happens to the refresh
 * token itself in that case; this codebase's conditional update only
 * protects the DATABASE WRITE, not the two concurrent calls to X. A
 * proper fix needs a distributed lock (e.g. a dedicated claim row/token,
 * mirroring src/social/publishing/claim.ts's pattern) — out of scope for
 * this task, and Cloudflare's stateless multi-isolate model makes an
 * in-memory lock meaningless here regardless.
 */

import "server-only";

import { decryptToken, encryptToken } from "@/security/crypto/token-cipher";
import {
  getActiveSocialProviderCredential,
  updateSocialProviderCredentialTokens,
} from "@/social/publishing/credentials/repository";
import type { SocialProviderCredential } from "@/social/publishing/credentials/types";

import { X_OAUTH_REFRESH_BUFFER_MS } from "./oauth/config";
import { refreshXAccessToken } from "./oauth/token-exchange";

export interface XAccessTokenProvider {
  /** Null when no usable token is available — the caller (XPublisher) treats this as "unavailable". */
  getAccessToken(): Promise<string | null>;
}

interface XAccessTokenEnv {
  X_ACCESS_TOKEN?: string;
  [key: string]: string | undefined;
}

/** Reads the currently-configured static token from environment/secrets only — never refreshes, never persists anything. */
export class EnvXAccessTokenProvider implements XAccessTokenProvider {
  constructor(private readonly env: XAccessTokenEnv = process.env) {}

  async getAccessToken(): Promise<string | null> {
    const token = this.env.X_ACCESS_TOKEN;

    return typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
  }
}

function isExpired(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) {
    return false;
  }

  const expiryMs = new Date(expiresAt).getTime();

  return !Number.isNaN(expiryMs) && expiryMs <= now.getTime();
}

function needsRefresh(expiresAt: string | null, now: Date): boolean {
  if (expiresAt === null) {
    return false;
  }

  const expiryMs = new Date(expiresAt).getTime();

  return !Number.isNaN(expiryMs) && expiryMs - now.getTime() <= X_OAUTH_REFRESH_BUFFER_MS;
}

export class DurableXAccessTokenProvider implements XAccessTokenProvider {
  constructor(
    private readonly envFallback: XAccessTokenProvider = new EnvXAccessTokenProvider(),
    private readonly now: () => Date = () => new Date()
  ) {}

  async getAccessToken(): Promise<string | null> {
    const credential = await getActiveSocialProviderCredential("x");

    if (credential === null) {
      return this.envFallback.getAccessToken();
    }

    const accessToken = await decryptToken(credential.encryptedAccessToken);

    if (accessToken === null) {
      console.error("[x-token-provider] a durable X credential exists but its access token could not be decrypted");

      return null;
    }

    const currentTime = this.now();

    if (!needsRefresh(credential.accessTokenExpiresAt, currentTime)) {
      return accessToken;
    }

    return this.refreshAndPersist(credential, accessToken, currentTime);
  }

  private async refreshAndPersist(credential: SocialProviderCredential, currentAccessToken: string, now: Date): Promise<string | null> {
    const expired = isExpired(credential.accessTokenExpiresAt, now);
    const fallbackToCurrent = expired ? null : currentAccessToken;

    if (credential.encryptedRefreshToken === null) {
      return fallbackToCurrent;
    }

    const refreshToken = await decryptToken(credential.encryptedRefreshToken);

    if (refreshToken === null) {
      console.error("[x-token-provider] a durable X credential has a refresh token that could not be decrypted");

      return fallbackToCurrent;
    }

    const result = await refreshXAccessToken(refreshToken);

    if (!result.ok) {
      console.error("[x-token-provider] refresh failed:", result.kind);

      // A failed refresh never destroys the existing credential — nothing is written here.
      return fallbackToCurrent;
    }

    const newEncryptedAccessToken = await encryptToken(result.accessToken);

    if (newEncryptedAccessToken === null) {
      console.error("[x-token-provider] refreshed access token could not be encrypted for storage");

      // Still usable for THIS call even though it could not be persisted — the next call will simply refresh again.
      return result.accessToken;
    }

    // If X did not return a new refresh_token, keep the existing encrypted one — never discard a still-valid refresh token just because a refresh happened without rotation.
    const newEncryptedRefreshToken =
      result.refreshToken !== null ? await encryptToken(result.refreshToken) : credential.encryptedRefreshToken;

    const newExpiresAt = new Date(now.getTime() + result.expiresInSeconds * 1000).toISOString();

    const updateOutcome = await updateSocialProviderCredentialTokens({
      provider: "x",
      encryptedAccessToken: newEncryptedAccessToken,
      encryptedRefreshToken: newEncryptedRefreshToken,
      accessTokenExpiresAt: newExpiresAt,
      expectedUpdatedAt: credential.updatedAt,
      now,
    });

    if (updateOutcome === "lost") {
      // A concurrent refresh already won and persisted first — use whatever is there now rather than risk overwriting it with our own (possibly now-stale) rotated refresh token.
      const latest = await getActiveSocialProviderCredential("x");

      return latest === null ? null : await decryptToken(latest.encryptedAccessToken);
    }

    if (updateOutcome === "error") {
      console.error("[x-token-provider] failed to persist the refreshed tokens");
    }

    // Valid on X's side regardless of whether persistence succeeded — safe to use for this call either way.
    return result.accessToken;
  }
}
