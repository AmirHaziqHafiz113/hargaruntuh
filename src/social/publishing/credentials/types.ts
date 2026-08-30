/**
 * One row of `social_provider_credentials` (supabase/migrations/0018_social_provider_credentials.sql),
 * in application shape. Provider-neutral — designed for X today, any
 * future OAuth-based provider (Threads, etc.) without a schema change,
 * keyed by `provider` (unique).
 *
 * `encryptedAccessToken`/`encryptedRefreshToken` are ciphertext ONLY —
 * see src/security/crypto/token-cipher.ts for the encrypt/decrypt
 * boundary. Nothing in this module (or its repository) ever decrypts a
 * token; that only ever happens in
 * src/social/providers/x/token-provider.ts, immediately before use.
 */
export interface SocialProviderCredential {
  id: string;
  provider: string;
  encryptedAccessToken: string;
  encryptedRefreshToken: string | null;
  /** Plaintext timestamp — deliberately NOT encrypted, so token-provider.ts can decide "needs a refresh?" without ever decrypting anything. */
  accessTokenExpiresAt: string | null;
  grantedScopes: string | null;
  providerAccountId: string | null;
  providerAccountName: string | null;
  connectedAt: string;
  refreshedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
