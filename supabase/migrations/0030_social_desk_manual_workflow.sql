-- =============================================================================
-- 0030_social_desk_manual_workflow.sql
-- Cheapskit — Daily Social Deal Desk: manual per-platform posting status,
-- staff preparation lease, and cached AI-generated captions.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- -----------------------------------------------------------------------------
-- Why this migration is genuinely necessary (not a redesign)
-- -----------------------------------------------------------------------------
-- The Daily Social Deal Desk (staff pick a today's candidate, copy
-- AI-generated platform copy, paste it manually, mark it posted) reuses
-- `social_posts` AS-IS for its "one candidate per campaign_id, one row per
-- platform" shape — no new table, no second social subsystem. It adds only
-- what genuinely does not exist yet:
--
--   manual_status          — the Desk's OWN ready/posted/skipped vocabulary,
--                             DELIBERATELY SEPARATE from the existing
--                             `status` column (draft/pending_review/
--                             approved/scheduled/publishing/published/
--                             rejected/cancelled/failed), which belongs to
--                             the existing automated review/outbox pipeline
--                             (0013/0016/0017) and is never overloaded here.
--                             A manual "Mark Posted"/"Mark Skipped" action
--                             ALSO mirrors the result onto `status`
--                             (published/rejected — see
--                             src/lib/admin/social-desk/posting-kit-actions.ts)
--                             so the EXISTING sale-event cooldown engine
--                             (src/social/sale-event.ts, evaluateSaleEventEligibility)
--                             keeps working unmodified for manually-posted
--                             campaigns too — this migration does not touch
--                             or duplicate that logic.
--   posted_by              — which admin (email) marked a platform posted.
--   preparing_by/
--   preparing_until        — the lightweight 10-15 minute staff claim/lease
--                             (task section 25) so two staff can't both
--                             prepare the same candidate at once. Expires
--                             automatically (a lease past preparing_until is
--                             simply treated as free, never a permanent
--                             lock) — no cron/cleanup job needed.
--   ai_caption /
--   ai_caption_fingerprint /
--   ai_caption_generated_at /
--   ai_caption_source      — the DeepSeek-generated (or deterministic
--                             fallback) copy shown in the Posting Kit,
--                             cached by a fingerprint of the FACTS used to
--                             generate it (task section 17: "DeepSeek calls
--                             = 0" when facts are unchanged). Deliberately
--                             SEPARATE from the existing `caption` column
--                             (which remains whatever the automated
--                             review/outbox pipeline's own deterministic
--                             generateCaption() wrote) — the Desk's AI copy
--                             is a distinct, additive concept, never a
--                             silent behavior change to the existing
--                             pipeline's own caption.
--
-- -----------------------------------------------------------------------------
-- Safety
-- -----------------------------------------------------------------------------
-- Purely additive: every new column is nullable or has a safe default.
-- Every `ADD COLUMN` is `IF NOT EXISTS`, every constraint is
-- `DROP ... IF EXISTS` before `ADD`, every index is `IF NOT EXISTS` — safe
-- to re-run. No existing column, index, constraint, or RLS policy is
-- touched. One transaction: if anything fails, nothing here is applied.
-- =============================================================================

begin;

alter table public.social_posts
  add column if not exists manual_status text not null default 'ready',
  add column if not exists posted_by text,
  add column if not exists preparing_by text,
  add column if not exists preparing_until timestamptz,
  add column if not exists ai_caption text,
  add column if not exists ai_caption_fingerprint text,
  add column if not exists ai_caption_generated_at timestamptz,
  add column if not exists ai_caption_source text;

alter table public.social_posts
  drop constraint if exists social_posts_manual_status_check;

alter table public.social_posts
  add constraint social_posts_manual_status_check
  check (manual_status in ('ready', 'posted', 'skipped'));

alter table public.social_posts
  drop constraint if exists social_posts_ai_caption_source_check;

alter table public.social_posts
  add constraint social_posts_ai_caption_source_check
  check (ai_caption_source is null or ai_caption_source in ('deepseek', 'fallback'));

comment on column public.social_posts.manual_status is
  'Daily Social Deal Desk''s own READY/POSTED/SKIPPED per-platform state — separate from `status` (the existing automated review/outbox pipeline''s lifecycle). Default ''ready'' for every existing and future row.';
comment on column public.social_posts.posted_by is
  'Admin email who pressed "Mark <Platform> Posted" — null until posted.';
comment on column public.social_posts.preparing_by is
  'Admin email currently holding the Posting Kit claim lease for this candidate/platform row''s campaign — see preparing_until.';
comment on column public.social_posts.preparing_until is
  'Lease expiry for preparing_by (task section 25: 10-15 minutes). A row whose preparing_until has passed is treated as unclaimed, never a permanent lock.';
comment on column public.social_posts.ai_caption is
  'DeepSeek-generated (or deterministic-fallback) platform copy shown in the Social Desk Posting Kit — independent of the existing `caption` column.';
comment on column public.social_posts.ai_caption_fingerprint is
  'Fingerprint of the factual inputs (price, previous price, discount, saving, event type) used to generate ai_caption — unchanged fingerprint means the cached copy is reused, zero new DeepSeek calls (task section 17).';
comment on column public.social_posts.ai_caption_source is
  '''deepseek'' when DeepSeek actually produced ai_caption, ''fallback'' when the deterministic generator (src/social/caption.ts) was used instead (DeepSeek unavailable, or its output failed fact validation).';

-- The Desk's own "who is preparing what" lookup — small, bounded (only rows
-- with an active lease ever match), never a hot path for public traffic.
create index if not exists social_posts_preparing_idx
  on public.social_posts (preparing_until)
  where preparing_by is not null;

-- The Desk's own "today's ready candidates" lookup — bounded by manual_status
-- and created_at, the same MYT-day-boundary filter
-- src/lib/admin/social-desk/today-queries.ts applies in application code.
create index if not exists social_posts_manual_status_created_idx
  on public.social_posts (manual_status, created_at);

commit;
