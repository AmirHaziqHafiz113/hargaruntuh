-- =============================================================================
-- 0022_deal_watch_discount.sql
-- Cheapskit — Watcher V2 discount-delta triggering: persistent per-product
-- "last observed card-local discount%" state (src/watcher/*).
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: one new NULLABLE column on the existing
-- `discovered_pages` table (0020_retailer_discovery.sql, extended by
-- 0021_deal_watch_snapshot.sql) — nothing existing is altered, dropped, or
-- made non-null.
--
-- Why this is necessary: real deal-hub pages (e.g. Senheng's /hot-deals/)
-- do not expose a parseable card-local current/reference price — only a
-- "-NN%" discount badge (card-local-facts.ts). The V2 fingerprint
-- (fingerprint.ts) already folds a signal's currentPrice/referencePrice/
-- discountPercent into its hash, so a discount CHANGE already flips the
-- page-level fingerprint (v3) to "changed" — but check-deal-watch-page.ts
-- still needs a PER-PRODUCT prior discount value to compare against, to
-- know WHICH specific product's discount changed (so only that one product
-- gets a detail-page inspection, never every product on the page). This
-- column is that prior value, stored on the product's OWN discovered_pages
-- row (every product a watch page links to already has one, registered via
-- registerNewProductLinks). It doubles as the "largest displayed discount"
-- priority signal for the bounded periodic deal-hub-product recheck
-- (periodic-recheck.ts).
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

alter table public.discovered_pages
  add column if not exists watch_last_discount_percent numeric;

comment on column public.discovered_pages.watch_last_discount_percent is
  'Last card-local "-NN%" discount badge observed for this product on the deal hub it was discovered from (src/watcher/card-local-facts.ts) — a discovery/priority signal only, NEVER a Cheapskit observed price and never itself sufficient to create or activate a deal (see deal-filter.ts/deal-judge.ts for actual deal truth). Null = never observed with a parseable discount badge. Only meaningful for page_type = ''product'' rows discovered from a watch (sale) page; unused by discovery/collector code.';

commit;
