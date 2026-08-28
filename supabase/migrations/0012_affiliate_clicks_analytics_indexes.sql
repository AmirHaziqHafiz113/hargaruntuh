-- =============================================================================
-- 0012_affiliate_clicks_analytics_indexes.sql
-- Cheapskit — indexes for the new /admin/analytics query patterns.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Additive only: four new indexes on the existing `affiliate_clicks` table
-- (supabase/migrations/0002_platform_foundation.sql). No column changes, no
-- data touched, no other table affected.
--
-- -----------------------------------------------------------------------------
-- Why these four, and not more
-- -----------------------------------------------------------------------------
-- `affiliate_clicks` already has two indexes from 0002:
--   affiliate_clicks_listing_clicked_idx (listing_id, clicked_at desc)
--   affiliate_clicks_deal_clicked_idx    (deal_id, clicked_at desc) where deal_id is not null
-- Both already cover exactly what src/lib/admin/analytics/queries.ts needs
-- for listing-id and deal-id lookups (Top Products/Top Deals enrichment,
-- Recent Clicks' `.in("listing_id", ...)` search-candidate filter) — this
-- migration does NOT duplicate either.
--
-- What's actually new, and the query each one serves:
--
--   affiliate_clicks_clicked_at_idx
--     Every date-range-only query this task's own summary metrics need
--     ("clicks today/7d/30d" — src/lib/admin/dashboard.ts's existing
--     pattern, now reused by getAdminAnalyticsSummary) and the bounded
--     range fetch every /admin/analytics breakdown derives from
--     (loadClicksInRange) filter/sort on `clicked_at` ALONE, with no
--     listing_id/deal_id/marketplace_id predicate — neither existing
--     composite index has `clicked_at` as its leading column, so neither
--     can be used for a bare `clicked_at` range scan today.
--
--   affiliate_clicks_marketplace_clicked_idx (marketplace_id, clicked_at desc)
--     The marketplace breakdown/filter this task adds (Top Marketplace
--     summary metric, the "Mengikut Marketplace" breakdown, and the shared
--     marketplace filter applied to every section on the page) — the exact
--     same (column, clicked_at desc) shape as the existing listing_id/
--     deal_id indexes, extended to the one other foreign key this task
--     newly queries by.
--
--   affiliate_clicks_placement_clicked_idx (placement, clicked_at desc)
--     where placement is not null
--   affiliate_clicks_campaign_clicked_idx (campaign, clicked_at desc)
--     where campaign is not null
--     The placement/campaign breakdowns and filters this task adds — see
--     this task's own "placement/campaign if filtering becomes common"
--     guidance in the source task description. Both are genuinely new,
--     real query patterns as of this task (not speculative), and both are
--     PARTIAL indexes (mirroring affiliate_clicks_deal_clicked_idx's own
--     `where deal_id is not null` convention) since a large share of rows
--     may have a null placement/campaign, which an index does not need to
--     cover for its actual use case: filtering to ONE SPECIFIC placement
--     or campaign value (`.eq("placement", x)` /`.eq("campaign", x)` in
--     loadClicksInRange / getAdminAnalyticsRecentClicksPage,
--     queries.ts) — the primary, most common shape of this filter.
--
--     RE-REVIEW NOTE (confirmed, not changed — "do not add more indexes"):
--     the same two code paths also support an "Unattributed" filter value
--     (`.is("placement", null)` / `.is("campaign", null)`), for which
--     these PARTIAL indexes are of no help — a `where column is not null`
--     index cannot serve an `IS NULL` lookup by construction. That query
--     instead falls back to the plain affiliate_clicks_clicked_at_idx
--     range scan above, filtered in the same pass — acceptable at today's
--     click volume, and a deliberate call, not an oversight: the
--     "Unattributed" filter is the admin's least-used, lowest-priority
--     path here (the default, no-placement-filter view — which IS the
--     common case — never needs a placement predicate at all; see
--     aggregateByPlacement in aggregate.ts, which buckets null vs non-null
--     from the bounded fetch already in memory, no extra query). Add a
--     mirrored `where placement is null` / `where campaign is null`
--     partial index later if that specific filter value sees real traffic.
--
-- No index on `listing_id`/`deal_id` alone is added (redundant with 0002's
-- existing composite indexes, whose leading column already serves an
-- equality lookup on its own). No index is added purely speculatively —
-- every index above is justified by a query this task's own code in
-- src/lib/admin/analytics/queries.ts actually issues.
--
-- Safe to re-run: `CREATE INDEX IF NOT EXISTS`.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

create index if not exists affiliate_clicks_clicked_at_idx
  on public.affiliate_clicks (clicked_at desc);

create index if not exists affiliate_clicks_marketplace_clicked_idx
  on public.affiliate_clicks (marketplace_id, clicked_at desc);

create index if not exists affiliate_clicks_placement_clicked_idx
  on public.affiliate_clicks (placement, clicked_at desc)
  where placement is not null;

create index if not exists affiliate_clicks_campaign_clicked_idx
  on public.affiliate_clicks (campaign, clicked_at desc)
  where campaign is not null;

commit;
