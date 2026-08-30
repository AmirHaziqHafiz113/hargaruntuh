/**
 * The ONE place `social_provider_credentials` is read or written —
 * everything else (src/social/providers/x/token-provider.ts, the OAuth
 * callback route, the disconnect admin action) goes through these
 * functions rather than touching `supabaseAdmin` directly. Never decrypts
 * anything: every ciphertext column passes through unchanged in both
 * directions — see src/security/crypto/token-cipher.ts for the boundary
 * that actually reads token VALUES.
 *
 * Provider-neutral (see supabase/migrations/0018_social_provider_credentials.sql's
 * own doc) — every function here takes `provider` as a plain string, no
 * X-specific knowledge anywhere in this file.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { SocialProviderCredential } from "./types";

interface SocialProviderCredentialRow {
  id: string;
  provider: string;
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  access_token_expires_at: string | null;
  granted_scopes: string | null;
  provider_account_id: string | null;
  provider_account_name: string | null;
  connected_at: string;
  refreshed_at: string | null;
  revoked_at: string | null;
  created_at: string;
  updated_at: string;
}

function mapRow(row: SocialProviderCredentialRow): SocialProviderCredential {
  return {
    id: row.id,
    provider: row.provider,
    encryptedAccessToken: row.encrypted_access_token ?? "",
    encryptedRefreshToken: row.encrypted_refresh_token,
    accessTokenExpiresAt: row.access_token_expires_at,
    grantedScopes: row.granted_scopes,
    providerAccountId: row.provider_account_id,
    providerAccountName: row.provider_account_name,
    connectedAt: row.connected_at,
    refreshedAt: row.refreshed_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * The one credential a publisher/admin-status check should ever look at:
 * `revoked_at is null` — a revoked row (encrypted columns already cleared
 * by revokeSocialProviderCredential) is never returned here, even though
 * the row itself still physically exists for audit history.
 */
export async function getActiveSocialProviderCredential(provider: string): Promise<SocialProviderCredential | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("social_provider_credentials")
      .select("*")
      .eq("provider", provider)
      .is("revoked_at", null)
      .maybeSingle();

    if (error) {
      console.error("[social-credentials] lookup failed:", error.message);

      return null;
    }

    return data ? mapRow(data as SocialProviderCredentialRow) : null;
  } catch (error) {
    console.error("[social-credentials] lookup threw:", error);

    return null;
  }
}

export interface UpsertSocialProviderCredentialInput {
  provider: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string | null;
  accessTokenExpiresAt: string | null;
  grantedScopes: string | null;
  providerAccountId: string | null;
  providerAccountName: string | null;
  now: Date;
}

/**
 * Called once, by the OAuth callback route, right after a successful
 * token exchange. A fresh CONNECT (first time, or reconnecting after a
 * prior disconnect) always fully resets `revoked_at` to null and
 * `refreshed_at` to null and stamps a new `connected_at` — this is a new
 * connection, not a continuation of a stale one.
 */
export async function upsertSocialProviderCredential(input: UpsertSocialProviderCredentialInput): Promise<"ok" | "error"> {
  try {
    const nowIso = input.now.toISOString();

    const { error } = await supabaseAdmin.from("social_provider_credentials").upsert(
      {
        provider: input.provider,
        encrypted_access_token: input.encryptedAccessToken,
        encrypted_refresh_token: input.encryptedRefreshToken,
        access_token_expires_at: input.accessTokenExpiresAt,
        granted_scopes: input.grantedScopes,
        provider_account_id: input.providerAccountId,
        provider_account_name: input.providerAccountName,
        connected_at: nowIso,
        refreshed_at: null,
        revoked_at: null,
        updated_at: nowIso,
      },
      { onConflict: "provider" }
    );

    if (error) {
      console.error("[social-credentials] upsert failed:", error.message);

      return "error";
    }

    return "ok";
  } catch (error) {
    console.error("[social-credentials] upsert threw:", error);

    return "error";
  }
}

export interface UpdateSocialProviderCredentialTokensInput {
  provider: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string | null;
  accessTokenExpiresAt: string | null;
  /** Optimistic-concurrency guard — the `updated_at` value read alongside the credential this refresh is based on. Mirrors src/social/publishing/claim.ts's own "match on id AND the exact field values read" pattern, to avoid a concurrent refresh storm overwriting a newer, already-refreshed token. */
  expectedUpdatedAt: string;
  now: Date;
}

export type UpdateSocialProviderCredentialTokensOutcome = "updated" | "lost" | "error";

/**
 * `"lost"` means another concurrent refresh already won — see
 * src/social/providers/x/token-provider.ts's own doc for how the caller
 * should react (re-read and use whatever is now there, never retry the
 * refresh call itself). Never touches `revoked_at`/`connected_at` — a
 * refresh updates only the token material and `refreshed_at`.
 */
export async function updateSocialProviderCredentialTokens(
  input: UpdateSocialProviderCredentialTokensInput
): Promise<UpdateSocialProviderCredentialTokensOutcome> {
  try {
    const nowIso = input.now.toISOString();

    const { data, error } = await supabaseAdmin
      .from("social_provider_credentials")
      .update({
        encrypted_access_token: input.encryptedAccessToken,
        encrypted_refresh_token: input.encryptedRefreshToken,
        access_token_expires_at: input.accessTokenExpiresAt,
        refreshed_at: nowIso,
        updated_at: nowIso,
      })
      .eq("provider", input.provider)
      .eq("updated_at", input.expectedUpdatedAt)
      .select("id");

    if (error) {
      console.error("[social-credentials] token update failed:", error.message);

      return "error";
    }

    return Array.isArray(data) && data.length > 0 ? "updated" : "lost";
  } catch (error) {
    console.error("[social-credentials] token update threw:", error);

    return "error";
  }
}

/**
 * Disconnect (task section 14): clears the actual encrypted token
 * material (encrypted_access_token/encrypted_refresh_token -> null) while
 * KEEPING the row — revoked_at stamped, connected_at/history preserved —
 * as an audit trail. getActiveSocialProviderCredential() never returns a
 * revoked row (its `revoked_at is null` filter), so publishing becomes
 * unavailable immediately, purely locally — this never calls out to X to
 * revoke the token on X's side (see docs/social-publishing-setup.md for
 * why: no suitable official revocation-endpoint behavior was confirmed
 * for this task, so this is explicitly a Cheapskit-local disconnect only).
 */
export async function revokeSocialProviderCredential(provider: string, now: Date = new Date()): Promise<"ok" | "error"> {
  try {
    const nowIso = now.toISOString();

    const { error } = await supabaseAdmin
      .from("social_provider_credentials")
      .update({
        encrypted_access_token: null,
        encrypted_refresh_token: null,
        revoked_at: nowIso,
        updated_at: nowIso,
      })
      .eq("provider", provider);

    if (error) {
      console.error("[social-credentials] revoke failed:", error.message);

      return "error";
    }

    return "ok";
  } catch (error) {
    console.error("[social-credentials] revoke threw:", error);

    return "error";
  }
}
