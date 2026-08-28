-- =============================================================================
-- 0011_shopee_my_source.sql
-- Cheapskit — Shopee Malaysia data source row (Phase 1 preparation only).
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Prepared ahead of time so a reviewed, ready-to-apply row exists once a real
-- Shopee MY data-acquisition provider (see
-- src/ingestion/adapters/shopee-my/ — the ShopeeCatalogProvider interface in
-- types.ts) has actually been chosen and configured. There is no operational
-- reason to add this row before that decision is made, which is why it is
-- prepared but deliberately left unexecuted — see the task this shipped
-- under, which explicitly asks for the migration without running it.
--
-- Additive only: one row insert, keyed on the existing unique `slug`
-- constraint (data_sources.slug), ON CONFLICT DO NOTHING. Touches no other
-- table, no other row, no schema.
--
-- Deliberately inert even if this file IS run:
--   * is_active = false            — refused before any ingestion attempt,
--                                     the very first check in
--                                     src/operations/imports/preconditions.ts.
--   * schedule_enabled left at its column default (false, set by
--                                     0010_source_scheduling.sql) — never
--                                     picked up by the Cloudflare Cron
--                                     scheduler (src/operations/scheduler/).
--   * configuration = '{}'::jsonb  — no credentials, no provider selection.
--     Independently of this row, the registry's own live readiness check
--     (checkShopeeMyConfiguration, src/ingestion/adapters/shopee-my/
--     configuration.ts) refuses to run this source until the
--     SHOPEE_MY_PROVIDER environment variable is set.
--
-- `marketplace_id` resolves the EXISTING 'shopee' marketplace row (seeded by
-- 0001_core_schema.sql) — this migration does not create a new marketplace.
-- The Shopee MY ACQUISITION METHOD ('shopee-my', this data source) and the
-- Shopee MARKETPLACE ('shopee', what every Shopee listing's marketplaceSlug
-- already resolves to — see src/ingestion/adapters/shopee-my/normalize.ts)
-- are deliberately different identifiers: a future second Shopee source (a
-- different provider, or a different acquisition method) would still
-- resolve to this same 'shopee' marketplace row.
--
-- `source_type` is set to 'api' as a best-effort placeholder (Cheapskit's
-- vocabulary here is deliberately unconstrained — see 0002's comment on this
-- column). It may need to change to 'feed' or another value once the real
-- acquisition method is chosen; that is a one-column UPDATE, not something
-- this migration needs to anticipate further.
--
-- Safe to re-run: ON CONFLICT (slug) DO NOTHING, same convention as
-- 0003's and 0009's seed inserts.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

insert into public.data_sources (
  marketplace_id,
  name,
  slug,
  source_type,
  is_active,
  configuration
)
select
  m.id,
  'Shopee Malaysia',
  'shopee-my',
  'api',
  false,
  '{}'::jsonb
from public.marketplaces m
where m.slug = 'shopee'
on conflict (slug) do nothing;

commit;
