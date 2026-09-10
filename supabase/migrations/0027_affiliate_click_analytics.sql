-- =============================================================================
-- 0027_affiliate_click_analytics.sql
-- Cheapskit — Affiliate Click Analytics: attribution + approximate-unique
-- columns on the existing `affiliate_clicks` table.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- `affiliate_clicks` already exists (0002_platform_foundation.sql) and
-- already stores listing_id/deal_id/marketplace_id/placement/campaign/
-- referrer/clicked_at — this migration does NOT recreate it or touch any of
-- those columns' data. It only ADDS the minimum new columns the click
-- analytics feature needs, additively, on the SAME table (never a second
-- click-events table): a task requirement ("audit existing migrations
-- first... if no suitable table already exists, add ONE additive
-- migration" — a suitable table already exists, so this stays additive).
--
-- -----------------------------------------------------------------------------
-- New columns
-- -----------------------------------------------------------------------------
--   product_id    — denormalized products.id, resolved via
--                   listing_id -> listings.product_id at insert time
--                   (src/lib/go/resolve-listing.ts already loads the
--                   listing row; one extra selected column, no extra
--                   query). Nullable and backfilled below for the same
--                   reason 0026's own product_id backfill is nullable: a
--                   row whose listing cannot be resolved simply has none.
--   source        — the external channel a click was attributed to
--                   (src/lib/go/sanitize.ts's sanitizeSource: a fixed
--                   allowlist — x, threads, facebook, google, direct,
--                   email, other — enforced in APPLICATION code, not a DB
--                   check constraint, so a future allowlist addition never
--                   needs a migration). Distinct from the EXISTING
--                   `placement` column (where on Cheapskit's own site the
--                   click came from, e.g. "homepage-trending") and the
--                   EXISTING `campaign` column (already a free-text token,
--                   reused as-is to carry a social campaign's campaign_id
--                   string — see comment below — no new campaign_id column
--                   is added).
--   medium        — reserved, nullable, currently always null. Included
--                   for schema completeness with this feature's own
--                   suggested shape; no `/go` query parameter populates it
--                   yet. Adding it now (rather than in a later migration)
--                   costs nothing and avoids a second additive migration
--                   the moment a use for it appears.
--   device_type   — cheap, deterministic User-Agent classification
--                   (src/lib/go/device.ts: mobile | tablet | desktop |
--                   other). No external API, no client-side fingerprint.
--   country_code  — the visitor's 2-letter country code, ONLY when
--                   Cloudflare already exposes it on the request (the
--                   SAME trusted-header mechanism src/i18n/country.ts
--                   already uses for locale detection — see
--                   src/lib/go/country.ts). No geolocation API is ever
--                   called. Null when unavailable (e.g. local dev).
--   visitor_hash  — a short-lived, NON-REVERSIBLE, DAILY-ROTATING hash of
--                   (IP + User-Agent + a server-only daily salt) —
--                   src/lib/go/visitor-hash.ts. Used ONLY to approximate
--                   "unique clicks" (COUNT DISTINCT visitor_hash) within a
--                   day or a short window; two requests from the same
--                   visitor on DIFFERENT days produce DIFFERENT hashes, so
--                   this column can never be used to build a persistent
--                   cross-day visitor profile. The raw IP address is
--                   NEVER written to this or any other column — it is
--                   read from the request, combined into the hash, and
--                   discarded in the same request. Nullable: when the
--                   runtime cannot safely read a client IP (e.g. local
--                   dev with no Cloudflare-set header), this is simply
--                   null rather than guessed.
--
-- -----------------------------------------------------------------------------
-- Table/column comments — updated for accuracy
-- -----------------------------------------------------------------------------
-- 0002's own table comment ("no IP, no user agent, no user identifier")
-- predates this migration and is no longer fully accurate once
-- device_type/country_code/visitor_hash exist — updated below to describe
-- the actual, still privacy-conscious contract truthfully: no RAW IP is
-- ever stored, and visitor_hash is a non-reversible, short-lived
-- approximation, never a persistent identifier.
--
-- -----------------------------------------------------------------------------
-- Backfill
-- -----------------------------------------------------------------------------
-- Only `product_id` is backfilled (the same deterministic
-- listing_id -> listings.product_id chain 0026 already uses for
-- social_posts). source/medium/device_type/country_code/visitor_hash are
-- NEVER backfilled for pre-existing rows — none of that data was ever
-- captured for those historical clicks, and there is no way to
-- reconstruct it; guessing would be worse than leaving it null (same
-- "prefer truthful legacy handling" principle already established for
-- 0026_social_posts_product_uniqueness.sql's own campaign_id/
-- sale_event_key backfill decision).
--
-- -----------------------------------------------------------------------------
-- Indexes
-- -----------------------------------------------------------------------------
-- clicked_at (bare) and listing_id/campaign(+clicked_at) indexes already
-- exist or are already queued by 0002/0012 (both still unapplied, but
-- self-contained and untouched by this file). This migration adds only
-- the two genuinely NEW query patterns this feature introduces:
--   affiliate_clicks_product_clicked_idx (product_id, clicked_at desc)
--     where product_id is not null — Top Products/Top Categories reads.
--   affiliate_clicks_source_clicked_idx (source, clicked_at desc)
--     where source is not null — the new Top Sources breakdown.
-- No index is added on visitor_hash alone: COUNT(DISTINCT visitor_hash)
-- over an already clicked_at-bounded range scan does not need one at
-- today's click volume, and speculative indexes are avoided throughout
-- this codebase's migrations (see 0012's own "no index added purely
-- speculatively" note).
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`, a null-guarded backfill, and
-- `CREATE INDEX IF NOT EXISTS`, the same idiom every other migration here
-- uses.
--
-- The whole file is one transaction.
-- =============================================================================

begin;

alter table public.affiliate_clicks
  add column if not exists product_id uuid references public.products (id) on delete set null;

update public.affiliate_clicks ac
set product_id = l.product_id
from public.listings l
where ac.listing_id = l.id
  and ac.product_id is null;

alter table public.affiliate_clicks
  add column if not exists source text;

alter table public.affiliate_clicks
  add column if not exists medium text;

alter table public.affiliate_clicks
  add column if not exists device_type text;

alter table public.affiliate_clicks
  add column if not exists country_code text;

alter table public.affiliate_clicks
  add column if not exists visitor_hash text;

create index if not exists affiliate_clicks_product_clicked_idx
  on public.affiliate_clicks (product_id, clicked_at desc)
  where product_id is not null;

create index if not exists affiliate_clicks_source_clicked_idx
  on public.affiliate_clicks (source, clicked_at desc)
  where source is not null;

comment on table public.affiliate_clicks is
  'Outbound affiliate click log. No RAW personal identifier is ever stored: no raw IP address, no persistent cookie/user id. visitor_hash is a non-reversible, DAILY-ROTATING hash used only to approximate unique clicks (see the column comment) — never a stable cross-day profile.';

comment on column public.affiliate_clicks.product_id is
  'Denormalized canonical products.id, derived from listing_id -> listings.product_id at insert time (src/lib/go/record-click.ts). Null when the listing could not be resolved to a product.';

comment on column public.affiliate_clicks.source is
  'External traffic channel this click was attributed to (src/lib/go/sanitize.ts''s sanitizeSource: a fixed allowlist — x, threads, facebook, google, direct, email, other). Distinct from the existing placement column (on-site UI placement) and campaign column (a free-text token, including social campaign ids).';

comment on column public.affiliate_clicks.medium is
  'Reserved for a future finer-grained channel classification (e.g. paid vs organic). Currently always null — no /go query parameter populates it yet.';

comment on column public.affiliate_clicks.device_type is
  'Cheap, deterministic User-Agent classification (src/lib/go/device.ts): mobile, tablet, desktop, or other. No external API, no client-side fingerprinting script.';

comment on column public.affiliate_clicks.country_code is
  'The visitor''s 2-letter country code, read only from a Cloudflare-set request header when present (the same trusted-header mechanism src/i18n/country.ts already uses) — never a geolocation API call. Null when unavailable.';

comment on column public.affiliate_clicks.visitor_hash is
  'sha256(ip + user-agent + a server-only, DAILY-ROTATING salt) — src/lib/go/visitor-hash.ts. Non-reversible, and rotates every calendar day, so it can never be used to build a persistent cross-day visitor profile; it exists ONLY to let COUNT(DISTINCT visitor_hash) approximate unique clicks within a bounded window. The raw IP address that feeds this hash is never itself written to this or any other column. Null when the runtime cannot safely read a client IP (e.g. local development).';

commit;
