-- =============================================================================
-- 0007_import_overlap_guard.sql
-- HargaRuntuh — enforce at most one in-flight import run per source.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive and non-destructive: adds one partial unique index and comments
-- it. Does not delete or modify any import_runs row, regardless of whether
-- the guard below passes or aborts.
--
-- WHY: an application-level "SELECT existing running run -> if none ->
-- INSERT" check cannot prevent two concurrent requests from both passing
-- the SELECT before either INSERT completes. A partial unique index is the
-- only guarantee Postgres itself enforces here, no matter how many
-- processes race — see src/operations/imports/run-source.ts, which treats
-- this index as the actual concurrency guarantee and its own pre-check
-- query as UX only.
--
-- Before adding the index, this migration checks whether any
-- data_source_id ALREADY has more than one row with status in ('queued',
-- 'running'). Postgres would refuse to create a unique index over data
-- that violates it anyway, but rather than surface that generic failure,
-- this raises a clear, actionable exception naming the affected sources and
-- aborts the whole transaction — exactly the same guard style already used
-- by 0003_ingestion_hardening.sql for its own pre-existing-data check. No
-- import_runs row is ever deleted or modified by this file.
--
-- Safe to re-run: the guard passes trivially once no duplicates remain, and
-- the index uses IF NOT EXISTS.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Guard: refuse to proceed if duplicate in-flight runs already exist
-- -----------------------------------------------------------------------------
do $$
declare
  duplicate_total  integer;
  duplicate_sample text;
begin
  with in_flight as (
    select data_source_id
    from public.import_runs
    where status in ('queued', 'running')
    group by data_source_id
    having count(*) > 1
  ),
  limited as (
    select * from in_flight limit 10
  )
  select
    (select count(*) from in_flight),
    (
      select string_agg(format('data_source_id=%s', data_source_id), ', ')
      from limited
    )
  into duplicate_total, duplicate_sample;

  if duplicate_total > 0 then
    raise exception using
      errcode = 'unique_violation',
      message = format(
        '0007_import_overlap_guard aborted: %s data source(s) already have more than one in-flight (queued/running) import_runs row.',
        duplicate_total
      ),
      detail = format(
        'Affected data sources (showing up to 10): %s',
        coalesce(duplicate_sample, '(none)')
      ),
      hint = 'Resolve these by hand first (mark the stale/duplicate runs failed or cancelled, with a real completed_at), then re-run this migration. It will not modify any import_runs row for you.';
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. The concurrency guarantee
-- -----------------------------------------------------------------------------
-- At most one row per data_source_id may be 'queued' or 'running' at a
-- time. A second concurrent INSERT for the same source fails with a unique
-- violation (23505) on THIS index rather than silently succeeding.
-- src/ingestion/repository.ts's createImportRun() lets that failure
-- propagate as a thrown error, which src/ingestion/ingest.ts's
-- runIngestion() already catches and turns into a typed "failed" result
-- with runId: null — src/operations/imports/overlap.ts then recognizes
-- THIS EXACT index name inside that result's error message and maps it to
-- a friendly "source busy" outcome, never a raw database error shown to an
-- admin.
create unique index if not exists import_runs_one_inflight_per_source
  on public.import_runs (data_source_id)
  where status in ('queued', 'running');

comment on index public.import_runs_one_inflight_per_source is
  'At most one queued/running import_runs row per data_source_id. The actual concurrency guarantee for "Run Now" / retry orchestration — application-level pre-checks are UX only. See src/operations/imports/run-source.ts and src/operations/imports/overlap.ts.';

commit;
