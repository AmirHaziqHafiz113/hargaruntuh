-- =============================================================================
-- 0008_import_run_control.sql
-- HargaRuntuh — heartbeat + cooperative cancellation control fields.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive only: two new nullable columns on import_runs. No existing
-- column changes meaning, no row is deleted or renamed, and `status`
-- ('queued' | 'running' | 'succeeded' | 'failed' | 'cancelled') remains the
-- one authoritative lifecycle field — these two columns are operational
-- metadata ABOUT a run, not a second, competing status system.
--
-- Interaction with 0007_import_overlap_guard.sql: the partial unique index
-- `import_runs_one_inflight_per_source` (on data_source_id, WHERE status IN
-- ('queued','running')) is completely untouched by this migration. Adding
-- these two columns cannot weaken it — the index only ever looks at
-- `status`. Recovering a stuck run works by moving its `status` OUT of
-- ('queued','running') into 'cancelled', which naturally releases that
-- index's slot; see src/operations/imports/recovery.ts.
--
-- No backfill UPDATE is performed. Every existing row's heartbeat_at and
-- cancellation_requested_at simply default to NULL along with the new
-- columns — deliberately, not an oversight: a pre-existing 'running' row
-- predates heartbeat tracking entirely, so inventing a fresh heartbeat for
-- it would hide the very problem this migration exists to help recover
-- from. Per the staleness rule application code uses (a null heartbeat
-- plus an old-enough started_at counts as stale — see
-- src/operations/imports/stale.ts), any already-running historical row is
-- correctly and immediately surfaced as stale/recoverable instead.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

alter table public.import_runs
  add column if not exists heartbeat_at timestamptz,
  add column if not exists cancellation_requested_at timestamptz;

comment on column public.import_runs.heartbeat_at is
  'Last time the active import worker proved it was alive, via a throttled write (~30s while processing — see src/operations/imports/heartbeat-policy.ts and src/ingestion/ingest.ts). NULL for a run that predates this column, a run that has not started its main processing pass yet, or any terminal (succeeded/failed/cancelled) run once its worker is done. Used only to judge staleness (src/operations/imports/stale.ts) — never read as a precise progress indicator.';

comment on column public.import_runs.cancellation_requested_at is
  'When an admin asked this run to stop — via Request Cancel, or set by Recover Stuck Run as an audit trail when no prior request existed — NOT when it actually stopped. The worker checks this cooperatively between processing items (src/ingestion/ingest.ts) and, on seeing it set, finishes the run as cancelled at its own next safe boundary. The actual terminal status transition is always a separate, conditional write (see finishImportRun in src/ingestion/repository.ts) — setting this column alone never forces an immediate state change.';

commit;
