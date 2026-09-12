-- =============================================================================
-- 0028_service_usage_events.sql
-- Cheapskit — Admin Product Freshness & Cost Monitoring: durable, per-call
-- external-service usage ledger (DeepSeek / Tavily / retailer fetches).
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--   This file exists so the exact schema this feature needs is reviewable
--   and versioned — it is deliberately NOT applied by this task (see the
--   task's own "create migration file only, do NOT apply it" instruction).
--
-- -----------------------------------------------------------------------------
-- Why this is needed (audit finding, not an assumption)
-- -----------------------------------------------------------------------------
-- Every existing "did we call DeepSeek/Tavily" signal in this codebase is
-- `console.log` only:
--   - src/ai/deepseek/client.ts's `logCall` (every DeepSeek call, all 6
--     operations: deal_verifier, deal_judge, retailer_scout,
--     canonical_product_identity_match, shopee_market_deal_judge,
--     shopee_retail_candidate_match)
--   - src/shopee/market/tavily/client.ts's `logCall` (every Tavily call)
--   - src/shopee/cost-optimization-log.ts's `logCostOptimization` (every
--     "skipped an expensive call" decision)
-- None of these persist anywhere queryable — an Admin page cannot show
-- "DeepSeek calls today" or "estimated cost this week" without a durable
-- table. `operational_events` (0015_operational_monitoring.sql) is NOT
-- reusable: its `event_type` CHECK constraint is a closed enum scoped to
-- scheduler/import/deal-evaluation FAILURES ("never a routine success,
-- never a per-item detail" — that table's own comment), not a per-call
-- usage ledger, and it has no token/credit/cost columns at all.
--
-- `import_runs` DOES already capture aggregate fetch counts, but only for
-- the batch/feed `runIngestion()` path — not the watcher/manual/Shopee-
-- analyze path (`persistNormalizedListingObservation` deliberately never
-- touches `import_runs`). So "retailer fetches" also has no unified,
-- durable, cross-path counter today. Worse: the discovered_pages.
-- last_checked_at-based approximation this feature originally shipped with
-- undercounted a target fetched more than once in a window down to 1 — a
-- real accuracy bug, fixed in the accuracy-hardening pass below by
-- recording every actual retailer_fetch attempt here instead.
--
-- -----------------------------------------------------------------------------
-- Design
-- -----------------------------------------------------------------------------
-- ONE small, append-only table for every external-service call this admin
-- page needs to report on — not three separate tables — matching the
-- task's own conceptual shape (service / operation / occurred_at / units /
-- safe metadata). Never stores raw prompts, raw HTML, API keys, or other
-- request content — see the `metadata` column's own comment.
--
-- -----------------------------------------------------------------------------
-- Accuracy-hardening pass (task Part E) — still additive, still unapplied
-- -----------------------------------------------------------------------------
-- `service = 'retailer_fetch'` is now genuinely wired into the codebase's
-- ONE central outbound-fetch boundary, src/ingestion/adapters/web-crawl/
-- discovery/fetch.ts's `safeFetchText` — every real HTTP attempt (one hop,
-- including each redirect) is tracked, tagged with `operation` in
-- {watch_page, product_detail, discovery, manual_validation,
-- market_benchmark}.
--
-- -----------------------------------------------------------------------------
-- Batching pass (task Part G) — still additive, still unapplied
-- -----------------------------------------------------------------------------
-- retailer_fetch volume (one event per HTTP attempt, potentially dozens per
-- minute during a watcher/scheduler pass) made a literal "one insert per
-- event" write pattern itself a production risk once 0028 would be applied
-- — many Supabase round-trips within a single Worker invocation is exactly
-- the CPU/subrequest contention already fixed once for the unconditional
-- pre-migration insert attempts (see this file's own earlier comment).
--
-- `event_count` lets ONE ROW represent MANY fetch attempts that share the
-- same (service, operation, status): src/lib/observability/usage-events.ts
-- accumulates retailer_fetch events in an in-memory, per-isolate bucket
-- keyed by (operation, status) and flushes a handful of aggregated rows
-- (one per distinct bucket) instead of one row per fetch. DeepSeek/Tavily
-- are low-volume by comparison and keep writing one row per call, with
-- `event_count` simply defaulting to 1 for them — no behavior change,
-- just an explicit, consistent column every row now carries.
-- =============================================================================

create table if not exists public.service_usage_events (
  id           bigint generated always as identity primary key,
  -- 'deepseek' | 'tavily' | 'retailer_fetch' — the external service (or,
  -- for retailer_fetch, the internal fetch category) this call belongs to.
  -- Enforced in APPLICATION code (a fixed allowlist), not a DB check
  -- constraint, so a future service never needs a migration to be logged.
  service      text        not null,
  -- e.g. 'deal_verifier' | 'deal_judge' | 'product_identity' |
  -- 'retail_matching' | 'market_discovery' | 'watcher' — the SAME
  -- `operation` tag already passed to callDeepSeekChatJSON/searchTavilyWeb
  -- today, just persisted instead of only console.logged.
  operation    text        not null,
  occurred_at  timestamptz not null default now(),
  -- Call outcome — 'ok' | 'error' | 'timeout' | 'not_configured' | etc.,
  -- the same status vocabulary the existing console.log calls already use.
  status       text        not null,
  -- Request/response UNITS actually reported by the provider — never
  -- estimated here. DeepSeek: input/output token counts. Tavily: search
  -- count (always 1 per call) — Tavily's API does not return a credit
  -- figure in this integration's response shape (audit finding), so no
  -- credit column exists; cost is estimated downstream from search COUNT
  -- against the configured per-search price (src/config/external-service-
  -- pricing.ts), and the UI labels that clearly as "Estimated API Cost".
  input_units  integer,
  output_units integer,
  -- Mean latency across every attempt this row represents when batched
  -- (see event_count below); the exact single-call latency when
  -- event_count = 1. min/max latency across a batch, when meaningfully
  -- different from the mean, live in `metadata` (e.g.
  -- {"minLatencyMs":40,"maxLatencyMs":900}) rather than as their own
  -- columns — kept optional/best-effort, never required for a row to be
  -- valid.
  latency_ms   integer,
  -- How many actual calls/fetch attempts this ONE row represents.
  -- Defaults to 1 (the original per-call semantics, unchanged for
  -- DeepSeek/Tavily) — retailer_fetch is the only writer that ever sets
  -- this above 1, when src/lib/observability/usage-events.ts flushes an
  -- in-memory batch of same-(service,operation,status) fetch attempts as
  -- one row. Admin aggregation MUST read SUM(event_count), never
  -- COUNT(rows) — see src/lib/admin/monitoring/freshness-queries.ts.
  event_count  integer     not null default 1,
  -- Safe, non-sensitive context only — e.g. {"dataSourceId": "..."} or
  -- {"marketplaceSlug": "shopee"}. NEVER a raw prompt, raw HTML, API key,
  -- or other request/response content. Application code is responsible for
  -- only ever passing an already-sanitized object here, the same
  -- discipline src/operations/monitoring/sanitize.ts already enforces for
  -- `operational_events.metadata`.
  metadata     jsonb       not null default '{}'::jsonb
);

comment on table public.service_usage_events is
  'Append-only per-call usage ledger for external services (DeepSeek, Tavily, retailer fetches) — Admin Product Freshness & Cost Monitoring''s only data source for "how often was X actually called" and "what did it roughly cost." Never raw prompts/HTML/keys — see column comments.';

create index if not exists service_usage_events_service_occurred_idx
  on public.service_usage_events (service, occurred_at desc);

create index if not exists service_usage_events_occurred_idx
  on public.service_usage_events (occurred_at desc);

-- No public/browser RLS policy — same "supabaseAdmin only" posture as
-- affiliate_clicks/operational_events (service-role key required to read
-- or write).
alter table public.service_usage_events enable row level security;
