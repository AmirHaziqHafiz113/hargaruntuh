-- =============================================================================
-- 0016_social_automation.sql
-- Cheapskit — automatic deal -> social queue pipeline foundation. Extends
-- `social_posts` (0002/0013) so an admin can tell a manually-created
-- candidate from an automatically-generated one, and so the automation
-- layer can detect a genuinely new price state on a reactivated/still-active
-- deal without spamming duplicate posts. Also widens `operational_events`'
-- (0015) event_type list by one value for the new
-- "social_candidate_generation_failed" boundary.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: new nullable/defaulted columns, one new CHECK constraint,
-- one new lookup index, and one widened CHECK constraint on an existing,
-- also-not-yet-executed migration's table. No column is dropped, no
-- existing row's meaning changes.
--
-- Safe to re-run: every `ADD COLUMN` is `IF NOT EXISTS`, every constraint is
-- `DROP ... IF EXISTS` before `ADD`, the index is `IF NOT EXISTS`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. social_posts.generation_source — manual vs. automated (task section 8)
-- -----------------------------------------------------------------------------
-- Default 'manual': every row written before this column existed (and every
-- row the existing admin "Generate Social Post" action writes, unless it
-- explicitly opts in) is manual — the safe, backward-compatible default.
-- src/social/service.ts's createSocialCandidatesForDeal() writes this
-- explicitly on every insert from now on; nothing else touches it.
alter table public.social_posts
  add column if not exists generation_source text not null default 'manual';

alter table public.social_posts
  drop constraint if exists social_posts_generation_source_check;

alter table public.social_posts
  add constraint social_posts_generation_source_check
    check (generation_source in ('manual', 'automated'));

comment on column public.social_posts.generation_source is
  '''manual'' (an admin pressed "Generate Social Post") or ''automated'' (the deal engine queued this after a deal became active — see src/social/automation/). Never changes after insert.';

-- Powers the /admin/social "Generation Source" filter (task section 8).
create index if not exists social_posts_generation_source_idx
  on public.social_posts (generation_source);

-- -----------------------------------------------------------------------------
-- 2. Price-state snapshot — reactivation/idempotency (task section 4)
-- -----------------------------------------------------------------------------
-- WHY: `social_posts_dedupe_idx` (0013) keys idempotency on (deal_id,
-- platform, content_version) — it stops a second automatic pass from
-- creating a duplicate candidate for the SAME deal+platform, but it has no
-- way to tell "the deal's price genuinely moved since the last candidate
-- was generated" from "nothing changed, this is just a re-evaluation" —
-- both look identical from content_version alone. These two columns record
-- the exact price state (current_price, reference_price) `deals` was
-- reporting at the moment THIS row's caption was generated — the same two
-- numbers already baked into the caption text itself, just also kept as
-- comparable data. src/social/automation/price-state.ts compares a deal's
-- LIVE current_price/reference_price against its most recent candidate's
-- snapshot to decide whether a genuinely new price state justifies a fresh
-- content_version, rather than reusing time elapsed (which this task's own
-- "prefer using price/deal state identity rather than time alone"
-- instruction rules out).
--
-- Nullable: `social_posts` is empty in every environment today (confirmed —
-- nothing writes to it yet), but even a hypothetical pre-existing row simply
-- has no known snapshot rather than failing a NOT NULL backfill.
alter table public.social_posts
  add column if not exists source_current_price numeric;

alter table public.social_posts
  add column if not exists source_reference_price numeric;

comment on column public.social_posts.source_current_price is
  'deals.current_price at the moment this row''s caption was generated — see src/social/automation/price-state.ts. Null for a row written before this column existed.';
comment on column public.social_posts.source_reference_price is
  'deals.reference_price at the moment this row''s caption was generated (nullable — a deal can have no genuine "was" price). See source_current_price.';

-- -----------------------------------------------------------------------------
-- 3. operational_events — one more event type (task section 9)
-- -----------------------------------------------------------------------------
-- Distinct from the existing 'social_publish_failed' (0015 — about a FUTURE
-- publisher failing to post EXTERNALLY, still unwritten today) and
-- 'deal_evaluation_failed' (about the deal engine's own price-drop
-- detection): this is specifically "the automatic social-candidate
-- generation step, layered on top of a successful deal activation, failed"
-- — see src/social/automation/queue-service.ts.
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
      'social_candidate_generation_failed'
    ));

commit;
