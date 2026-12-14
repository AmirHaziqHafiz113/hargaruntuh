-- =============================================================================
-- 0033_price_market_intelligence.sql
-- Cheapskit — Price & Market Intelligence: persistent retailer price observations
-- + a tiny per-product refresh-state table.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT
--   until reviewed. Purely additive: two new tables, no change to any existing
--   table/column/constraint, no edit of an earlier migration.
--
-- Why this is the MINIMUM
-- -----------------------
-- Historical price intelligence needs NO new storage: it is derived at read time
-- from the existing `price_history` (+ `listings`/`products`), so every price
-- Cheapskit has already recorded becomes useful immediately — nothing to backfill.
--
-- What did not exist anywhere durable is the EXTERNAL market evidence. Accepted
-- retailer prices only lived inside one deal's `reason` jsonb, so the next run had
-- to re-fetch everything in a request-starved Worker invocation. Hence:
--
--   market_price_observations   one credible observation of a Malaysian retail price
--                               (or an official RRP) for a product identity, with its
--                               provenance, retailer credibility, identity confidence,
--                               variant-safety signal, evidence quality and expiry.
--   market_intelligence_state   when a product's intelligence was last attempted/refreshed
--                               (drives refresh priority and failure back-off).
--
-- Identity linkage: `query_key` is a normalised brand|model|variant fingerprint that
-- both the Shopee candidate and a refresh job can compute locally (zero requests), so
-- a brand-new listing can immediately reuse earlier observations. `product_id` /
-- `listing_id` are filled when known (nullable, SET NULL on delete).
--
-- Dedup + retention: one row per (query_key, url, observed_day) — a retailer page
-- re-observed the same day updates in place; a new day appends, which is also the
-- retailer-price history. `expires_at` marks when an observation stops counting as
-- evidence; src/intelligence/retention.ts compacts old rows (keeps the latest per
-- (query_key, url) and anything newer than the retention window). `price_history`
-- itself is never touched.
--
-- No public RLS policy — supabaseAdmin only. Observations store prices and public
-- retailer URLs only; no personal data.
-- =============================================================================

create table if not exists public.market_price_observations (
  id                  bigint      generated always as identity primary key,
  query_key           text        not null,
  product_id          uuid        references public.products (id) on delete set null,
  listing_id          uuid        references public.listings (id) on delete set null,
  hostname            text        not null,
  merchant_name       text        not null,
  source_type         text        not null,
  product_title       text,
  price               numeric     not null,
  currency            text        not null default 'MYR',
  url                 text        not null,
  availability        text        not null default 'unknown',
  identity_confidence text        not null,
  variant_safety      text        not null,
  evidence_quality    text        not null,
  is_official_rrp     boolean     not null default false,
  evidence_source     text        not null default 'retail_acquisition',
  observed_at         timestamptz not null,
  observed_day        date        not null,
  expires_at          timestamptz not null,
  metadata            jsonb       not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),

  constraint market_price_observations_price_positive check (price > 0),
  constraint market_price_observations_source_type_check
    check (source_type in ('OFFICIAL_MY_RRP', 'AUTHORIZED_RETAILER', 'ESTABLISHED_RETAILER', 'MARKETPLACE', 'VERIFIED_UNKNOWN_RETAILER')),
  constraint market_price_observations_identity_check check (identity_confidence in ('HIGH', 'MEDIUM', 'LOW')),
  constraint market_price_observations_variant_check
    check (variant_safety in ('exact_variant', 'likely_same_variant', 'ambiguous_variant', 'unknown_variant')),
  constraint market_price_observations_quality_check check (evidence_quality in ('HIGH', 'MEDIUM', 'LOW')),
  constraint market_price_observations_evidence_source_check
    check (evidence_source in ('retail_acquisition', 'existing_deal_backfill', 'official_rrp'))
);

create unique index if not exists market_price_observations_key_url_day
  on public.market_price_observations (query_key, url, observed_day);

create index if not exists market_price_observations_key_observed_idx
  on public.market_price_observations (query_key, observed_at desc);

create index if not exists market_price_observations_product_observed_idx
  on public.market_price_observations (product_id, observed_at desc)
  where product_id is not null;

create index if not exists market_price_observations_hostname_idx
  on public.market_price_observations (hostname);

create index if not exists market_price_observations_expires_idx
  on public.market_price_observations (expires_at);

create table if not exists public.market_intelligence_state (
  product_id            uuid        primary key references public.products (id) on delete cascade,
  last_attempt_at       timestamptz not null default now(),
  last_success_at       timestamptz,
  attempts              integer     not null default 0,
  consecutive_failures  integer     not null default 0,
  last_result           text,
  observation_count     integer     not null default 0
);

create index if not exists market_intelligence_state_attempt_idx
  on public.market_intelligence_state (last_attempt_at);

comment on table public.market_price_observations is
  'Price & Market Intelligence: credible Malaysian retail price observations / official RRPs with provenance, identity + variant confidence and expiry. External evidence only — never a seller''s own strike-through price.';
comment on table public.market_intelligence_state is
  'Price & Market Intelligence: per-product refresh bookkeeping (last attempt/success, failure back-off).';

alter table public.market_price_observations enable row level security;
alter table public.market_intelligence_state enable row level security;
