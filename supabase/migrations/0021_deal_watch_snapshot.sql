-- =============================================================================
-- 0021_deal_watch_snapshot.sql
-- Cheapskit — Continuous Deal Watcher MVP Foundation: persistent snapshot
-- state for a watched deal/sale/clearance page (src/watcher/*).
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: two new NULLABLE columns on the existing
-- `discovered_pages` table (0020_retailer_discovery.sql) — nothing existing
-- is altered, dropped, or made non-null.
--
-- Why this is the minimal necessary migration: the watcher needs to persist,
-- per watched page, (a) the last fingerprint computed from that page's
-- content and (b) when that fingerprint last actually changed, so a
-- scheduled check can cheaply decide "nothing changed, do no further work"
-- (task item 2/3). `discovered_pages` already has `last_checked_at` (reused
-- as-is, updated on every check) and `next_check_at` (reserved, still
-- unused) — reused rather than duplicated. It has NO existing jsonb/metadata
-- column to fold this into (unlike `import_runs.metadata`, reused for
-- chunked-collection progress in an earlier task) — every existing column is
-- a scalar with its own CHECK constraint, so two new columns are genuinely
-- required, not a preference.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

alter table public.discovered_pages
  add column if not exists watch_fingerprint text,
  add column if not exists watch_last_changed_at timestamptz;

comment on column public.discovered_pages.watch_fingerprint is
  'Deterministic lightweight fingerprint of this watch page''s last-seen product-link set (src/watcher/fingerprint.ts). Null = never checked by the watcher. Only meaningful for page_type = ''sale'' rows; unused by discovery/collector code.';
comment on column public.discovered_pages.watch_last_changed_at is
  'When watch_fingerprint last actually CHANGED (not merely re-checked) — see last_checked_at for "last checked" and this column for "last change". Null = never observed a change (including a page never checked, or checked but never yet found to differ).';

commit;
