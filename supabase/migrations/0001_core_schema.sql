-- =============================================================================
-- 0001_core_schema.sql
-- HargaRuntuh — BASELINE snapshot of the schema that ALREADY EXISTS.
-- =============================================================================
--
--   !! DO NOT EXECUTE THIS FILE AGAINST THE CURRENT SUPABASE PROJECT !!
--
-- These tables were created manually in the Supabase dashboard and are already
-- live. This file exists to put that existing state under version control, so
-- that later migrations have a documented starting point. Running it against
-- the current project is unnecessary at best and destructive at worst.
--
-- It is written as valid, idempotent SQL only so that a NEW, EMPTY environment
-- (a staging project, a local `supabase start`) can be bootstrapped from it
-- later. That is the only situation in which it should ever run.
--
-- -----------------------------------------------------------------------------
-- Accuracy note — what is verified vs. reconstructed
-- -----------------------------------------------------------------------------
-- VERIFIED against the live project (read-only introspection of the PostgREST
-- schema, plus read-only row reads):
--   * every table, column name, column type, nullability and column default
--   * every foreign-key relationship (which column points at which table)
--   * the seed rows in `marketplaces` and `categories` at the bottom of this file
--   * `merchants`, `products`, `listings` and `price_history` are currently empty
--
-- RECONSTRUCTED (inferred from how the codebase uses the schema — NOT read back
-- from the live database, because that needs SQL access this task disallows):
--   * unique constraints and index definitions
--   * ON DELETE behaviour of the foreign keys
--   * RLS policy names and their USING predicates
--
-- Reconcile the RECONSTRUCTED section against the live project before treating
-- this file as authoritative, and before running it anywhere.
-- =============================================================================

-- Supabase provides `gen_random_uuid()` via pgcrypto, enabled by default.
create extension if not exists pgcrypto;

