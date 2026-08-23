-- =============================================================================
-- 0002_platform_foundation.sql
-- HargaRuntuh — ingestion, deal detection, affiliate tracking and social queue.
-- =============================================================================
--
--   !! NOT YET EXECUTED — PREPARED FOR MANUAL REVIEW !!
--
-- This migration is additive. It creates new tables only. It does not alter,
-- rename or drop anything created by 0001_core_schema.sql, and it does not
-- touch the existing rows in `marketplaces` or `categories`.
--
-- Review checklist before running:
--   1. Confirm the ON DELETE behaviour below matches how you want history to
--      survive. The choices are deliberate and explained inline.
--   2. Confirm the CHECK constraint value sets. They are the cheap-to-change
--      option (a plain `alter table ... drop constraint` + re-add) precisely
--      because the vocabularies will move as the product does. That is why
--      no PostgreSQL enum types are used anywhere in this file.
--   3. Confirm the RLS posture in the final section: `deals` is the only table
--      here the browser can read, and nothing here is writable from the browser.
--
-- Run it once, in the Supabase SQL editor, as a single transaction.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- data_sources — where listings come from.
--
-- `source_type` is intentionally free text with only a non-empty check. The
-- conceptual vocabulary today is 'fixture', 'feed', 'api' and 'manual', but a
-- restrictive CHECK here would mean a migration every time a marketplace needs
-- a slightly different integration shape. The column is documented instead.
-- -----------------------------------------------------------------------------
create table if not exists public.data_sources (
  id              uuid        primary key default gen_random_uuid(),
  -- Nullable: a source can be marketplace-agnostic (a manual editor upload).
  -- SET NULL rather than CASCADE so removing a marketplace never silently
  -- deletes its ingestion configuration and the import history hanging off it.
  marketplace_id  uuid        references public.marketplaces (id) on delete set null,
  name            text        not null,
  slug            text        not null unique,
  source_type     text        not null,
  is_active       boolean     not null default true,
  configuration   jsonb       not null default '{}'::jsonb,
  last_success_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint data_sources_source_type_not_blank
    check (length(trim(source_type)) > 0)
);

comment on column public.data_sources.source_type is
  'Conceptual values: fixture | feed | api | manual. Deliberately unconstrained so new integration shapes do not require a migration.';
comment on column public.data_sources.configuration is
  'Per-source settings (endpoint, credentials reference, selectors). Never store raw secrets here.';

-- -----------------------------------------------------------------------------
-- import_runs — one row per ingestion execution.
--
-- RESTRICT on the source: an import run is the audit trail of what happened.
-- Deleting a data source must not erase the record that it ever ran. Deactivate
-- the source (`is_active = false`) instead of deleting it.
-- -----------------------------------------------------------------------------
create table if not exists public.import_runs (
  id              uuid        primary key default gen_random_uuid(),
  data_source_id  uuid        not null references public.data_sources (id) on delete restrict,
  status          text        not null default 'queued',
  started_at      timestamptz not null default now(),
  completed_at    timestamptz,
  items_received  integer     not null default 0,
  items_processed integer     not null default 0,
  items_created   integer     not null default 0,
  items_updated   integer     not null default 0,
  items_rejected  integer     not null default 0,
  error_count     integer     not null default 0,
  metadata        jsonb       not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),

  constraint import_runs_status_check
    check (status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  constraint import_runs_counters_non_negative
    check (
      items_received  >= 0 and
      items_processed >= 0 and
      items_created   >= 0 and
      items_updated   >= 0 and
      items_rejected  >= 0 and
      error_count     >= 0
    ),
  constraint import_runs_completed_after_started
    check (completed_at is null or completed_at >= started_at)
);

-- -----------------------------------------------------------------------------
-- import_errors — per-item failures within a run.
--
-- CASCADE is correct here, and is the only cascade in this file pointing at
-- history: an error line is a detail of its run and is meaningless without it.
-- Runs themselves are protected by the RESTRICT above.
-- -----------------------------------------------------------------------------
create table if not exists public.import_errors (
  id                 bigint      generated always as identity primary key,
  import_run_id      uuid        not null references public.import_runs (id) on delete cascade,
  external_reference text,
  error_code         text,
  message            text        not null,
  payload            jsonb,
  created_at         timestamptz not null default now()
);

