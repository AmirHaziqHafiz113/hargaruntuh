-- =============================================================================
-- 0014_price_alerts.sql
-- Cheapskit — Price Watchlist / Price Alert foundation.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Two new tables only: `price_alerts` (one row per email+product/listing
-- subscription) and `price_alert_events` (one row per genuine trigger,
-- pending real delivery). No existing table is altered. Additive and safe:
-- `CREATE TABLE IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS` throughout.
--
-- No consumer-account system exists yet (see the task's own explicit
-- constraint), so subscriptions are email-based, not user-based. See the
-- "future account migration" note at the bottom of this file for how that
-- attaches later without a rewrite.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- price_alerts
-- -----------------------------------------------------------------------------
-- RESTRICT on `product_id`/`listing_id`: an alert referencing a product or
-- listing that gets deleted should fail loudly rather than quietly vanish —
-- mirrors `social_posts.deal_id`'s own RESTRICT (0002_platform_foundation.sql)
-- and for the identical reason: this row has independent meaning (a
-- visitor's actual subscription/consent) that must not be silently erased as
-- a side effect of catalog cleanup elsewhere.
--
-- `listing_id` is nullable: a PRODUCT-level alert (the MVP default — see
-- src/alerts/lowest-price.ts) has none; the optional LISTING-specific
-- variant sets it to track exactly one marketplace's price.
--
-- Tokens: only the HASH of `confirmation_token_hash` is ever stored — the
-- raw token exists only in the URL emailed to the visitor, generated and
-- hashed server-side (src/alerts/tokens.ts), and is never written to any
-- column. See that module's own doc for why (unguessable, hashed at rest,
-- constant-time compared as defense-in-depth on top of the indexed hash
-- lookup below).
--
-- `confirmation_token_hash` is nullable and is explicitly NULLED OUT the
-- moment a confirmation succeeds (src/alerts/service.ts's confirmPriceAlert
-- — the POST/Server-Action path only; the public GET page
-- (src/app/(public)/alerts/confirm) calls the separate, read-only
-- checkConfirmationToken and never mutates this column) — "the confirmation
-- token should become unusable after successful confirmation" per this
-- task's own requirement. A repeat POST with the same token afterward finds
-- no matching hash and gets the same generic invalid/expired response as a
-- token that was never valid at all — see that module's doc for the
-- deliberate email-security-scanner-prefetch tradeoff this implies (an
-- automated GET prefetch is harmless: it can only ever read, never
-- consume, this column).
--
-- REVISED (this hardening pass): `unsubscribe_token_hash` no longer lives
-- here. It has moved to `price_alert_events` — see that table's own
-- comment below for why: a single hash stored on THIS row, if rotated
-- every time a new notification is sent (the original, now-corrected
-- design), makes an already-delivered email's unsubscribe link go stale
-- the moment a NEWER notification is sent — an already-sent email must
-- never silently stop working. Every price_alert_events row instead gets
-- its OWN unsubscribe token the moment it is actually delivered, and any
-- one of them remains valid for the lifetime of this alert.
create table if not exists public.price_alerts (
  id                        uuid        primary key default gen_random_uuid(),
  email                     text        not null,
  product_id                uuid        not null references public.products (id) on delete restrict,
  listing_id                uuid        references public.listings (id) on delete restrict,
  target_price              numeric,
  trigger_mode              text        not null,
  status                    text        not null default 'pending_confirmation',
  confirmation_token_hash   text,
  confirmation_expires_at   timestamptz,
  confirmed_at              timestamptz,
  last_triggered_at         timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),

  constraint price_alerts_email_not_blank
    check (length(trim(email)) > 0),
  constraint price_alerts_trigger_mode_check
    check (trigger_mode in ('target_price', 'any_price_drop', 'new_all_time_low')),
  constraint price_alerts_status_check
    check (status in ('pending_confirmation', 'active', 'triggered', 'paused', 'unsubscribed')),
  -- target_price is required (and must be positive) for trigger_mode =
  -- 'target_price', and forbidden for every other mode — enforced at the
  -- database level, not just by src/alerts/target-price.ts's application
  -- check, so a row can never exist in a self-contradictory state.
  constraint price_alerts_target_price_shape
    check (
      (trigger_mode = 'target_price' and target_price is not null and target_price > 0)
      or (trigger_mode <> 'target_price' and target_price is null)
    )
);

