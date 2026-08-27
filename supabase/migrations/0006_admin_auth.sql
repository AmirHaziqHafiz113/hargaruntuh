-- =============================================================================
-- 0006_admin_auth.sql
-- HargaRuntuh — explicit admin allowlist for Supabase Auth users.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive only: creates one new table that references the built-in
-- `auth.users` table Supabase Auth already manages. Nothing else is altered.
--
-- WHY a separate allowlist table at all: Supabase Auth (`auth.users`) proves
-- WHO a request is authenticated as; it says nothing about whether that
-- person should have HargaRuntuh admin access. Authentication is not
-- authorization. `admin_users` is the explicit, separate table that answers
-- the second question.
--
-- A brand-new Supabase Auth user (anyone who ever signs up, once public
-- signup exists) is NEVER automatically an admin: there is no trigger,
-- default, or function anywhere in this migration that inserts into this
-- table on signup, or on anything else. The only way a row appears here is a
-- human, with direct database/service-role access, inserting one on
-- purpose — see the "first admin" runbook this migration's own PR/report
-- describes.
--
-- Safe to re-run: `CREATE TABLE IF NOT EXISTS`, `DROP CONSTRAINT IF EXISTS`
-- before re-adding it, and enabling RLS twice is a no-op.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

create table if not exists public.admin_users (
  user_id    uuid        primary key references auth.users (id) on delete cascade,
  role       text        not null default 'admin',
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.admin_users
  drop constraint if exists admin_users_role_check;

alter table public.admin_users
  add constraint admin_users_role_check
    check (role in ('admin', 'super_admin'));

comment on table public.admin_users is
  'Explicit allowlist of Supabase Auth users authorized as HargaRuntuh admins. A row existing here, with is_active = true, is the ONLY thing that grants admin access — being a valid Supabase Auth user grants nothing on its own. No trigger or default ever inserts a row automatically: rows are added by hand, via service-role access, when a human deliberately promotes an account. See src/lib/auth/admin.ts for the one code path allowed to read this table.';
comment on column public.admin_users.user_id is
  'References auth.users(id) — the Supabase Auth account this admin grant belongs to. ON DELETE CASCADE: deleting the Auth user removes their admin grant too, rather than leaving an orphaned row.';
comment on column public.admin_users.role is
  'admin | super_admin. A CHECK constraint, not a Postgres enum, so the allowed set can change with a plain migration later rather than an enum-altering one — same reasoning as data_sources.source_type and social_posts.platform in 0002_platform_foundation.sql.';
comment on column public.admin_users.is_active is
  'The actual authorization gate: application code (src/lib/auth/admin.ts) must require is_active = true in addition to a row existing at all, so access can be revoked instantly (flip to false) without deleting the row''s history.';

-- -----------------------------------------------------------------------------
-- Row Level Security
-- -----------------------------------------------------------------------------
-- No policy of any kind is created for anon or authenticated. With RLS
-- enabled and no matching policy, EVERY browser request — read or write — is
-- refused outright (same posture as data_sources/import_runs/import_errors/
-- affiliate_clicks/social_posts in 0002_platform_foundation.sql). This table
-- is reachable only through the server-side service-role client
-- (`supabaseAdmin`, see src/lib/supabase-admin.ts), and only after that
-- server has already verified the caller's Supabase Auth session for
-- itself (src/lib/auth/session.ts). There is deliberately no public read
-- policy either: even "is this email an admin" must never be answerable
-- from the browser.
alter table public.admin_users enable row level security;

commit;
