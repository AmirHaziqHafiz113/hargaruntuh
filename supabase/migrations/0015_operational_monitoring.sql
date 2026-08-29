-- =============================================================================
-- 0015_operational_monitoring.sql
-- Cheapskit — operational monitoring/health foundation: a small event log
-- (`operational_events`) for exceptional occurrences (a scheduler tick
-- failing, an import failing, a stuck run, ...) plus a single-row
-- compact state table (`scheduler_health_state`) for the scheduler's own
-- "am I still ticking" status, so the app is never forced to insert a new
-- row every 5 minutes forever just to know the scheduler is alive.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: two new tables, nothing existing is altered. Both are
-- admin/internal-only — RLS enabled, no public policy, same posture as
-- every other admin-facing table in this schema (price_alerts,
-- social_posts, import_runs, ...): every read/write goes through
-- server-side code using `supabaseAdmin` (src/lib/supabase-admin.ts),
-- never a browser client directly.
--
-- Safe to re-run: every `CREATE TABLE`/`CREATE INDEX` is `IF NOT EXISTS`,
-- the singleton seed row uses `ON CONFLICT ... DO NOTHING`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
--
-- -----------------------------------------------------------------------------
-- Retention policy (MVP — documented only; no automatic deletion job exists)
-- -----------------------------------------------------------------------------
-- `operational_events` rows:
--   - severity = 'info'                        -> keep 30 days
--   - severity = 'warning' | 'error' | 'critical' -> keep 90 days
-- `scheduler_health_state` has no retention concern at all — it is exactly
-- one row, overwritten in place every tick, never accumulated.
--
-- Deliberately NOT implemented as a cron/scheduled deletion in this task —
-- "do not create automatic deletion cron yet unless trivial and isolated",
-- and event volume at this MVP scale (no real marketplace source enabled
-- yet) does not warrant one. When it is needed, the safe implementation is
-- a small, isolated job doing exactly:
--   delete from public.operational_events
--   where (severity = 'info' and occurred_at < now() - interval '30 days')
--      or (severity != 'info' and occurred_at < now() - interval '90 days');
-- — never a blanket delete, and never touching acknowledged_by/acknowledged_at
-- as a deletion criterion (an unacknowledged critical event should still
-- expire on the same schedule; acknowledgement is not a retention signal).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- operational_events
-- -----------------------------------------------------------------------------
-- One row per EXCEPTIONAL occurrence worth an admin's attention — never a
-- routine success, never a per-item detail (that stays import_errors' job).
-- Deliberately narrow: no free-form/unbounded metadata, no raw payloads, no
-- stack traces — see the CHECK constraints and column comments below, and
-- src/operations/monitoring/sanitize.ts (application-side, the actual
-- enforcement point) for why metadata can never carry a secret even before
-- it reaches this table.
--
-- `source_id`/`import_run_id` are both nullable and SET NULL on delete —
-- an operational event is a historical record of something that happened;
-- it must outlive the source/run it was about, the same "never lose
-- history over a row disappearing elsewhere" reasoning import_errors
-- already applies to its own `import_run_id` (0002_platform_foundation.sql).
create table if not exists public.operational_events (
  id              uuid        primary key default gen_random_uuid(),
  event_type      text        not null,
  severity        text        not null,
  -- Written alongside `severity` by insertOperationalEvent() (never derived
  -- by a DB trigger/generated column) purely so /admin/operations' "sort by
  -- severity" can be a real, indexed `order by severity_rank desc` — plain
  -- alphabetical order on `severity` itself does NOT match significance
  -- (critical, error, info, warning alphabetically vs. the actual
  -- critical > error > warning > info ranking), and every OTHER sort this
  -- task requires must stay a genuine database-level order+range, not an
  -- in-memory re-sort that would silently break pagination. See
  -- src/operations/monitoring/types.ts SEVERITY_RANK for the single source
  -- of truth this mirrors.
  severity_rank   smallint    not null,
  source_id       uuid        references public.data_sources (id) on delete set null,
  import_run_id   uuid        references public.import_runs (id) on delete set null,
  summary         text        not null,
  metadata        jsonb       not null default '{}'::jsonb,
  occurred_at     timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid        references auth.users (id) on delete set null,

  -- The full, closed set of event types this task's foundation defines.
  -- 'social_publish_failed'/'notification_delivery_failed' have no writer
  -- yet (no publisher/sender exists today — see the report this shipped
  -- under) but are declared now so the eventual writer needs no migration
  -- of its own, just application code.
  constraint operational_events_event_type_check
    check (event_type in (
      'scheduler_tick_failed',
      'source_import_failed',
      'source_import_stuck',
      'source_recovered',
      'source_not_configured',
      'deal_evaluation_failed',
      'social_publish_failed',
      'notification_delivery_failed'
    )),
  constraint operational_events_severity_check
    check (severity in ('info', 'warning', 'error', 'critical')),
  -- Keeps severity_rank locked to the exact mapping SEVERITY_RANK defines —
  -- an out-of-sync rank could otherwise sort a 'critical' row behind a
  -- 'warning' one with no error ever surfacing.
  constraint operational_events_severity_rank_check
    check (
      (severity = 'info' and severity_rank = 1) or
      (severity = 'warning' and severity_rank = 2) or
      (severity = 'error' and severity_rank = 3) or
      (severity = 'critical' and severity_rank = 4)
    ),
  constraint operational_events_summary_not_blank
    check (length(trim(summary)) > 0),
  -- A generous but bounded cap — same "defensive backstop, not a real
  -- limit" role as social_posts_caption_max_length (0013), chosen so a
  -- summary can never itself become an unbounded-text vector.
  constraint operational_events_summary_max_length
    check (length(summary) <= 500),
  -- Both set or both null — never a half-acknowledged row. Enforced here,
  -- not just by the application's conditional-update guard, so a row can
  -- never exist in a self-contradictory state (same philosophy as
  -- price_alerts_target_price_shape, 0014_price_alerts.sql).
  constraint operational_events_acknowledgement_shape
    check ((acknowledged_at is null) = (acknowledged_by is null))
);

comment on table public.operational_events is
  'Exceptional operational occurrences (scheduler/import/deal-evaluation failures, stuck runs, recoveries) surfaced at /admin/operations. No public RLS policy — every read/write goes through server-side code using supabaseAdmin (src/operations/monitoring/*, src/lib/admin/operations/*). metadata is allowlisted/sanitized by the application before insert (src/operations/monitoring/sanitize.ts) — never a secret, raw credential, full uploaded feed, visitor data, or a stack trace containing env values.';
comment on column public.operational_events.event_type is
  'See src/operations/monitoring/types.ts OPERATIONAL_EVENT_TYPES for the canonical list and what triggers each one.';
comment on column public.operational_events.severity is
  'info | warning | error | critical — informational events are pruned sooner than the other three under this task''s documented retention policy (see the report this shipped under); no automatic deletion job exists yet.';
comment on column public.operational_events.source_id is
  'Null for an event with no single source (e.g. scheduler_tick_failed, which is about the whole tick).';
comment on column public.operational_events.import_run_id is
  'Null for an event with no single run (e.g. source_not_configured, which precedes any run ever being created).';
comment on column public.operational_events.metadata is
  'Allowlisted, depth/size-capped, secret-pattern-redacted key/value data only — see src/operations/monitoring/sanitize.ts. Never raw request/response bodies, never full uploaded feeds, never visitor PII.';
comment on column public.operational_events.acknowledged_by is
  'The admin (auth.users.id, matching admin_users.user_id) who acknowledged this event — never set except via the explicit "Acknowledge" admin action (requireAdmin()-gated).';

-- -----------------------------------------------------------------------------
-- Indexes — only what src/lib/admin/operations/*.ts actually queries.
-- -----------------------------------------------------------------------------

-- The default "newest first" sort/pagination.
create index if not exists operational_events_occurred_at_idx
  on public.operational_events (occurred_at desc);

create index if not exists operational_events_event_type_idx
  on public.operational_events (event_type);

create index if not exists operational_events_severity_idx
  on public.operational_events (severity);

-- Powers the "sort by severity" admin option — see severity_rank's own
-- column comment for why this can't just be `order by severity`.
create index if not exists operational_events_severity_rank_idx
  on public.operational_events (severity_rank desc, occurred_at desc);

create index if not exists operational_events_source_id_idx
  on public.operational_events (source_id);

-- Powers the "does an event already exist for this run" dedup check
-- (recordOperationalEvent's "once per run" strategy — see dedup-policy.ts).
create index if not exists operational_events_import_run_id_idx
  on public.operational_events (import_run_id);

-- Partial: powers both the "Unacknowledged critical events" dashboard card
-- and the acknowledged/unacknowledged admin filter, without indexing the
-- (over time, much larger) acknowledged rows nobody filters for by recency.
create index if not exists operational_events_unacknowledged_idx
  on public.operational_events (occurred_at desc)
  where acknowledged_at is null;

alter table public.operational_events enable row level security;

-- -----------------------------------------------------------------------------
-- scheduler_health_state
-- -----------------------------------------------------------------------------
-- A SINGLE row (see the `id = 1` singleton constraint below), upserted on
-- every scheduler tick — deliberately NOT one row per tick forever. This is
-- the "compact health/state design" half of the task's own "prefer a
-- compact health/state design plus exceptional events" instruction;
-- operational_events above is the "exceptional events" half, written only
-- occasionally (see the dedup policy) even though this row updates every
-- ~5 minutes.
--
-- Column names deliberately mirror src/operations/scheduler/run-due-sources.ts's
-- own SchedulerSummary field names (checked/due/claimed/started/succeeded/
-- failed/cancelled/busy/notRunnable/errors), snake_cased — no renaming or
-- re-deriving between the scheduler's own result type and this table.
create table if not exists public.scheduler_health_state (
  id                   smallint    primary key default 1,
  last_tick_at         timestamptz,
  last_success_at      timestamptz,
  last_failure_at      timestamptz,
  -- A short, safe, human summary only (e.g. "3 sources failed") — never a
  -- raw error message/stack trace. Same sanitization boundary as
  -- operational_events.summary.
  last_failure_summary text,
  sources_checked      integer,
  sources_due          integer,
  sources_claimed      integer,
  sources_started      integer,
  sources_succeeded    integer,
  sources_failed       integer,
  sources_cancelled    integer,
  sources_busy         integer,
  sources_not_runnable integer,
  errors_count         integer,
  updated_at           timestamptz not null default now(),

  constraint scheduler_health_state_singleton check (id = 1),
  constraint scheduler_health_state_summary_max_length
    check (last_failure_summary is null or length(last_failure_summary) <= 500)
);

comment on table public.scheduler_health_state is
  'Exactly one row (id = 1) — the scheduler''s current-state snapshot, upserted every tick by src/operations/monitoring/scheduler-health.ts. Not a history table; see operational_events for the historical/exceptional record. No public RLS policy — server-side supabaseAdmin access only.';
comment on column public.scheduler_health_state.last_tick_at is
  'When the scheduler last ran at all, success or failure — the "is the cron even firing" signal.';
comment on column public.scheduler_health_state.last_success_at is
  'When the scheduler last completed a tick without an unexpected error (individual sources failing within a successful tick does not count as a tick failure here).';

alter table public.scheduler_health_state enable row level security;

-- Seed the singleton row so application code always UPDATEs (never needs
-- upsert-with-insert-fallback logic for the common case).
insert into public.scheduler_health_state (id)
values (1)
on conflict (id) do nothing;

commit;