comment on table public.price_alerts is
  'Email-based price watch subscriptions. No public RLS policy — every read/write goes through server-side code using supabaseAdmin (src/alerts/service.ts, src/lib/admin/alerts/*). Contains PII (email); never exposed to a browser client directly. Has no unsubscribe token of its own — see price_alert_events.unsubscribe_token_hash.';
comment on column public.price_alerts.listing_id is
  'Null = product-level alert, evaluated against the canonical product price history (src/alerts/canonical-price-history.ts), never one listing''s own history. Set = tracks exactly one marketplace listing''s price only.';
comment on column public.price_alerts.status is
  'pending_confirmation -> active -> (target_price only) triggered; any status except unsubscribed -> unsubscribed. See src/alerts/lifecycle.ts for the full transition table.';

-- -----------------------------------------------------------------------------
-- price_alert_events
-- -----------------------------------------------------------------------------
-- One row per GENUINE trigger — the notification queue foundation (this
-- task's own "model notification delivery separately" instruction). Never
-- rendered HTML: just the structured facts a future sender needs
-- (src/alerts/notification.ts builds the actual subject/body/URL from these
-- at send time, not at write time) — "do not store rendered HTML if
-- structured event data is enough."
--
-- RESTRICT (not SET NULL/CASCADE) on `price_history_id`: this project never
-- deletes `price_history` rows (it is an append-only observation log — see
-- 0001_core_schema.sql's own comment), so this is a defensive integrity
-- rule, not a column expected to need special handling in practice.
--
-- `listing_id`/`price_history_id` identify the SPECIFIC listing observation
-- that actually caused the trigger — for a listing-specific alert that is
-- trivially the one listing being watched; for a PRODUCT-level alert it is
-- whichever listing's observation caused the CANONICAL PRODUCT price (the
-- lowest price across every active listing, never one listing's own series
-- in isolation — see src/alerts/canonical-price-history.ts) to reach its
-- new value. This is never fabricated: it is always a real, existing
-- `price_history` row, which is exactly what makes the idempotency index
-- below correct for both kinds of alert.
--
-- Idempotency: `price_alert_events_dedupe_idx` is the actual duplicate-event
-- guard this task asks for — "use a uniqueness constraint to prevent
-- duplicate trigger events." One alert can produce AT MOST ONE event per
-- underlying price observation, so re-evaluating the same (unchanged) price
-- state twice (e.g. a retried scheduler tick, or a second listing's
-- irrelevant price change that doesn't move the canonical product minimum)
-- can never insert a second row for the same alert+observation.
--
-- `unsubscribe_token_hash` (added in this hardening pass): nullable — set
-- only once a real delivery attempt actually mints a token for this
-- specific notification (src/alerts/evaluate-service.ts, at send time, not
-- at event-creation time — this table's own row can exist for a while as
-- `status = 'pending'` before a send is even attempted). Every event that
-- IS ever delivered gets its own permanent, never-rotated token, so an
-- older email's unsubscribe link keeps working even after a newer
-- notification (and its own, different token) exists for the same alert —
-- the actual fix this hardening pass makes. See src/alerts/service.ts's
-- unsubscribePriceAlert: it hashes the supplied token, finds the owning
-- EVENT, and marks that event's `alert_id` unsubscribed — the alert id
-- itself is never present in the emailed URL, only the opaque token.
create table if not exists public.price_alert_events (
  id                      bigint      generated always as identity primary key,
  alert_id                uuid        not null references public.price_alerts (id) on delete cascade,
  listing_id              uuid        not null references public.listings (id) on delete restrict,
  price_history_id        bigint      not null references public.price_history (id) on delete restrict,
  observed_price          numeric     not null,
  event_type              text        not null,
  status                  text        not null default 'pending',
  unsubscribe_token_hash  text,
  created_at              timestamptz not null default now(),

  constraint price_alert_events_event_type_check
    check (event_type in ('target_price', 'any_price_drop', 'new_all_time_low')),
  constraint price_alert_events_status_check
    check (status in ('pending', 'sent', 'failed')),
  constraint price_alert_events_price_non_negative
    check (observed_price >= 0)
);

comment on table public.price_alert_events is
  'One row per genuine price-alert trigger, pending real delivery. No public RLS policy. `status` tracks NOTIFICATION delivery only (pending/sent/failed) — it is never a second copy of the alert''s own lifecycle status (price_alerts.status).';
comment on column public.price_alert_events.unsubscribe_token_hash is
  'Set once, at the moment this specific notification is actually sent — never rotated, never reused across events. Null for an event that has not been delivered yet.';

create unique index if not exists price_alert_events_dedupe_idx
  on public.price_alert_events (alert_id, price_history_id);

-- =============================================================================
-- Indexes — only what src/alerts/*.ts and src/lib/admin/alerts/*.ts actually
-- query. Every one below is tied to a specific real access path; nothing
-- speculative.
-- =============================================================================

-- Admin summary cards (5 count queries by status alone, mirroring
-- getAdminSocialSummary's identical pattern) and the default unfiltered
-- admin list.
create index if not exists price_alerts_status_idx
  on public.price_alerts (status);

-- "Active PRODUCT-level alerts for this product" — evaluatePriceAlertsForListing's
-- product-level branch (src/alerts/evaluate-service.ts) and the admin
-- product filter.
create index if not exists price_alerts_product_status_idx
  on public.price_alerts (product_id, status);

-- "Active LISTING-specific alerts for this listing" — the same function's
-- listing-level branch. Partial: only the (comparatively rare) rows that
-- actually set a listing_id need to be indexed here.
create index if not exists price_alerts_listing_status_idx
  on public.price_alerts (listing_id, status)
  where listing_id is not null;

-- The confirmation flow's lookup (src/alerts/service.ts's confirmPriceAlert)
-- — hash in, exact row out. Unique: two alerts must never share a
-- confirmation hash. Partial: the hash is nulled out after use (see this
-- table's own column comment above), so only currently-pending rows need to
-- be indexed here.
create unique index if not exists price_alerts_confirmation_token_hash_idx
  on public.price_alerts (confirmation_token_hash)
  where confirmation_token_hash is not null;

-- The admin "recently triggered" sort. Partial: only ever-triggered rows
-- populate this column.
create index if not exists price_alerts_last_triggered_idx
  on public.price_alerts (last_triggered_at desc)
  where last_triggered_at is not null;

-- Admin "pending/failed notifications" summary counts on price_alert_events
-- — same reasoning as price_alerts_status_idx above.
create index if not exists price_alert_events_status_idx
  on public.price_alert_events (status);

-- The unsubscribe flow's lookup (src/alerts/service.ts's
-- unsubscribePriceAlert) — hash in, exact EVENT out, from which the parent
-- alert_id is read. Unique: two events must never share an unsubscribe
-- hash. Partial: only delivered events ever populate this column (see its
-- own comment above).
create unique index if not exists price_alert_events_unsubscribe_token_hash_idx
  on public.price_alert_events (unsubscribe_token_hash)
  where unsubscribe_token_hash is not null;

-- =============================================================================
-- Row Level Security
-- =============================================================================
-- Enabled with ZERO public policies on either table — the browser's
-- publishable key gets NO direct read or write access at all. Every
-- creation/confirmation/unsubscribe/admin operation goes through
-- server-side code using `supabaseAdmin` (the service-role key), which
-- bypasses RLS entirely. This is deliberate, not an oversight: `price_alerts`
-- contains an email address (PII), and the "no user enumeration" /
-- "no predictable tokens" requirements this feature has are only meaningful
-- if a client can never query these tables directly in any shape — a public
-- SELECT policy scoped to "your own alert" would need session identity this
-- project's anonymous, account-less visitors do not have.

alter table public.price_alerts       enable row level security;
alter table public.price_alert_events enable row level security;

-- =============================================================================
-- Future account migration path (see this task's own "future account
-- migration" section — NOT implemented here, no schema change made for it)
-- =============================================================================
-- When Cheapskit later adds consumer accounts, attaching existing alerts to
-- an account is a SEPARATE, additive migration:
--   alter table public.price_alerts add column user_id uuid references public.users (id) on delete set null;
--   create index ... on public.price_alerts (user_id) where user_id is not null;
-- `user_id` is intentionally NOT added now: no user/account table exists
-- yet, and this task explicitly says not to invent one. `email` alone stays
-- the subscription's identity in the meantime — a future migration can
-- backfill `user_id` for rows whose email matches a newly created account
-- without touching anything else about this table's shape, its RLS posture,
-- or any of the application code in src/alerts/*.

commit;
