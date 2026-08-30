/**
 * Async, DB-aware X connection summary for /admin/social's readiness card
 * (task section 13). Deliberately separate from the SYNCHRONOUS
 * isXPublisherConfigured() (src/social/providers/x/config.ts, used by
 * src/social/publishing/registry.ts's hot outbox path) — a Server
 * Component can freely await a DB read, the outbox's per-tick registry
 * lookup should not have to.
 *
 * Never decrypts a token just to render a status badge —
 * `accessTokenExpiresAt` is stored in PLAINTEXT specifically so this can
 * classify "valid / refresh needed / expired" from a timestamp comparison
 * alone (see supabase/migrations/0018_social_provider_credentials.sql's
 * own column doc). No secret value of any kind is read here.
 */

import "server-only";

import { getActiveSocialProviderCredential } from "@/social/publishing/credentials/repository";

import { X_OAUTH_REFRESH_BUFFER_MS } from "./config";

export type XAccessTokenStatus = "valid" | "refresh_needed" | "expired" | "unknown";

export interface XConnectionSummary {
  connected: boolean;
  accountUsername: string | null;
  connectedAt: string | null;
  tokenStatus: XAccessTokenStatus;
}

function classifyTokenStatus(expiresAt: string | null, now: Date): XAccessTokenStatus {
  if (expiresAt === null) {
    return "unknown";
  }

  const expiryMs = new Date(expiresAt).getTime();

  if (Number.isNaN(expiryMs)) {
    return "unknown";
  }

  if (expiryMs <= now.getTime()) {
    return "expired";
  }

  if (expiryMs - now.getTime() <= X_OAUTH_REFRESH_BUFFER_MS) {
    return "refresh_needed";
  }

  return "valid";
}

const NOT_CONNECTED: XConnectionSummary = { connected: false, accountUsername: null, connectedAt: null, tokenStatus: "unknown" };

export async function getXConnectionSummary(now: Date = new Date()): Promise<XConnectionSummary> {
  const credential = await getActiveSocialProviderCredential("x");

  if (credential === null) {
    return NOT_CONNECTED;
  }

  return {
    connected: true,
    accountUsername: credential.providerAccountName,
    connectedAt: credential.connectedAt,
    tokenStatus: classifyTokenStatus(credential.accessTokenExpiresAt, now),
  };
}
