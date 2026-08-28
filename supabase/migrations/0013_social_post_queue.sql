-- =============================================================================
-- 0013_social_post_queue.sql
-- Cheapskit — extends the existing `social_posts` table (created in
-- 0002_platform_foundation.sql) to support the admin review/approval/
-- scheduling workflow: deal -> social candidate -> admin review ->
-- approved/scheduled queue.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: new nullable/defaulted columns, a widened status list (a
-- superset of the values 0002 already allowed — nothing removed or renamed),
-- two new CHECK constraints, one new unique index, and three new lookup
-- indexes. No column is dropped, no existing row's meaning changes, and the
-- table's RLS posture (enabled, no public policy — see 0002's own comment
-- "social_posts — unpublished captions and scheduling are not public") is
-- untouched.
--
-- Safe to re-run: every `ADD COLUMN` is `IF NOT EXISTS`, every constraint is
-- `DROP ... IF EXISTS` before `ADD`, and every index is `IF NOT EXISTS`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied. Safe against an empty `social_posts` table (the table is empty
-- today — nothing in the codebase writes to it yet) as well as a populated
-- one: every new column is either nullable or has a safe default, so an
-- existing row never fails a NOT NULL backfill.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. New columns
-- -----------------------------------------------------------------------------

-- WHY destination_url: a social post must link back to Cheapskit, never
-- straight to a marketplace (src/lib/seo/site-url.ts's absoluteUrl() is the
-- one place that builds it, e.g. https://cheapskit.com/products/{slug}).
-- Nullable because an already-existing row (none exist today, but the
-- migration must not assume that) has no way to backfill this from other
-- columns without re-deriving it from the deal chain — every NEW row the
-- application writes always sets it.
alter table public.social_posts
  add column if not exists destination_url text;

-- WHY image_url: "image URL if available" per the social post domain model.
-- Nullable — not every listing/product has one, and a post is still valid
-- without it (the publisher can post text-only).
alter table public.social_posts
  add column if not exists image_url text;

-- WHY content_version: idempotency. createSocialCandidatesForDeal()
-- (src/social/service.ts) must not silently create repeated candidates for
-- the same (deal_id, platform) on every call, but an admin must still be able
-- to INTENTIONALLY regenerate/repost later. `content_version` is that escape
-- hatch: version 1 is the normal candidate; a deliberate regenerate bumps it
-- rather than being blocked by the uniqueness rule below.
alter table public.social_posts
  add column if not exists content_version integer not null default 1;

-- -----------------------------------------------------------------------------
-- 2. Widen the status list
-- -----------------------------------------------------------------------------
-- WHY: 0002 only allowed ('draft', 'queued', 'publishing', 'published',
-- 'failed', 'cancelled') — no room for an admin review/approval/scheduling
-- workflow. This adds 'pending_review', 'approved', 'scheduled', 'rejected'.
--
-- Every value 0002 already allowed is KEPT, including 'queued' — nothing in
-- the codebase writes 'queued' today (verified: no application code touches
-- `social_posts` yet), but removing an already-declared allowed value is a
-- narrowing change this task's "do not rename existing values unnecessarily"
-- guidance argues against. This is a strict superset of the old list, so no
-- existing row (if any existed) could ever violate it.
--
-- Same constraint name, reused rather than renamed, since it is still the one
-- and only rule governing this column — same convention 0004_deal_management.sql
-- used for deals_expires_after_starts.
alter table public.social_posts
  drop constraint if exists social_posts_status_check;

alter table public.social_posts
  add constraint social_posts_status_check
    check (status in (
      'draft', 'pending_review', 'approved', 'scheduled', 'queued',
      'publishing', 'published', 'rejected', 'cancelled', 'failed'
    ));

comment on column public.social_posts.status is
  'draft -> pending_review -> approved -> scheduled -> publishing -> published, with rejected/cancelled/failed as terminal/manual states. See src/social/lifecycle.ts for the exact admin-facing transition table. ''queued'' is kept for backward compatibility with the original 0002 schema but is not written by any current code path.';

-- -----------------------------------------------------------------------------
-- 3. New CHECK constraints
-- -----------------------------------------------------------------------------

-- Same non-blank rule 0002 already applies to `platform` (social_posts_platform_not_blank).
alter table public.social_posts
  drop constraint if exists social_posts_caption_not_blank;

alter table public.social_posts
  add constraint social_posts_caption_not_blank
    check (length(trim(caption)) > 0);

-- A generous, deliberately platform-agnostic cap (Instagram's own limit,
-- comfortably above every other supported channel's) — a defensive backstop
-- against a runaway caption, not a real per-platform limit. Per-platform
-- length rules belong in src/social/caption.ts's channel-aware formatting,
-- not the database.
alter table public.social_posts
  drop constraint if exists social_posts_caption_max_length;

alter table public.social_posts
  add constraint social_posts_caption_max_length
    check (length(caption) <= 2200);

-- Enforces "social links must point to Cheapskit, not directly to a
-- marketplace" at the database level too, not just in application code.
-- Null is allowed (see the destination_url column comment above).
alter table public.social_posts
  drop constraint if exists social_posts_destination_is_cheapskit;

alter table public.social_posts
  add constraint social_posts_destination_is_cheapskit
    check (destination_url is null or destination_url like 'https://cheapskit.com/%');

alter table public.social_posts
  drop constraint if exists social_posts_content_version_positive;

alter table public.social_posts
  add constraint social_posts_content_version_positive
    check (content_version >= 1);

-- -----------------------------------------------------------------------------
-- 4. Idempotency: one row per (deal, platform, content_version)
-- -----------------------------------------------------------------------------
-- WHY: this is the actual duplicate-prevention rule. A second call to
-- createSocialCandidatesForDeal() for the same deal+platform+version is
-- rejected at the database level, not just by an application-side check that
-- could race. It does NOT block an intentional repost: bumping
-- content_version (an explicit "regenerate" request, never automatic) is a
-- new, distinct row this index does not touch.
create unique index if not exists social_posts_dedupe_idx
  on public.social_posts (deal_id, platform, content_version);

-- -----------------------------------------------------------------------------
-- 5. Lookup indexes
-- -----------------------------------------------------------------------------
-- Only what's actually queried by src/lib/admin/social/queries.ts and
-- src/social/service.ts. `status` and `scheduled_at` are deliberately NOT
-- given their own new index: `social_posts_status_scheduled_idx (status,
-- scheduled_at)` already exists from 0002 and already covers a `status`-only
-- filter (its leading column) as well as the publisher's future
-- "status = X AND scheduled_at <= now()" due-work query — adding a second,
-- narrower index on either column alone would be redundant.

-- "Does a candidate already exist for this deal+platform?" — the
-- idempotency check in src/social/service.ts, and the /admin/deals ->
-- /admin/social "View Social Posts" link. Also serves any `deal_id`-alone
-- lookup, since it is this index's leading column.
create index if not exists social_posts_deal_platform_idx
  on public.social_posts (deal_id, platform);

-- The admin platform filter, independent of status.
create index if not exists social_posts_platform_idx
  on public.social_posts (platform);

-- The admin list's default "newest first" sort/pagination when no other
-- filter narrows the row set first.
create index if not exists social_posts_created_at_idx
  on public.social_posts (created_at desc);

commit;
