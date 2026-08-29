-- =============================================================================
-- 0017_social_publishing_outbox.sql
-- Cheapskit — social publishing execution / outbox foundation. Adds only
-- the columns supabase/migrations/0002_platform_foundation.sql (the
-- original social_posts table) does not already have. Existing columns
-- this task REUSES rather than duplicates: `external_post_id` (already
-- present), `attempt_count` (already present — this outbox increments it
-- on every claimed publish attempt), `last_error` (already present — the
-- safe error summary), `published_at` (already present), `status`,
-- `scheduled_at`.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: five new nullable columns, two new partial indexes, one
-- widened CHECK constraint on operational_events (0015/0016, also not yet
-- executed). No column dropped, no existing row's meaning changes.
--
-- Safe to re-run: every `ADD COLUMN` is `IF NOT EXISTS`, both indexes are
-- `IF NOT EXISTS`, the constraint is `DROP ... IF EXISTS` before `ADD`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. social_posts — outbox execution columns
-- -----------------------------------------------------------------------------

-- WHY: the moment a scheduler tick atomically claims a due post
-- (status -> 'publishing'), it stamps this — the claim marker AND the
-- signal src/social/publishing/stale-recovery.ts uses to detect a row a
-- crashed/timed-out Worker left stuck in 'publishing' forever (task
-- section 12). Cleared implicitly by moving on to a terminal status; never
-- read once status is no longer 'publishing'.
alter table public.social_posts
  add column if not exists publishing_started_at timestamptz;

-- WHY: distinct from `updated_at` (touched by every admin edit too) —
-- specifically "when did an actual PUBLISH ATTEMPT last happen", set
-- alongside `attempt_count` incrementing on every claim.
alter table public.social_posts
  add column if not exists publish_last_attempt_at timestamptz;

-- WHY: drives automatic-retry claiming for a `failed` row — see
-- src/social/publishing/claim-policy.ts. Null means "no automatic retry
-- scheduled" (either the failure was non-retryable, or the attempt cap
-- was reached — src/social/publishing/retry-policy.ts) — a `failed` row
-- with this null sits inert until an admin explicitly retries it (task
-- section 15) or cancels it. Never automatically reclaimed once null.
alter table public.social_posts
  add column if not exists publish_next_attempt_at timestamptz;

-- WHY: `external_post_id` (existing, 0002) is the provider's own
-- identifier; this is the human-followable permalink built from it (when
-- the provider exposes one) — shown on /admin/social once published (task
-- section 14). Nullable: not every provider necessarily returns one.
alter table public.social_posts
  add column if not exists external_post_url text;

-- WHY: a short, stable MACHINE code (e.g. 'timeout', 'rate_limited',
-- 'unauthorized', 'unavailable' — see src/social/publisher.ts's
-- PublishErrorCode) distinct from `last_error` (existing, 0002 — a human
-- SAFE SUMMARY string). The retry policy classifies retryable/non-retryable
-- by this code, not by parsing `last_error` text.
alter table public.social_posts
  add column if not exists publish_error_code text;

comment on column public.social_posts.publishing_started_at is
  'Set atomically when a scheduler tick claims this post for publishing (status -> publishing). Read by src/social/publishing/stale-recovery.ts to detect a row a crashed/timed-out Worker left stuck. Never meaningful once status has moved past publishing.';
comment on column public.social_posts.publish_last_attempt_at is
  'When a publish attempt last actually happened — distinct from updated_at, which any admin edit also touches.';
comment on column public.social_posts.publish_next_attempt_at is
  'Drives automatic-retry claiming for a failed row (src/social/publishing/claim-policy.ts). Null = no automatic retry scheduled (non-retryable failure, or the attempt cap was reached — src/social/publishing/retry-policy.ts).';
comment on column public.social_posts.external_post_url is
  'Human-followable permalink built from external_post_id, when the provider exposes one. Null until published (and possibly still null after, if the provider never returns one).';
comment on column public.social_posts.publish_error_code is
  'Short, stable machine code (see src/social/publisher.ts PublishErrorCode) — never a raw provider error payload. last_error (0002) carries the paired human-safe summary.';

-- -----------------------------------------------------------------------------
-- 2. Indexes — only what src/social/publishing/*.ts actually queries.
-- -----------------------------------------------------------------------------
-- The "status = 'scheduled' AND scheduled_at <= now()" due-claim path is
-- already covered by `social_posts_status_scheduled_idx (status,
-- scheduled_at)` from 0002 — no new index needed for it.

-- Powers "status = 'failed' AND publish_next_attempt_at <= now()" —
-- partial (most `failed` rows have this null: a non-retryable or
-- exhausted failure), same "don't index the common, never-filtered-by
-- case" reasoning as operational_events_unacknowledged_idx (0015).
create index if not exists social_posts_retry_due_idx
  on public.social_posts (publish_next_attempt_at)
  where publish_next_attempt_at is not null;

-- Powers stale-publishing detection — partial on the (small, transient)
-- set of rows currently mid-publish.
create index if not exists social_posts_publishing_started_idx
  on public.social_posts (publishing_started_at)
  where status = 'publishing';

-- -----------------------------------------------------------------------------
-- 3. operational_events — one more event type (task section 13)
-- -----------------------------------------------------------------------------
-- 'social_publish_failed' already exists (0015) — declared then as "no
-- writer yet"; src/social/publishing/outbox-service.ts is now that writer.
-- 'social_publishing_recovered' is new: a stale 'publishing' row this
-- outbox recovered back to a retryable/failed state (task section 12/13).
alter table public.operational_events
  drop constraint if exists operational_events_event_type_check;

alter table public.operational_events
  add constraint operational_events_event_type_check
    check (event_type in (
      'scheduler_tick_failed',
      'source_import_failed',
      'source_import_stuck',
      'source_recovered',
      'source_not_configured',
      'deal_evaluation_failed',
      'social_publish_failed',
      'notification_delivery_failed',
      'social_candidate_generation_failed',
      'social_publishing_recovered'
    ));

commit;
