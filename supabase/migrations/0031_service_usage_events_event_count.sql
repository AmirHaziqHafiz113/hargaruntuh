-- =============================================================================
-- 0031_service_usage_events_event_count.sql
-- Cheapskit — additive repair: add `event_count` to an EXISTING
-- public.service_usage_events table.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT
--   until it has been reviewed — see "How to apply" below.
--
-- -----------------------------------------------------------------------------
-- Why this migration exists (audited, not assumed)
-- -----------------------------------------------------------------------------
-- 0028_service_usage_events.sql declares `event_count integer not null
-- default 1`, but 0028 only does `create table if not exists`. A database
-- that applied an EARLIER form of 0028 (before the batching pass added
-- `event_count`) keeps its old table untouched and never gains the column.
-- A read-only column check against the production project (Stage 7
-- preflight) confirmed exactly that: the table exists, every other 0028
-- column exists, `event_count` does not (Postgres 42703).
--
-- Every writer/reader in the codebase assumes the column exists:
--   - src/lib/observability/usage-events.ts: recordServiceUsageEvent,
--     reserveServiceUsageEvent, flushRetailerFetchUsage insert it;
--     loadUsageEventsSince / loadApifyUsageEventsSince select it.
--   - the Apify monthly budget guard (fails CLOSED when the ledger is
--     unreadable, so without this column no paid Apify request can run).
--   - DeepSeek / Tavily usage rows, which currently fail to insert (the
--     error is swallowed by design) — so no usage is being recorded today.
--   - Admin → Monitoring → Product Freshness.
--
-- -----------------------------------------------------------------------------
-- What it does — and does not do
-- -----------------------------------------------------------------------------
--   * ADD COLUMN IF NOT EXISTS: safe to run on a database that already has the
--     column (a no-op) and on one that lacks it.
--   * `not null default 1`: Postgres fills EVERY existing row with 1 (each
--     historical row represented exactly one call, which is what 1 means).
--     With a constant default, PostgreSQL 11+ does this as a catalog-only
--     change — no table rewrite, no per-row update, no long lock.
--   * No row is deleted, rewritten, or re-timestamped. No other column,
--     index, constraint, or policy is touched.
--
-- -----------------------------------------------------------------------------
-- How to apply (explicit, reviewed — never `supabase db push`)
-- -----------------------------------------------------------------------------
--   1. Review this file.
--   2. Run ONLY this statement against the production project, e.g. paste the
--      `alter table` below into the Supabase SQL editor (or
--      `psql "$DATABASE_URL" -f supabase/migrations/0031_service_usage_events_event_count.sql`).
--      Do not apply the other, older migration files.
--   3. Verify:  node --env-file=.env.local scripts/check-schema.mjs
--      (service_usage_events must report READY with no missing columns).
--   4. Rollback if ever needed (loses only the per-row counts):
--        alter table public.service_usage_events drop column event_count;
-- =============================================================================

begin;

alter table public.service_usage_events
  add column if not exists event_count integer not null default 1;

comment on column public.service_usage_events.event_count is
  'How many external calls this row represents. 1 for every per-call row (DeepSeek, Tavily, Apify) and for historical rows; >1 only for aggregated retailer_fetch rows (see usage-events.ts batching).';

commit;
