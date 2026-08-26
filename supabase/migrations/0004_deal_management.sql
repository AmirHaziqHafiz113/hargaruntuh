-- =============================================================================
-- 0004_deal_management.sql
-- HargaRuntuh — distinguish automated deals from admin-owned ones, and relax
-- the expiry constraint to allow a deal to expire at the instant it started.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive and non-destructive. It adds one column with a safe default, adds
-- one CHECK constraint, and replaces one existing CHECK constraint with an
-- equivalent but less strict version. No rows are deleted, no table is
-- dropped, and no existing deal's status, score, or price fields change.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS` is a no-op once the column
-- exists, and both constraint changes DROP ... IF EXISTS before ADD, so a
-- second run simply re-establishes the same constraint.
--
-- The whole file is one transaction: if anything fails, nothing in this
-- migration is applied. Safe against an empty `deals` table — every statement
-- here is schema-only and does not depend on any row being present.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Deal management ownership
-- -----------------------------------------------------------------------------
-- WHY: the deal evaluator (src/deals/) automatically creates, updates and
-- expires `active`/`candidate` deals based on price history. Nothing in the
-- schema currently distinguishes such an automated deal from one an admin has
-- since taken ownership of — so a future admin promotion could be silently
-- re-scored or expired by the next automatic evaluation run. This column is
-- the ownership flag that prevents that.
--
-- `ADD COLUMN ... NOT NULL DEFAULT 'automated'` backfills every existing row
-- to 'automated' as part of adding the column, so this is safe whether
-- `deals` is empty or already holds rows — there is no separate UPDATE step,
-- and nothing about an existing deal's meaning changes: today, every deal in
-- this table WAS created by the automated evaluator.
alter table public.deals
  add column if not exists management_source text not null default 'automated';

alter table public.deals
  drop constraint if exists deals_management_source_check;

alter table public.deals
  add constraint deals_management_source_check
    check (management_source in ('automated', 'manual'));

comment on column public.deals.management_source is
  'automated: HargaRuntuh''s deal evaluator owns this row and may update or expire it automatically based on price history. manual: an admin has taken ownership; automatic evaluation must never update, expire, or otherwise alter this row, regardless of its status.';

-- -----------------------------------------------------------------------------
-- 2. Relax the expiry constraint
-- -----------------------------------------------------------------------------
-- WHY: `deals_expires_after_starts` required `expires_at > starts_at` STRICTLY.
-- A deal that stops qualifying in the same instant it was created — for
-- example, a fixture scenario evaluated twice in quick succession — could not
-- be expired without an artificial timestamp nudge. `>=` is the semantically
-- correct rule: a deal is allowed to end at the moment it began.
--
-- Same constraint name, reused rather than renamed, since it is still the one
-- and only rule governing this relationship.
alter table public.deals
  drop constraint if exists deals_expires_after_starts;

alter table public.deals
  add constraint deals_expires_after_starts
    check (expires_at is null or expires_at >= starts_at);

commit;
