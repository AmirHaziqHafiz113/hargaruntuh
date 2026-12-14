-- =============================================================================
-- 0034_marketing_engine.sql — Stage 12: Marketing Automation Engine
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT
--   until reviewed. The application degrades safely without it: every read
--   and write of these columns falls back to the pre-0034 behaviour when they
--   do not exist (see src/social/service.ts and src/marketing/facts-loader.ts).
--
-- Why this migration exists
-- -------------------------
-- `social_posts` already carries almost everything a marketing candidate needs
-- (deal_id, product_id, campaign_id, sale_event_key, platform, content_version,
-- source price snapshot, destination URL with src/campaign attribution, the
-- review -> approve -> schedule -> publish lifecycle and the outbox state).
-- The ONE thing it cannot hold is the engine's own decision record, which is
-- needed to answer "why was this posted, with which angle, was AI used, did
-- validation pass" later — and, for Stage 13, to join performance back to the
-- decision that produced it. That is a single additive jsonb column plus three
-- denormalised scalars that Stage 13 will GROUP BY:
--
--   marketing          jsonb   — the full decision record (engine version,
--                                 score components + penalties, angle +
--                                 evidence, eligibility/fatigue outcome,
--                                 copy source ai|deterministic, claim
--                                 validation result, suggested slot, schedule
--                                 decision, content fingerprint). No secrets,
--                                 no provider payloads. NULL for every
--                                 manual / pre-existing row.
--   marketing_angle    text    — HISTORICAL_LOW, BELOW_MARKET, ... (app-level
--                                 vocabulary; deliberately NOT a CHECK so a new
--                                 angle never needs a migration).
--   marketing_score    numeric — the 0-100 marketing score at decision time.
--   marketing_variant  text    — which generated copy variant: e.g.
--                                 'deterministic-v2' or 'ai-v0'.
--
-- Nothing else is added: no new status (the existing lifecycle maps onto the
-- requested one: candidate/generated = draft, validated = pending_review,
-- approved_for_queue = approved, expired = cancelled with
-- marketing.cancelReason), no new table (decisions for deals that were SKIPPED
-- are recomputed deterministically on the Marketing Desk from stored deal
-- evidence, so they need no storage), and no change to generation_source
-- (engine rows use the existing 'automated' value).
--
-- Safe to re-run: ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS.
-- =============================================================================

begin;

alter table public.social_posts
  add column if not exists marketing         jsonb,
  add column if not exists marketing_angle   text,
  add column if not exists marketing_score   numeric,
  add column if not exists marketing_variant text;

comment on column public.social_posts.marketing is
  'Stage 12 marketing engine decision record for this post (score components, angle + evidence, fatigue/eligibility outcome, copy source, claim validation, suggested slot). NULL for manual and pre-engine rows. Contains no secrets or provider responses.';
comment on column public.social_posts.marketing_angle is
  'Stage 12 content angle (HISTORICAL_LOW, BELOW_MARKET, BIG_RM_SAVING, ...). Application-level vocabulary, intentionally unconstrained.';
comment on column public.social_posts.marketing_score is
  'Stage 12 explainable 0-100 marketing score at decision time (NOT the deal score).';
comment on column public.social_posts.marketing_variant is
  'Stage 12 generated-copy variant identifier, e.g. deterministic-v2 or ai-v0 — the unit Stage 13 will compare.';

-- Stage 13 reads: performance by angle / variant.
create index if not exists social_posts_marketing_angle_idx
  on public.social_posts (marketing_angle, created_at desc)
  where marketing_angle is not null;

commit;
