-- =============================================================================
-- 0019_manual_social_posts.sql
-- Cheapskit — allows a `social_posts` row to exist with no linked deal, for
-- the admin-only free-form manual post composer (/admin/social's "Create
-- Manual Post").
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- -----------------------------------------------------------------------------
-- Why this migration is genuinely necessary (not a "nice to have")
-- -----------------------------------------------------------------------------
-- `social_posts.deal_id` was declared `not null references public.deals (id)
-- on delete restrict` in 0002_platform_foundation.sql, because every social
-- post before this task was generated FROM a deal (src/social/service.ts).
-- A free-form manual post (platform + text only, no deal reference at all —
-- this task's own explicit design) cannot satisfy that constraint: there is
-- no deal to reference, and inventing a placeholder/sentinel deal row would
-- corrupt deal analytics and the deal lifecycle for no real gain. Loosening
-- this one column is the minimal change that makes the feature possible.
--
-- -----------------------------------------------------------------------------
-- Safety
-- -----------------------------------------------------------------------------
-- Purely additive in effect (loosens a constraint, adds nothing that could
-- fail against existing rows): every existing `social_posts` row already has
-- a non-null `deal_id` (nothing before this task ever inserted a null one),
-- so dropping the NOT NULL constraint cannot violate any row that already
-- exists. The foreign key itself, and its `on delete restrict` behavior, are
-- both left completely untouched — a deal-based post still requires a real,
-- existing `deals` row exactly as before; only a null `deal_id` (meaning "no
-- deal at all") newly becomes legal.
--
-- Idempotent: `DROP NOT NULL` on a column that is already nullable is a
-- documented no-op in PostgreSQL, so this file is safe to re-run.
--
-- No other column, index, or constraint is touched. The existing unique
-- index `social_posts_dedupe_idx (deal_id, platform, content_version)` does
-- not need any change: PostgreSQL treats NULL as distinct from any other
-- NULL for uniqueness purposes, so multiple manual posts (deal_id = NULL)
-- for the same platform never collide with each other or with any deal-based
-- post.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

alter table public.social_posts
  alter column deal_id drop not null;

comment on column public.social_posts.deal_id is
  'The deal this post was generated from — null for an admin-authored manual post with no deal reference (src/lib/admin/social/actions.ts#createManualSocialPostAction). Still a real foreign key with ON DELETE RESTRICT when non-null: a deal-based post can never reference a deal that no longer exists.';

commit;