comment on column public.import_errors.external_reference is
  'Marketplace-side identifier of the item that failed, when known. Free text: the run may fail before the id can be parsed.';

-- -----------------------------------------------------------------------------
-- deals — a listing that has been evaluated and judged worth surfacing.
--
-- A listing is NOT automatically a deal. Rows land as 'candidate' and only
-- become 'active' once the evaluator is satisfied.
--
-- CASCADE on the listing: a deal is derived state with no meaning once its
-- listing is gone. Analytics that must outlive it (affiliate_clicks) hold their
-- own reference and are protected separately.
--
-- Note: `status` here is the DB lifecycle, which is not the same vocabulary as
-- the presentational `DealStatus` in src/types/deal.ts ('expiring-soon',
-- 'sold-out', ...). The UI status is derived at render time from prices and
-- `expires_at`; it is deliberately not persisted.
-- -----------------------------------------------------------------------------
create table if not exists public.deals (
  id                uuid        primary key default gen_random_uuid(),
  listing_id        uuid        not null references public.listings (id) on delete cascade,
  status            text        not null default 'candidate',
  score             numeric     not null default 0,
  current_price     numeric     not null,
  reference_price   numeric,
  savings_amount    numeric,
  discount_percent  numeric,
  reason            jsonb       not null default '{}'::jsonb,
  detected_at       timestamptz not null default now(),
  starts_at         timestamptz not null default now(),
  expires_at        timestamptz,
  last_evaluated_at timestamptz not null default now(),
  is_featured       boolean     not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint deals_status_check
    check (status in ('candidate', 'active', 'expired', 'rejected', 'hidden')),
  constraint deals_score_non_negative
    check (score >= 0),
  constraint deals_prices_non_negative
    check (
      current_price >= 0 and
      (reference_price is null or reference_price >= 0) and
      (savings_amount is null or savings_amount >= 0)
    ),
  constraint deals_discount_percent_range
    check (discount_percent is null or (discount_percent >= 0 and discount_percent <= 100)),
  constraint deals_expires_after_starts
    check (expires_at is null or expires_at > starts_at)
);

comment on column public.deals.reason is
  'Why the evaluator scored this listing the way it did. Diagnostic payload, safe to reshape.';

-- One live deal per listing at a time. Historic rows (expired/rejected/hidden)
-- and unpromoted candidates are unaffected, so the price history of a listing
-- can still accumulate many deal rows over time.
create unique index if not exists deals_one_active_per_listing
  on public.deals (listing_id)
  where status = 'active';

-- -----------------------------------------------------------------------------
-- affiliate_clicks — outbound click log. This is revenue attribution data.
--
-- Privacy: this table intentionally stores NO ip address, NO user agent, NO
-- email, NO session or user id, and no other personal information. It records
-- what was clicked and in what context, nothing about who clicked it. Do not
-- add such columns without revisiting that decision.
--
-- RESTRICT on listing and marketplace: attribution history must not disappear
-- because a listing was cleaned up. Deactivate listings rather than deleting
-- them. `deal_id` is nullable, so it SET NULLs instead — a click still counts
-- even after the deal it came from is gone.
-- -----------------------------------------------------------------------------
create table if not exists public.affiliate_clicks (
  id             bigint      generated always as identity primary key,
  listing_id     uuid        not null references public.listings (id) on delete restrict,
  deal_id        uuid        references public.deals (id) on delete set null,
  marketplace_id uuid        not null references public.marketplaces (id) on delete restrict,
  placement      text,
  campaign       text,
  referrer       text,
  clicked_at     timestamptz not null default now()
);

comment on table public.affiliate_clicks is
  'Outbound affiliate click log. Contains no personal data by design: no IP, no user agent, no user identifier.';
comment on column public.affiliate_clicks.placement is
  'Where on the site the click came from, e.g. "homepage-trending", "deal-page".';
comment on column public.affiliate_clicks.referrer is
  'Internal page or campaign the click originated from. Not the raw HTTP Referer header.';

