-- =============================================================================
-- 0018_social_provider_credentials.sql
-- Cheapskit — durable, encrypted OAuth credential storage for social
-- publishing providers. Adds ONE new table. Nothing existing is altered.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: one new table, one unique constraint, RLS enabled with
-- no policies. Safe to re-run: `CREATE TABLE IF NOT EXISTS`, constraint
-- dropped/re-added, enabling RLS twice is a no-op.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
--
-- -----------------------------------------------------------------------------
-- Why this table, and why provider-neutral
-- -----------------------------------------------------------------------------
-- Cloudflare Worker environment variables cannot be rewritten by a running
-- Worker (see src/social/providers/x/token-provider.ts's own doc for why a
-- static X_ACCESS_TOKEN env var alone cannot support OAuth refresh) — a
-- real OAuth connection (initial tokens, and every later refresh) needs
-- somewhere durable to persist to. This table is that store, for X today
-- and any future OAuth-based provider without a schema change: keyed by
-- `provider` (unique), not X-specific in any column name.
--
-- -----------------------------------------------------------------------------
-- Why encrypted_access_token / encrypted_refresh_token are NULLABLE
-- -----------------------------------------------------------------------------
-- A deliberate, documented deviation from this task's own "example
-- conceptual fields" list (which showed encrypted_access_token without a
-- "nullable" annotation): disconnecting (task section 14) needs to
-- destroy the actual encrypted token material while still keeping the row
-- itself — `revoked_at` set, `connected_at`/history preserved — as an
-- audit trail of "this provider WAS connected, then was disconnected on
-- X". Making the token columns NOT NULL would force disconnect to either
-- hard-delete the whole row (losing that audit trail) or store a fake
-- placeholder ciphertext (worse). Nulling them out on revoke is the
-- cleanest way to satisfy the task's own "mark credential revoked" AND
-- "delete encrypted tokens safely" instructions simultaneously — see
-- src/social/publishing/credentials/repository.ts#revokeSocialProviderCredential.
-- =============================================================================

begin;

create table if not exists public.social_provider_credentials (
  id                       uuid        primary key default gen_random_uuid(),
  provider                 text        not null,
  encrypted_access_token   text,
  encrypted_refresh_token  text,
  access_token_expires_at  timestamptz,
  granted_scopes           text,
  provider_account_id      text,
  provider_account_name    text,
  connected_at             timestamptz not null default now(),
  refreshed_at             timestamptz,
  revoked_at               timestamptz,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);

alter table public.social_provider_credentials
  drop constraint if exists social_provider_credentials_provider_key;

alter table public.social_provider_credentials
  add constraint social_provider_credentials_provider_key unique (provider);

comment on table public.social_provider_credentials is
  'Durable, encrypted OAuth credential storage for social publishing providers (X today). One row per provider (unique). encrypted_access_token/encrypted_refresh_token are AES-256-GCM ciphertext (src/security/crypto/token-cipher.ts) — NEVER plaintext, and the encryption key itself is never stored here. Reachable only through supabaseAdmin (service-role), same posture as admin_users/social_posts — see the RLS section below.';
comment on column public.social_provider_credentials.provider is
  'Short provider identifier, e.g. ''x''. Not a foreign key/enum — same "no migration needed to add a network" reasoning as social_posts.platform (0002_platform_foundation.sql).';
comment on column public.social_provider_credentials.encrypted_access_token is
  'AES-256-GCM ciphertext of the OAuth access token (src/security/crypto/token-cipher.ts) — never plaintext. Nullable: cleared (not the row deleted) when an admin disconnects this provider, see revoked_at.';
comment on column public.social_provider_credentials.encrypted_refresh_token is
  'AES-256-GCM ciphertext of the OAuth refresh token, when the provider issued one (X: only when offline.access was granted). Null if the provider never issues one, or after disconnect.';
comment on column public.social_provider_credentials.access_token_expires_at is
  'Deliberately PLAINTEXT (not encrypted) — lets src/social/providers/x/token-provider.ts decide whether a refresh is due without ever decrypting a token just to check its expiry.';
comment on column public.social_provider_credentials.granted_scopes is
  'The space-separated scope string the provider actually granted (may differ from what was requested) — informational only, never used to gate behavior in code.';
comment on column public.social_provider_credentials.provider_account_id is
  'The provider''s own account id, captured only if/when an explicit account-verification step is performed (src/social/providers/x/oauth/account-lookup.ts) — null until then. Never required for publishing to work.';
comment on column public.social_provider_credentials.provider_account_name is
  'Human-readable account identifier (e.g. X username) for admin display only — same caveat as provider_account_id.';
comment on column public.social_provider_credentials.connected_at is
  'When this provider was first connected (or most recently RE-connected after a disconnect) — see src/social/publishing/credentials/repository.ts#upsertSocialProviderCredential.';
comment on column public.social_provider_credentials.refreshed_at is
  'When the access/refresh token pair was last successfully replaced via the refresh grant. Null until the first refresh happens.';
comment on column public.social_provider_credentials.revoked_at is
  'Set when an admin disconnects this provider (src/social/publishing/credentials/repository.ts#revokeSocialProviderCredential) — a NON-null value here means "not currently usable for publishing" regardless of whether encrypted_access_token happens to still be non-null. Cleared back to null on a fresh reconnect.';

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
-- No policy of any kind is created for anon or authenticated — same posture
-- as admin_users (0006_admin_auth.sql) and social_posts/data_sources/etc.
-- (0002_platform_foundation.sql). With RLS enabled and no matching policy,
-- EVERY browser request — read or write — is refused outright. This table
-- holds encrypted OAuth tokens; it is reachable only through the
-- server-side service-role client (`supabaseAdmin`), and only after that
-- server has already verified the caller is an authenticated admin
-- (src/lib/auth/admin.ts's requireAdmin()) for every write path, or is the
-- publishing pipeline itself (src/social/providers/x/token-provider.ts) for
-- reads.
alter table public.social_provider_credentials enable row level security;

commit;
