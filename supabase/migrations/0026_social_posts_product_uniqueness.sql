-- =============================================================================
-- 0026_social_posts_product_uniqueness.sql
-- Cheapskit — Social Publishing Queue: campaign grouping + per-sale-event
-- database-level uniqueness for social_posts.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Why this exists: "ONE PRODUCT + ONE SALE EVENT = ONE SOCIAL CAMPAIGN."
-- social_posts stays exactly what it already is — one row per PLATFORM
-- DELIVERY (never rewritten into a different table/architecture) — this
-- migration only adds the minimum grouping/dedup metadata needed:
--
--   product_id    — already added below (unchanged from this file's first
--                   version): the canonical product this delivery is about.
--   campaign_id   — NEW: every platform-delivery row belonging to the SAME
--                   campaign (e.g. an "x" row and a "threads" row created
--                   together for one product's one sale event) shares the
--                   SAME campaign_id. Nullable — a pre-campaign-model row,
--                   or a manual post, simply has none.
--   sale_event_key — NEW: a deterministic fingerprint
--                   (src/social/sale-event.ts's buildSaleEventKey — product
--                   + deal + price, never a timestamp/capture id/random
--                   queue id) identifying WHICH sale opportunity a campaign
--                   is about. Nullable for the same reason as campaign_id.
--
-- -----------------------------------------------------------------------------
-- Column: product_id (unchanged from this file's original version)
-- -----------------------------------------------------------------------------
-- A nullable, denormalized `product_id` column, derived from the SAME
-- deal_id -> deals.listing_id -> listings.product_id chain every social
-- query in this codebase already joins through. Nullable because a MANUAL
-- post has no deal at all (deal_id itself is nullable since
-- 0019_manual_social_posts.sql) and therefore no product to denormalize —
-- never backfilled or guessed for those rows.
--
-- src/social/service.ts's createOneCandidate — the ONE insert path every
-- caller (the manual "Generate Social Post" action, the automatic
-- deal-activation pipeline, and the Social Publishing Queue's batch
-- generator) already shares — sets product_id/campaign_id/sale_event_key
-- together, from the same deal/listing/product context it already loads.
-- There is no second insert path that could omit any of the three.
--
-- -----------------------------------------------------------------------------
-- Backfill (unchanged from this file's original version)
-- -----------------------------------------------------------------------------
-- Every PRE-EXISTING row whose product_id is still null is backfilled by
-- resolving the exact same chain, via a single UPDATE ... FROM. Rows that
-- cannot be resolved (deal_id is null — a manual post; or, in principle, an
-- orphaned deal/listing reference) are simply left as product_id = null —
-- NEVER deleted, NEVER modified otherwise. campaign_id/sale_event_key are
-- NOT backfilled for pre-existing rows at all — there is no reliable way to
-- reconstruct "which rows were originally created together as one
-- campaign" or "what price snapshot they shared" for historical data, and
-- guessing would be worse than leaving them null (a pre-existing row simply
-- predates the campaign model; it is still fully valid as an individual
-- delivery row, just not grouped). Safe to re-run: the
-- `where sp.product_id is null` guard means a second run only ever touches
-- rows the first run could not already resolve.
--
-- Backward-compatibility audit (a legacy row with campaign_id/sale_event_key
-- both null must still count as the product's own prior published social
-- history, and never be treated as "never posted before"): confirmed safe
-- WITHOUT a backfill. src/social/sale-event.ts's summarizeProductSaleHistory
-- reads `status`/`product_id`/`deal_id`/`source_current_price`/`published_at`
-- directly and only ever falls back to `campaign_id` as a GROUPING key
-- (never as a requirement for a row to count at all) — a legacy row with a
-- null campaign_id groups by its `deal_id` instead, so two legacy platform
-- rows (an "x" row and a "threads" row) for the SAME deal are still merged
-- into ONE prior sale event, never double-counted as two. See
-- src/social/sale-event.test.ts's dedicated "legacy rows" test group.
--
-- -----------------------------------------------------------------------------
-- Partial unique index — replaces the PERMANENT per-product ban
-- -----------------------------------------------------------------------------
-- This file's ORIGINAL version enforced a permanent, GLOBAL
-- `unique(product_id)` — "one product, one social post, ever." That rule
-- is now explicitly too strict: a product legitimately deserves a NEW
-- campaign for a genuinely NEW sale event later (src/social/sale-event.ts's
-- evaluateSaleEventEligibility — a 7-day cooldown, plus either a new
-- qualifying deal taking over or the same deal dropping materially (>=10%)
-- in price). The eligibility RULE is entirely application-layer (it needs
-- to read price/publish history, which a partial index's static WHERE
-- clause cannot express) — the database's own job is narrower: given the
-- application already decided "yes, generate a campaign for this exact
-- sale_event_key", stop the SAME sale_event_key from ever getting two
-- blocking delivery rows on the SAME platform, the concurrent-generation
-- race this task's own test (K) exercises.
--
-- Scoped to (sale_event_key, platform) — NOT product_id, and NOT
-- (product_id, platform): two DIFFERENT sale_event_key values for the SAME
-- product are exactly what a legitimate new campaign looks like, and must
-- never collide with each other or with an old, already-published
-- campaign's key. `platform` stays in the index (unchanged reasoning from
-- this file's prior version): one campaign still creates one row per
-- platform (an "x" row and a "threads" row sharing the same
-- sale_event_key), and a plain `unique(sale_event_key)` would incorrectly
-- reject the second platform's row for that same, legitimate campaign.
--
-- The partial index's WHERE clause lists EXACTLY the statuses
-- src/social/candidate-decision.ts's PRODUCT_BLOCKING_SOCIAL_STATUSES
-- constant already treats as blocking at the application layer (draft,
-- pending_review, approved, scheduled, publishing, published, failed) —
-- UNCHANGED from this file's original version; the two are meant to be
-- kept in sync by hand, since a raw SQL migration cannot import a
-- TypeScript constant. `rejected` and `cancelled` remain excluded — a
-- campaign that was never published may always be regenerated for the
-- same sale event.
--
-- NULL sale_event_key can never "silently defeat" this constraint: the
-- index's own `where sale_event_key is not null` means a manual post
-- (sale_event_key always null) is simply outside this constraint's scope
-- entirely — it was never subject to sale-event uniqueness in the first
-- place (it has no sale event). It does NOT mean an ordinary deal-backed
-- campaign row could ever slip through with a null sale_event_key —
-- createOneCandidate always computes and sets a real one for every
-- deal-backed insert.
--
-- -----------------------------------------------------------------------------
-- Concurrency
-- -----------------------------------------------------------------------------
-- With this index in place, two concurrent requests trying to generate a
-- campaign for the SAME sale_event_key (the SAME product, deal, and price
-- snapshot) — even for two DIFFERENT platforms of that one campaign, or
-- literally the same platform twice — can no longer both succeed:
-- Postgres itself rejects the second INSERT with a unique-violation
-- (SQLSTATE 23505). src/social/service.ts's createOneCandidate catches
-- exactly that error code and resolves it gracefully — looking up
-- whichever row actually won the race and returning it as an
-- already-queued result — never surfacing a raw database error or a 500
-- to the admin. A DIFFERENT sale_event_key (a genuinely new sale episode,
-- or the SAME episode at a materially different price) is, correctly,
-- never blocked by this index at all.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`, a null-guarded backfill, and
-- `DROP INDEX IF EXISTS` before `CREATE UNIQUE INDEX`, the same idiom every
-- other migration in this repo uses (see e.g. 0004, 0006, 0010, 0025).
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied. No existing migration is modified — this is still the same,
-- still-unapplied 0026, edited in place rather than superseded by a 0027.
-- =============================================================================

begin;

alter table public.social_posts
  add column if not exists product_id uuid references public.products (id) on delete restrict;

update public.social_posts sp
set product_id = l.product_id
from public.deals d
join public.listings l on l.id = d.listing_id
where sp.deal_id = d.id
  and sp.product_id is null;

create index if not exists social_posts_product_id_idx on public.social_posts (product_id);

alter table public.social_posts
  add column if not exists campaign_id uuid;

alter table public.social_posts
  add column if not exists sale_event_key text;

create index if not exists social_posts_campaign_id_idx on public.social_posts (campaign_id);

-- Remove the ORIGINAL permanent, global per-product rule.
drop index if exists public.social_posts_one_blocking_per_product_idx;

create unique index social_posts_one_blocking_per_sale_event_platform_idx
  on public.social_posts (sale_event_key, platform)
  where sale_event_key is not null
    and status in ('draft', 'pending_review', 'approved', 'scheduled', 'publishing', 'published', 'failed');

comment on column public.social_posts.product_id is
  'Denormalized canonical products.id this post is about, derived from deal_id -> deals.listing_id -> listings.product_id at insert time (src/social/service.ts). Null for a manual post with no deal reference (0019_manual_social_posts.sql), or a rare pre-0026 row this migration''s own backfill could not resolve.';

comment on column public.social_posts.campaign_id is
  'Groups every platform-delivery row created together for ONE product''s ONE sale event (e.g. an x row and a threads row share the same campaign_id) — src/social/service.ts assigns this once per createSocialCandidatesForDeal call. Null for a pre-campaign-model row or a manual post.';

comment on column public.social_posts.sale_event_key is
  'Deterministic fingerprint (src/social/sale-event.ts''s buildSaleEventKey: productId + dealId + price, never a timestamp/capture id/random queue id) identifying which sale opportunity a campaign is about. Enforces, at the database layer, "one blocking delivery row per sale event per platform" via social_posts_one_blocking_per_sale_event_platform_idx — replacing this file''s original permanent, global unique(product_id) rule, which is now handled entirely by src/social/sale-event.ts''s application-layer eligibility check (7-day cooldown + a new qualifying deal or a >=10% materially lower price).';

commit;
