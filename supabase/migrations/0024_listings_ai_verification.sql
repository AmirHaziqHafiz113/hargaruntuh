-- =============================================================================
-- 0024_listings_ai_verification.sql
-- Cheapskit — AI DealVerifier decision persistence (Step 1 Verifier-hardening
-- follow-up 2: "the previous no-migration STOP condition").
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: one new NOT NULL jsonb column on the existing `listings`
-- table (0001_core_schema.sql), defaulted to '{}'::jsonb — nothing existing
-- is altered, dropped, or made non-null. Every existing row is backfilled by
-- the column default automatically; no UPDATE statement is needed.
--
-- Why this is necessary (see the Step 1 architecture audit's own STOP
-- report): cross-tick DealVerifier dedupe previously had to approximate
-- "unchanged evidence" from the scalar current_price/original_price/
-- stock_status columns alone, because no field existed to record WHAT the
-- verifier actually decided or WHEN it may run again. That approximation
-- could not distinguish "AI already verified this exact evidence" from
-- "AI was never successfully asked", so a temporary DeepSeek outage or a
-- genuine UNCERTAIN verdict on unchanging facts could be skipped forever —
-- never retried. It also could not persist the evidence-type dimension of
-- computeDealEvidenceFingerprint() (src/watcher/deal-evidence-fingerprint.ts)
-- across ticks, since evidence-type has no scalar column of its own.
--
-- `listings` (not `products`, not `deals`) because a DealVerifier decision
-- is about ONE concrete retailer listing and the specific price evidence
-- observed on it — the same scope current_price/original_price/stock_status
-- already have. `deals.reason` is not reusable for this: a `deals` row
-- only exists once a candidate is VERIFIED, but the whole point of this
-- column is to remember UNCERTAIN/INVALID/AI_UNAVAILABLE decisions too,
-- which never create a `deals` row at all.
--
-- Consumers (src/deals/ai-verification-state.ts, src/deals/website-
-- repository.ts, src/deals/website-candidate.ts) treat '{}', null, and any
-- malformed/unexpected JSON shape identically, as "no prior AI
-- verification" — this migration does not need to backfill a specific
-- shape into existing rows for that reason.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS`.
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

alter table public.listings
  add column if not exists ai_verification jsonb not null default '{}'::jsonb;

comment on column public.listings.ai_verification is
  'Last AI DealVerifier decision for this listing''s current price evidence (src/deals/ai-verification-state.ts). Diagnostic/dedupe state, safe to reshape: {version, fingerprint, verdict: VERIFIED|UNCERTAIN|INVALID|AI_UNAVAILABLE, confidence, reason, verifiedAt, nextEligibleAt, provider, model}. Never raw HTML, prompts, credentials, or a full AI response. ''{}'' (the column default) and any value that fails validation both mean "no prior AI verification" — never treated as an error.';

commit;
