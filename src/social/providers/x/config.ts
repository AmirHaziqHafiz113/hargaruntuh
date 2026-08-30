/**
 * X publisher configuration PLAUSIBILITY — mirrors src/security/turnstile/config.ts's
 * own split exactly: this file checks for PRESENCE only (safe to import
 * from anywhere, synchronous, no DB/network access), never handles a
 * secret/token VALUE (see token-provider.ts, server-only-guarded).
 *
 * DO NOT set any of the env vars below anywhere in this repo, and DO NOT
 * complete a real OAuth connection during this task — isXPublisherConfigured()
 * is deliberately false in every environment today.
 *
 * -----------------------------------------------------------------------------
 * "Plausibility", not "the real connection state" — read before relying
 * on this for anything beyond registry.ts/readiness.ts's existing use
 * -----------------------------------------------------------------------------
 * This function answers "could this deployment realistically publish to
 * X right now" — legacy static token OR a full durable-OAuth prerequisite
 * chain — WITHOUT a database round trip, because its two existing callers
 * (src/social/publishing/registry.ts, on the outbox's per-tick hot path,
 * and src/social/publishing/readiness.ts, documented as LOCAL-ONLY/
 * zero-network) both need a synchronous answer. It does NOT reflect
 * whether an admin has actually completed the OAuth Connect flow — a
 * deployment can have X_CLIENT_ID/X_CLIENT_SECRET/SOCIAL_TOKEN_ENCRYPTION_KEY
 * all set and still have isXPublisherConfigured() return true here while
 * no one has ever clicked Connect, exactly like the legacy static-token
 * case already worked before this task: "configured" has always meant
 * "plausible enough to attempt a publish call", never "guaranteed to
 * succeed" — DurableXAccessTokenProvider.getAccessToken() (token-provider.ts)
 * resolving to null at actual publish time is the same "was plausible,
 * turned out unavailable" outcome a since-expired static token already
 * produced.
 *
 * For the REAL, current, human-readable OAuth connection state — whether
 * X is actually connected, which account, whether its token is about to
 * expire — see the separate, ASYNC
 * src/social/providers/x/oauth/connection-status.ts#getXConnectionSummary(),
 * which DOES read the database and is what /admin/social's detailed X
 * connection panel uses. Two different questions, two different
 * functions, deliberately not conflated (task's own "do not create
 * ambiguous behavior" instruction).
 */

import { isSocialTokenEncryptionConfigured } from "@/security/crypto/config";

import { isXAppConfigured } from "./oauth/config";

export interface XPublisherEnv {
  X_ACCESS_TOKEN?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  [key: string]: string | undefined;
}

function hasLegacyStaticToken(env: XPublisherEnv): boolean {
  const token = env.X_ACCESS_TOKEN;

  return typeof token === "string" && token.trim().length > 0;
}

/**
 * True when EITHER the legacy static X_ACCESS_TOKEN is present, OR the
 * full OAuth prerequisite chain is present (X_CLIENT_ID + X_CLIENT_SECRET
 * + a valid SOCIAL_TOKEN_ENCRYPTION_KEY) — the second branch does NOT
 * mean a connection has actually been completed, only that one COULD be
 * (see the module doc above).
 */
export function isXPublisherConfigured(env: XPublisherEnv = process.env): boolean {
  return hasLegacyStaticToken(env) || (isXAppConfigured(env) && isSocialTokenEncryptionConfigured(env));
}
