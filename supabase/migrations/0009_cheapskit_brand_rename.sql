-- =============================================================================
-- 0009_cheapskit_brand_rename.sql
-- Cheapskit (formerly HargaRuntuh) — rename known internal branded rows.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- The platform has been permanently renamed HargaRuntuh -> Cheapskit.
-- Migrations 0001–0008 are already APPLIED history and are NOT rewritten —
-- rewriting applied migrations solely to fix branding would not change
-- what already ran, and this project's own convention throughout has been
-- "add a new migration, never edit an applied one" (see, for example, how
-- 0007/0008 layered on top of 0002/0003 instead of editing them).
--
-- This migration updates exactly ONE row, identified by its own primary
-- key + exact prior value — the `data_sources` row that
-- 0003_ingestion_hardening.sql seeded with `name = 'HargaRuntuh Local
-- Fixture'`. This is a deliberate, narrow, known-identity update: it does
-- NOT touch `slug` ('local-fixture' stays exactly as every adapter/registry
-- entry already expects it), does not touch `configuration`, and does not
-- touch any other column. It is NOT a broad find/replace over arbitrary
-- text columns, and it will never touch a row it doesn't already know the
-- exact prior name of.
--
-- Deliberately NOT touched by this migration (see the task report for the
-- full reasoning):
--   - `COMMENT ON TABLE/COLUMN` metadata left by 0004/0006 mentioning the
--     old name — schema documentation visible only via direct database
--     inspection (psql/pgAdmin), never surfaced anywhere in the app's UI.
--   - Migration file HEADERS/comments in 0001–0008 — historical record of
--     what those migrations were called at the time; the project's own
--     rule is to never edit applied migrations for branding alone.
--   - Any other `data_sources`/`products`/`merchants` row that happens to
--     contain the substring "HargaRuntuh" for reasons unrelated to this
--     platform's own internal naming (there are none today, but this
--     migration is intentionally NOT a broad LIKE '%HargaRuntuh%' sweep —
--     see the task's explicit "do not broad-replace arbitrary user/product
--     data" instruction).
--
-- Safe to re-run: the WHERE clause matches nothing once already applied,
-- so a second run is a harmless no-op (0 rows updated).
--
-- The whole file is one transaction.
-- =============================================================================

begin;

update public.data_sources
set
  name = 'Cheapskit Local Fixture',
  updated_at = now()
where
  slug = 'local-fixture'
  and name = 'HargaRuntuh Local Fixture';

commit;
