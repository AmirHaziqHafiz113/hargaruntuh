-- =============================================================================
-- 0010_source_scheduling.sql
-- Cheapskit — minimal interval scheduling fields for data_sources.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive only: four new columns on data_sources, one partial index, and
-- column comments. No existing column changes meaning, no row is deleted or
-- renamed, and no data is backfilled or mutated — every existing source
-- (including 'local-fixture') gets schedule_enabled = false by column
-- default, so nothing begins running automatically just because this
-- migration was applied. See src/operations/scheduler/run-due-sources.ts,
-- which finds zero due sources until a source is explicitly configured.
--
-- This migration does NOT add a way to turn scheduling on — no admin editor,
-- no enable action. It only adds the columns and the invariants they must
-- satisfy. Enabling scheduling for a specific source is a deliberate future
-- change, made by hand or by a later admin action, never a side effect of
-- running this file.
--
-- Interaction with 0007/0008: entirely orthogonal. 0007's partial unique
-- index on import_runs remains the sole concurrency guarantee for actually
-- EXECUTING a source (see src/operations/imports/run-source.ts). The
-- columns here coordinate a separate, earlier concern — which scheduler
-- invocation gets to CLAIM a due occurrence in the first place — via the
-- conditional update in src/operations/scheduler/claim.ts. Two schedulers
-- racing on the same source can each pass 0010's claim independently of
-- whether 0007 would also have let both of them insert an import_runs row;
-- 0010's claim exists precisely so only one of them ever tries.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`, the index uses IF NOT EXISTS,
-- and the CHECK constraints are added with `ADD CONSTRAINT IF NOT EXISTS`
-- semantics via a guarded DO block (Postgres has no native
-- `ADD CONSTRAINT IF NOT EXISTS`).
--
-- The whole file is one transaction.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Columns
-- -----------------------------------------------------------------------------
alter table public.data_sources
  add column if not exists schedule_enabled boolean not null default false,
  add column if not exists schedule_interval_minutes integer,
  add column if not exists next_run_at timestamptz,
  add column if not exists last_scheduled_at timestamptz;

comment on column public.data_sources.schedule_enabled is
  'Whether this source participates in scheduled (Cloudflare Cron) imports. Default false: existing sources must not begin running automatically just because this column was added — see src/operations/scheduler/run-due-sources.ts. Manual "Run Now" from /admin/sources (src/operations/imports/run-source.ts) is entirely independent of this flag.';

comment on column public.data_sources.schedule_interval_minutes is
  'Minutes between scheduled runs of this source. NULL only while schedule_enabled is false (enforced by data_sources_schedule_requires_interval). Must be >= 15 when set (data_sources_schedule_interval_range) — mirrors MIN_SCHEDULE_INTERVAL_MINUTES in src/operations/scheduler/config.ts, the single source of truth that constant and this constraint must be kept in sync with.';

comment on column public.data_sources.next_run_at is
  'When this source is next due for a scheduled run. A source is only picked up by the scheduler when schedule_enabled is true AND next_run_at <= now() — see src/operations/scheduler/due.ts. Advanced atomically by src/operations/scheduler/claim.ts BEFORE the resulting import actually runs, so a busy/failed/cancelled outcome never causes the same scheduled occurrence to be re-attempted on the next scheduler tick — see the module doc on src/operations/scheduler/run-due-sources.ts.';

comment on column public.data_sources.last_scheduled_at is
  'When a scheduler invocation last successfully claimed a scheduled occurrence of this source — the CLAIM time, not necessarily when the resulting import started or finished. Purely observational (see /admin/sources); nothing reads it to make decisions. Null until the first successful claim.';

-- -----------------------------------------------------------------------------
-- 2. Invariants
-- -----------------------------------------------------------------------------
-- Guarded so this migration stays safe to re-run: Postgres has no native
-- `ADD CONSTRAINT IF NOT EXISTS`, so existence is checked by name first.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'data_sources_schedule_interval_range'
  ) then
    alter table public.data_sources
      add constraint data_sources_schedule_interval_range
      check (schedule_interval_minutes is null or schedule_interval_minutes >= 15);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'data_sources_schedule_requires_interval'
  ) then
    alter table public.data_sources
      add constraint data_sources_schedule_requires_interval
      check (not schedule_enabled or schedule_interval_minutes is not null);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'data_sources_schedule_requires_next_run'
  ) then
    alter table public.data_sources
      add constraint data_sources_schedule_requires_next_run
      check (not schedule_enabled or next_run_at is not null);
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 3. Due-source lookup index
-- -----------------------------------------------------------------------------
-- Matches exactly the scheduler's candidate query (loadCandidateSources in
-- src/operations/scheduler/run-due-sources.ts): active, schedule-enabled
-- sources ordered by how overdue they are. Partial, so it stays tiny for as
-- long as scheduling stays opt-in.
create index if not exists data_sources_due_schedule_idx
  on public.data_sources (next_run_at)
  where schedule_enabled = true and is_active = true;

commit;