-- -----------------------------------------------------------------------------
-- marketplaces — the platforms HargaRuntuh tracks prices on.
-- -----------------------------------------------------------------------------
create table if not exists public.marketplaces (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null,
  slug        text        not null,
  website_url text,
  logo_url    text,
  is_active   boolean     not null default true,
  created_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- categories — self-referencing tree. Only top-level rows are seeded today.
-- -----------------------------------------------------------------------------
create table if not exists public.categories (
  id         uuid        primary key default gen_random_uuid(),
  name       text        not null,
  slug       text        not null,
  parent_id  uuid        references public.categories (id) on delete set null,
  is_active  boolean     not null default true,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- merchants — a seller/store inside a marketplace.
-- `marketplace_id` is nullable in the live schema.
-- -----------------------------------------------------------------------------
create table if not exists public.merchants (
  id                   uuid        primary key default gen_random_uuid(),
  marketplace_id       uuid        references public.marketplaces (id) on delete cascade,
  external_merchant_id text,
  name                 text        not null,
  slug                 text,
  store_url            text,
  logo_url             text,
  is_official          boolean     not null default false,
  created_at           timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- products — the marketplace-independent product identity that listings hang off.
-- -----------------------------------------------------------------------------
create table if not exists public.products (
  id          uuid        primary key default gen_random_uuid(),
  category_id uuid        references public.categories (id) on delete set null,
  name        text        not null,
  slug        text,
  brand       text,
  description text,
  image_url   text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- listings — one product as sold by one merchant on one marketplace.
-- This is the row the ingestion pipeline upserts against.
-- -----------------------------------------------------------------------------
create table if not exists public.listings (
  id                  uuid        primary key default gen_random_uuid(),
  product_id          uuid        not null references public.products (id) on delete cascade,
  marketplace_id      uuid        not null references public.marketplaces (id) on delete cascade,
  merchant_id         uuid        references public.merchants (id) on delete set null,
  external_product_id text        not null,
  external_variant_id text,
  title               text        not null,
  current_price       numeric     not null,
  original_price      numeric,
  currency            text        not null default 'MYR',
  product_url         text        not null,
  affiliate_url       text,
  image_url           text,
  stock_status        text,
  rating              numeric,
  review_count        integer,
  is_active           boolean     not null default true,
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- price_history — append-only observation log. One row per observed price.
-- `id` is a bigint identity, not a uuid.
-- -----------------------------------------------------------------------------
create table if not exists public.price_history (
  id             bigint      generated by default as identity primary key,
  listing_id     uuid        not null references public.listings (id) on delete cascade,
  price          numeric     not null,
  original_price numeric,
  observed_at    timestamptz not null default now()
);

-- =============================================================================
-- Constraints and indexes  [RECONSTRUCTED — verify before relying on this]
-- =============================================================================

-- Natural keys.
create unique index if not exists marketplaces_slug_key
  on public.marketplaces (slug);

create unique index if not exists categories_slug_key
  on public.categories (slug);

create unique index if not exists products_slug_key
  on public.products (slug)
  where slug is not null;

-- A merchant is unique per marketplace by its marketplace-assigned id.
create unique index if not exists merchants_marketplace_external_key
  on public.merchants (marketplace_id, external_merchant_id)
  where marketplace_id is not null and external_merchant_id is not null;

-- The ingestion upsert key. `external_variant_id` is nullable, so it is
-- coalesced to keep single-variant listings from duplicating.
create unique index if not exists listings_marketplace_external_key
  on public.listings (marketplace_id, external_product_id, coalesce(external_variant_id, ''));

-- Foreign-key lookup paths.
create index if not exists categories_parent_id_idx on public.categories (parent_id);
create index if not exists merchants_marketplace_id_idx on public.merchants (marketplace_id);
create index if not exists products_category_id_idx on public.products (category_id);
create index if not exists listings_product_id_idx on public.listings (product_id);
create index if not exists listings_merchant_id_idx on public.listings (merchant_id);

-- Browsing active listings per marketplace.
create index if not exists listings_marketplace_active_idx
  on public.listings (marketplace_id, last_seen_at desc)
  where is_active;

-- The price chart query: newest observations for one listing.
create index if not exists price_history_listing_observed_idx
  on public.price_history (listing_id, observed_at desc);

-- =============================================================================
-- Row Level Security  [policy names and predicates RECONSTRUCTED]
-- =============================================================================
-- RLS is enabled on every table. The browser (anon / authenticated) gets SELECT
-- only. All writes go through the server using SUPABASE_SECRET_KEY, which is a
-- service role and therefore bypasses RLS entirely — see src/lib/supabase-admin.ts.

alter table public.marketplaces  enable row level security;
alter table public.categories    enable row level security;
alter table public.merchants     enable row level security;
alter table public.products      enable row level security;
alter table public.listings      enable row level security;
alter table public.price_history enable row level security;

create policy "Public read marketplaces"
  on public.marketplaces for select to anon, authenticated using (true);

create policy "Public read categories"
  on public.categories for select to anon, authenticated using (true);

create policy "Public read merchants"
  on public.merchants for select to anon, authenticated using (true);

create policy "Public read products"
  on public.products for select to anon, authenticated using (true);

create policy "Public read listings"
  on public.listings for select to anon, authenticated using (true);

create policy "Public read price history"
  on public.price_history for select to anon, authenticated using (true);

-- No INSERT / UPDATE / DELETE policy exists for anon or authenticated on any
-- table. That is deliberate: with RLS enabled and no write policy, every browser
-- write is refused.

-- =============================================================================
-- Seed data  [VERIFIED — these rows exist in the live project today]
-- =============================================================================
-- Ids are left to the column default rather than pinned to the live UUIDs, so a
-- fresh environment seeded from this file is reproducible. Slugs are the stable
-- key the application joins on (see src/config/marketplaces.ts and
-- src/config/categories.ts).

insert into public.marketplaces (name, slug, website_url, is_active) values
  ('Shopee Malaysia',      'shopee',      'https://shopee.com.my',      true),
  ('Lazada Malaysia',      'lazada',      'https://www.lazada.com.my',  true),
  ('TikTok Shop Malaysia', 'tiktok-shop', 'https://www.tiktok.com',     true),
  ('Zalora Malaysia',      'zalora',      'https://www.zalora.com.my',  true)
on conflict (slug) do nothing;

insert into public.categories (name, slug, is_active) values
  ('Electronics',   'electronics',  true),
  ('Home & Living', 'home-living',  true),
  ('Beauty',        'beauty',       true),
  ('Fashion',       'fashion',      true),
  ('Gaming',        'gaming',       true),
  ('Appliances',    'appliances',   true),
  ('Baby & Kids',   'baby-kids',    true),
  ('Automotive',    'automotive',   true)
on conflict (slug) do nothing;
