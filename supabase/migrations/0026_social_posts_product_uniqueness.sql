-- =============================================================================
-- 0026_social_posts_product_uniqueness.sql
-- Cheapskit — Social Publishing Queue: database-level canonical-product
-- uniqueness for social_posts.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Why this exists: the Social Publishing Queue feature's hard rule is "every
-- social post uses a DIFFERENT canonical products.id" (never by listing id,
-- deal id, or title). This migration makes that rule a real database
-- constraint, not merely an application-level check (which is still what
-- protects against the exact same deal_id racing itself — see
-- social_posts_dedupe_idx (deal_id, platform, content_version),
-- 0013_social_post_queue.sql — and remains the first line of defense there).
--
-- -----------------------------------------------------------------------------
-- Column: product_id
-- -----------------------------------------------------------------------------
-- A nullable, denormalized `product_id` column, derived from the SAME
-- deal_id -> deals.listing_id -> listings.product_id chain every social
-- query in this codebase already joins through. Nullable because a MANUAL
-- post has no deal at all (deal_id itself is nullable since
-- 0019_manual_social_posts.sql) and therefore no product to denormalize —
-- never backfilled or guessed for those rows.
--
-- Going forward, src/social/service.ts's createOneCandidate — the ONE
-- insert path every caller (the manual "Generate Social Post" action, the
-- automatic deal-activation pipeline, and the Social Publishing Queue's
-- batch generator) already shares — sets this column once, from the same
-- deal/listing/product context it already loads to build the caption and
-- destination URL. There is no second insert path that could omit it.
--
-- -----------------------------------------------------------------------------
-- Backfill
-- -----------------------------------------------------------------------------
-- Every PRE-EXISTING row whose product_id is still null (i.e. every row
-- created before this migration/the application change above) is backfilled
-- by resolving the exact same chain, via a single UPDATE ... FROM. Rows
-- that cannot be resolved (deal_id is null — a manual post; or, in
-- principle, an orphaned deal/listing reference) are simply left as
-- product_id = null — NEVER deleted, NEVER modified otherwise, matching
-- this task's own "do not destroy historical/orphan rows if some cannot be
-- resolved" instruction. Safe to re-run: the `where sp.product_id is null`
-- guard means a second run only ever touches rows the first run could not
-- already resolve (there should be none left).
--
-- -----------------------------------------------------------------------------
-- Partial unique index — the actual database-level enforcement
-- -----------------------------------------------------------------------------
-- Scoped to `product_id` ALONE — deliberately GLOBAL, never
-- `(product_id, platform)`. The user's own rule is explicit: "EVERY SOCIAL
-- POST MUST USE A DIFFERENT CANONICAL PRODUCT." Once a product has ONE
-- blocking post on ANY channel (X, Threads, or any future one), it may
-- never be automatically selected for another — on that same channel OR a
-- different one. `(product_id, platform)` was tried first and rejected: it
-- would have let Product A get an X post AND a Threads post simultaneously
-- (two social posts for one product), which is exactly what this rule
-- forbids. This is the actual race this task's own example illustrates
-- (Product A / Listing 1, Product A / Listing 2 -> only ONE of them may
-- ever have a blocking row, on any platform, at all).
--
-- Concretely, this means src/social/service.ts's createSocialCandidatesForDeal
-- can no longer successfully insert BOTH an "x" row and a "threads" row for
-- the same product/deal in one call — the second platform's insert loses
-- the race to the first and is gracefully resolved as the already-existing
-- row (see createOneCandidate's own unique-violation handling) rather than
-- becoming a second, distinct post. That is intentional, not a bug: a
-- product gets automatically posted to exactly one channel, whichever wins
-- the (single, sequential) insert order.
--
-- The partial index's WHERE clause lists EXACTLY the statuses
-- src/social/candidate-decision.ts's PRODUCT_BLOCKING_SOCIAL_STATUSES
-- constant already treats as blocking at the application layer (draft,
-- pending_review, approved, scheduled, publishing, published, failed) — the
-- two are meant to be kept in sync by hand, since a raw SQL migration
-- cannot import a TypeScript constant. `rejected` and `cancelled` are
-- deliberately excluded: a post that was never published never blocks a
-- fresh attempt for its product (task: "A rejected social draft MAY be
-- regenerated... because it was never published"). `failed` IS included:
-- an already-failed publish attempt still occupies that product's queue
-- slot until an admin retries it (which moves it out of `failed`) or
-- explicitly rejects/cancels it — this feature's own deliberate choice,
-- matching current app policy.
--
-- NULL product_id can never "silently defeat" this constraint: the index's
-- own `where product_id is not null` means a manual post (product_id
-- always null) is simply outside this constraint's scope entirely — it was
-- never subject to product uniqueness in the first place (it has no
-- product). It does NOT mean an ordinary deal-backed post could ever slip
-- through with a null product_id — createOneCandidate always resolves and
-- sets a real product_id for every deal-backed insert; the ONLY way a
-- deal-backed row would end up with product_id null is a pre-migration row
-- the backfill above could not resolve (a genuine orphan), which is exactly
-- the historical-data edge case this migration already documents as
-- acceptable to leave alone rather than destroy.
--
-- -----------------------------------------------------------------------------
-- Concurrency
-- -----------------------------------------------------------------------------
-- With this GLOBAL index in place, two concurrent requests trying to
-- enqueue the SAME product — even for two DIFFERENT platforms (e.g. one
-- request generating an X post for Product A while another generates a
-- Threads post for the very same Product A) — can no longer both succeed:
-- Postgres itself rejects the second INSERT with a unique-violation
-- (SQLSTATE 23505). src/social/service.ts's createOneCandidate catches
-- exactly that error code and resolves it gracefully — looking up
-- whichever row actually won the race (on whichever platform it happened
-- to be for) and returning it as an already-queued result — never
-- surfacing a raw database error or a 500 to the admin.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`, a null-guarded backfill, and
-- `DROP INDEX IF EXISTS` before `CREATE UNIQUE INDEX`, the same idiom every
-- other migration in this repo uses (see e.g. 0004, 0006, 0010, 0025).
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied. No existing migration is modified. If any PRE-EXISTING data
-- already violates this new constraint (two blocking-status rows already
-- sharing a product, on any platform, from before this rule was enforced),
-- the final CREATE UNIQUE INDEX below will fail loudly rather than
-- silently accepting bad data — that is a genuine, pre-existing data
-- problem this migration deliberately surfaces rather than papering over;
-- resolving it (e.g. rejecting/cancelling the duplicate manually) is a
-- one-time, separate, human decision, not something this migration should
-- guess at.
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

drop index if exists public.social_posts_one_blocking_per_product_idx;

create unique index social_posts_one_blocking_per_product_idx
  on public.social_posts (product_id)
  where product_id is not null
    and status in ('draft', 'pending_review', 'approved', 'scheduled', 'publishing', 'published', 'failed');

comment on column public.social_posts.product_id is
  'Denormalized canonical products.id this post is about, derived from deal_id -> deals.listing_id -> listings.product_id at insert time (src/social/service.ts). Null for a manual post with no deal reference (0019_manual_social_posts.sql), or a rare pre-0026 row this migration''s own backfill could not resolve. Enforces, at the database layer, the Social Publishing Queue''s "one canonical product = one automatic social post, GLOBALLY across every platform" rule via social_posts_one_blocking_per_product_idx, mirroring deals_one_active_per_listing''s own partial-unique-index idiom (0002_platform_foundation.sql).';

commit;
