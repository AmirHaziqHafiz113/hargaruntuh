-- =============================================================================
-- 0029_shopee_refresh_queue.sql
-- Cheapskit — Shopee Priority Refresh Scheduler: one refresh-state row per
-- Shopee listing, tracking when it's next due and its browser-extension
-- queue lifecycle (idle -> pending -> claimed -> idle/user_action_required).
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--   This file exists so the exact schema this feature needs is reviewable
--   and versioned — it is deliberately NOT applied by this task. Audited
--   against the working tree before numbering: the latest existing
--   migration is 0028_service_usage_events.sql (itself also still
--   unapplied), so this is 0029 — never a guessed number.
--
-- -----------------------------------------------------------------------------
-- Why a new table (not a reuse of an existing one)
-- -----------------------------------------------------------------------------
-- Audited for a reusable queue/job-state table first: `import_runs` is
-- scoped to the batch/feed ingestion pipeline (one row per RUN, not per
-- listing, and has no next-due/claim/lease concept). `discovered_pages`
-- has a `discovery_status`/`last_checked_at` shape but is the website-
-- watcher's own crawl inventory, unrelated to Shopee and already owned by
-- a different feature (retailer discovery) this task must not touch.
-- Neither can safely carry "which Shopee listing is due, at what priority,
-- and who currently holds the browser-refresh lease" without overloading
-- an unrelated table's meaning. A new, narrow, single-purpose table is the
-- safer, smaller change.
--
-- -----------------------------------------------------------------------------
-- Design — ONE ROW PER LISTING, not an append-only queue table
-- -----------------------------------------------------------------------------
-- The task's own explicit requirement: "There must never be multiple
-- simultaneously-pending refresh jobs for the same listing. Use a database
-- uniqueness guarantee, not only application logic." A `unique` constraint
-- on `listing_id` achieves this BY CONSTRUCTION — since there is
-- structurally only ever one row per listing, "two pending jobs for the
-- same listing" is impossible to represent at all, not merely prevented by
-- a check. `queue_status` is a column on that one row, not a separate
-- table of queue entries. This also makes "recalculate priority" and
-- "complete/fail a job" simple, single-row UPDATEs rather than needing to
-- reconcile multiple historical queue rows per listing.
-- =============================================================================

create table if not exists public.shopee_listing_refresh_state (
  id                  uuid        primary key default gen_random_uuid(),
  listing_id          uuid        not null unique references public.listings (id) on delete cascade,
  -- 'P1' | 'P2' | 'P3' | 'P4' — src/config/shopee-refresh-policy.ts's own
  -- fixed vocabulary. Enforced in application code (not a DB check
  -- constraint) so the policy can gain a priority tier without a migration.
  priority            text        not null,
  -- 'ACTIVE_DEAL' | 'HIGH_CLICK' | 'NORMAL_ACTIVE' | 'NO_CURRENT_DEAL' | 'COLD'
  refresh_reason      text        not null,
  -- When this listing next becomes eligible to be enqueued. Recomputed
  -- every time the policy is (re)evaluated — see calculateShopeeRefreshPolicy
  -- + computeNextRefreshAt, src/config/shopee-refresh-policy.ts.
  next_refresh_at     timestamptz not null,
  -- 'idle' (not due, or just completed/failed and waiting out its next
  --   cadence/backoff) | 'pending' (due, enqueued, waiting for the
  --   extension to claim it) | 'claimed' (an extension session holds the
  --   lease) | 'user_action_required' (Shopee needs login/CAPTCHA — frozen,
  --   never auto-retried, until an admin explicitly resets it).
  queue_status        text        not null default 'idle'
    constraint shopee_refresh_queue_status_check
    check (queue_status in ('idle', 'pending', 'claimed', 'user_action_required')),
  last_queued_at      timestamptz,
  claimed_at          timestamptz,
  -- The lease expiry (task section 11: "15 minutes... claim should expire
  -- if the browser disappears"). A row with queue_status='claimed' and
  -- claim_expires_at < now() is treated as claimable again — see
  -- src/shopee/refresh-queue.ts's own reap-then-claim doc.
  claim_expires_at    timestamptz,
  last_completed_at   timestamptz,
  last_failed_at      timestamptz,
  -- Reset to 0 on every successful completion. Capped in application code
  -- at MAX_FAILURE_COUNT (src/config/shopee-refresh-policy.ts) so this
  -- column never grows unbounded for a chronically-failing listing.
  failure_count       integer     not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

comment on table public.shopee_listing_refresh_state is
  'One row per Shopee listing — when it is next due for a browser-extension refresh, its current priority/reason, and its queue lease state. The server NEVER fetches Shopee itself here; it only decides what is due and hands bounded batches to the existing browser-extension capture flow. See src/config/shopee-refresh-policy.ts and src/shopee/refresh-queue.ts.';

-- The due-query's own index: "which idle/pending rows are due now,
-- cheapest first (priority ASC, oldest next_refresh_at first)".
create index if not exists shopee_refresh_state_due_idx
  on public.shopee_listing_refresh_state (next_refresh_at)
  where queue_status in ('idle', 'pending');

create index if not exists shopee_refresh_state_status_idx
  on public.shopee_listing_refresh_state (queue_status);

-- No public/browser RLS policy — same "supabaseAdmin only" posture as
-- service_usage_events/operational_events (service-role key required to
-- read or write; the Admin-authenticated API route this feature adds is
-- the only reader/writer outside the scheduler).
alter table public.shopee_listing_refresh_state enable row level security;
