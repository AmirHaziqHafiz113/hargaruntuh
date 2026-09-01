-- =============================================================================
-- 0023_manual_watch_discovery_method.sql
-- Cheapskit — "Add Watch URL" admin registration (Watcher V2/V3 follow-up):
-- widen discovered_pages.discovery_method to also accept 'manual'.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Production already has 0020_retailer_discovery.sql (and 0021/0022)
-- applied, so this widening cannot be folded back into 0020 — it must be
-- its own additive migration, following the exact "drop the named
-- constraint, recreate it wider" pattern 0020 itself already used for
-- operational_events.operational_events_event_type_check.
--
-- 'manual' = a discovered_pages row registered directly by an admin via
-- "Add Watch URL" (src/watcher/register-watch-url.ts), verified with one
-- live safeFetchText -> extractDealPageProductSignals ->
-- assessDealWatchTarget check before being written — never produced by the
-- discovery crawl itself (whose only values remain root/sitemap/link).
--
-- Purely additive: widens one CHECK constraint's allowed value set only.
-- No column added or removed, no row touched, no other table modified.
--
-- Safe to re-run: `DROP CONSTRAINT IF EXISTS` before `ADD CONSTRAINT`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

alter table public.discovered_pages
  drop constraint if exists discovered_pages_discovery_method_check;

alter table public.discovered_pages
  add constraint discovered_pages_discovery_method_check
    check (discovery_method in ('root', 'sitemap', 'link', 'manual'));

comment on column public.discovered_pages.discovery_method is
  'root = found directly from the root URL (guessed/declared top-level sitemap, or the root HTML page itself); sitemap = found inside a fetched sitemap file''s <loc> entries; link = found via bounded HTML fallback link extraction; manual = registered directly by an admin via "Add Watch URL" (src/watcher/register-watch-url.ts), verified with one live fetch before being written — never produced by the discovery crawl itself (0023_manual_watch_discovery_method.sql).';

commit;
