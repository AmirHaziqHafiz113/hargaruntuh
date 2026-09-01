-- =============================================================================
-- 0020_retailer_discovery.sql
-- Cheapskit — Promo Discovery Phase 2: retailer site discovery inventory.
-- One additive table, `discovered_pages`: candidate URLs found on a
-- retailer's website (via robots.txt/sitemap declarations, sitemap files,
-- and a bounded HTML link fallback — src/ingestion/adapters/web-crawl/discovery/*),
-- classified by URL evidence only. This is UPSTREAM of ingestion: nothing
-- here writes products/merchants/listings/price_history, and nothing here
-- is fed into the existing ingestion pipeline. Phase 3 (the retailer
-- collector) is what eventually turns a `product`-classified row here into
-- a `NormalizedListing`.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: one new table, nothing existing is altered except a
-- widened CHECK constraint on operational_events (0015/0016's own
-- established pattern for adding one more event type).
--
-- Safe to re-run: `CREATE TABLE`/`CREATE INDEX` are `IF NOT EXISTS`, the
-- constraint widen is `DROP ... IF EXISTS` before `ADD`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- discovered_pages
-- -----------------------------------------------------------------------------
-- CASCADE on data_source_id, unlike import_runs' `on delete restrict`
-- (0002_platform_foundation.sql): a discovered-page inventory is
-- rebuildable, derived state with no independent meaning once its source
-- is gone — the same "history that's meaningless without its parent"
-- reasoning import_errors already applies to import_run_id, not the
-- "preserve the audit trail forever" reasoning import_runs applies to its
-- own data_source_id.
create table if not exists public.discovered_pages (
  id                    uuid        primary key default gen_random_uuid(),
  data_source_id        uuid        not null references public.data_sources (id) on delete cascade,
  url                   text        not null,
  normalized_url        text        not null,
  page_type             text        not null default 'unknown',
  page_type_confidence  numeric     not null default 0,
  page_type_reason      text,
  discovery_status      text        not null default 'discovered',
  discovery_method      text        not null,
  -- The normalized_url of the sitemap/page this was found via. Free text,
  -- not a self-referencing FK: the parent is often a sitemap FILE row
  -- inserted in the same batch as its children, and a plain breadcrumb is
  -- enough for Phase 2's own needs (never used as a join key).
  discovered_from       text,
  -- null = never evaluated against robots.txt (e.g. robots.txt itself was
  -- unreachable this run); true/false = an explicit rule outcome.
  robots_allowed        boolean,
  first_discovered_at   timestamptz not null default now(),
  last_discovered_at    timestamptz not null default now(),
  last_checked_at       timestamptz,
  next_check_at         timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint discovered_pages_url_not_blank
    check (length(trim(url)) > 0),
  constraint discovered_pages_normalized_url_not_blank
    check (length(trim(normalized_url)) > 0),
  constraint discovered_pages_page_type_check
    check (page_type in ('unknown', 'product', 'category', 'sale', 'sitemap', 'other')),
  constraint discovered_pages_discovery_status_check
    check (discovery_status in ('discovered', 'blocked', 'error')),
  constraint discovered_pages_discovery_method_check
    check (discovery_method in ('root', 'sitemap', 'link')),
  constraint discovered_pages_confidence_range
    check (page_type_confidence >= 0 and page_type_confidence <= 1)
);

comment on table public.discovered_pages is
  'Candidate page inventory for a web-crawl retailer source, built by src/ingestion/adapters/web-crawl/discovery/*. URL/path classification only — no product data is ever parsed or stored here. No public RLS policy — server-side supabaseAdmin access only (src/ingestion/adapters/web-crawl/discovery/repository.ts, src/lib/admin/retailers/discovery-*.ts).';
comment on column public.discovered_pages.url is
  'As found in the source (sitemap <loc> text, HTML href attribute, or the root URL itself) — pre-normalization.';
comment on column public.discovered_pages.normalized_url is
  'Canonical form (see src/lib/net/url-safety.ts / src/ingestion/adapters/web-crawl/discovery/url.ts) — the identity key alongside data_source_id.';
comment on column public.discovered_pages.page_type is
  'unknown | product | category | sale | sitemap | other — a heuristic guess from URL/path evidence only (src/ingestion/adapters/web-crawl/discovery/classify.ts). Never derived from fetched page content.';
comment on column public.discovered_pages.page_type_confidence is
  '0 (no evidence) to 1 (structural certainty) — deliberately capped well below 1 for every content-page guess; see classify.ts.';
comment on column public.discovered_pages.discovery_status is
  'discovered = normal candidate; blocked = robots.txt disallows fetching it (still recorded, never fetched); error = a specific re-check of this page failed (src/ingestion/adapters/web-crawl/discovery/repository.ts''s markDiscoveryChecked).';
comment on column public.discovered_pages.discovery_method is
  'root = found directly from the root URL (guessed/declared top-level sitemap, or the root HTML page itself); sitemap = found inside a fetched sitemap file''s <loc> entries; link = found via bounded HTML fallback link extraction.';
comment on column public.discovered_pages.next_check_at is
  'Always null as of Phase 2 — no recheck cadence exists yet; reserved for a later phase.';

-- -----------------------------------------------------------------------------
-- Identity + indexes — only what the discovery repository/admin pages
-- actually query.
-- -----------------------------------------------------------------------------

-- The de-duplication key discover.ts's batched upsert relies on
-- (repository.ts's upsertDiscoveredPages, onConflict: "data_source_id,normalized_url").
create unique index if not exists discovered_pages_source_url_key
  on public.discovered_pages (data_source_id, normalized_url);

-- The admin discovery list's default "most recently (re)discovered first" sort/pagination.
create index if not exists discovered_pages_source_last_discovered_idx
  on public.discovered_pages (data_source_id, last_discovered_at desc);

-- Powers the "Product candidates / Category candidates / Sale candidates" summary counts.
create index if not exists discovered_pages_source_page_type_idx
  on public.discovered_pages (data_source_id, page_type);

alter table public.discovered_pages enable row level security;

-- -----------------------------------------------------------------------------
-- operational_events — one more event type (mirrors 0016's own pattern
-- exactly): src/operations/retailers/discovery-runner.ts records
-- 'retailer_discovery_failed' for a run-level discovery failure only (e.g.
-- robots.txt unreachable this run) — never one event per bad/blocked URL.
-- -----------------------------------------------------------------------------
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
      'social_candidate_generation_failed',
      'social_publishing_recovered',
      'retailer_discovery_failed'
    ));

commit;