-- -----------------------------------------------------------------------------
-- social_posts — the publishing queue for deal announcements.
--
-- RESTRICT on the deal, not CASCADE: once something has been published to an
-- external platform, that record is history and must survive the deal being
-- tidied up. Because `deals.listing_id` cascades, this also means deleting a
-- listing that has published posts fails loudly instead of quietly destroying
-- the publishing trail. Set the deal to 'hidden' or 'expired' rather than
-- deleting it.
--
-- `platform` is free text for the same reason as `data_sources.source_type`:
-- adding a network should not need a migration. `status` is constrained,
-- because the publisher's state machine depends on it.
-- -----------------------------------------------------------------------------
create table if not exists public.social_posts (
  id               uuid        primary key default gen_random_uuid(),
  deal_id          uuid        not null references public.deals (id) on delete restrict,
  platform         text        not null,
  status           text        not null default 'draft',
  caption          text        not null,
  scheduled_at     timestamptz,
  published_at     timestamptz,
  external_post_id text,
  attempt_count    integer     not null default 0,
  last_error       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  constraint social_posts_status_check
    check (status in ('draft', 'queued', 'publishing', 'published', 'failed', 'cancelled')),
  constraint social_posts_platform_not_blank
    check (length(trim(platform)) > 0),
  constraint social_posts_attempt_count_non_negative
    check (attempt_count >= 0)
);

comment on column public.social_posts.platform is
  'Conceptual values: facebook | instagram | tiktok | telegram | x | threads. Deliberately unconstrained.';

-- =============================================================================
-- Indexes
-- =============================================================================
-- Only the access paths the application will actually use. Single-column
-- indexes that are already the leading column of a composite index below are
-- omitted, as are indexes on columns with very low cardinality on their own.

-- "What did this source do, most recent first."
create index if not exists import_runs_source_started_idx
  on public.import_runs (data_source_id, started_at desc);

-- "Show me the failures for this run."
create index if not exists import_errors_run_idx
  on public.import_errors (import_run_id, created_at desc);

-- "Does this listing already have a deal?" — the evaluator's lookup.
create index if not exists deals_listing_idx
  on public.deals (listing_id);

-- "Best deals in this lifecycle state."
create index if not exists deals_status_score_idx
  on public.deals (status, score desc);

-- The homepage feed: newest live deals. Partial, so it stays small as expired
-- and rejected rows accumulate.
create index if not exists deals_active_detected_idx
  on public.deals (detected_at desc)
  where status = 'active';

-- Click attribution, per listing and per deal, over a date range.
create index if not exists affiliate_clicks_listing_clicked_idx
  on public.affiliate_clicks (listing_id, clicked_at desc);

create index if not exists affiliate_clicks_deal_clicked_idx
  on public.affiliate_clicks (deal_id, clicked_at desc)
  where deal_id is not null;

-- The publisher's due-work query.
create index if not exists social_posts_status_scheduled_idx
  on public.social_posts (status, scheduled_at);

-- =============================================================================
-- Row Level Security
-- =============================================================================
-- RLS is enabled on every new table.
--
-- The browser's publishable key (anon / authenticated) gets exactly ONE thing:
-- SELECT on deals that are currently live. Everything else in this migration is
-- operational or commercial data and is not reachable from the browser at all.
--
-- With RLS enabled and no matching policy, a request is refused. So the tables
-- below with no policy are fully closed to the browser — that absence IS the
-- control, and it is why there are no INSERT/UPDATE/DELETE policies anywhere in
-- this file.
--
-- Trusted server code uses SUPABASE_SECRET_KEY (service role), which bypasses
-- RLS. That is how ingestion writes, how deal evaluation writes, and how
-- affiliate clicks will be recorded — via a server route, never from the
-- browser directly.

alter table public.data_sources     enable row level security;
alter table public.import_runs      enable row level security;
alter table public.import_errors    enable row level security;
alter table public.deals            enable row level security;
alter table public.affiliate_clicks enable row level security;
alter table public.social_posts     enable row level security;

-- The only public read in this migration. A deal is visible to the browser only
-- while it is genuinely live: promoted to 'active', already started, and not
-- yet expired. Candidates, rejected deals and hidden deals never leak.
create policy "Public read active deals"
  on public.deals
  for select
  to anon, authenticated
  using (
    status = 'active'
    and starts_at <= now()
    and (expires_at is null or expires_at > now())
  );

-- Deliberately NO policies on:
--   data_sources     — ingestion configuration
--   import_runs      — operational history
--   import_errors    — operational history, may echo raw upstream payloads
--   affiliate_clicks — commercial attribution data; written server-side only
--   social_posts     — unpublished captions and scheduling are not public

commit;
