-- =============================================================================
-- 0025_product_lifecycle_status.sql
-- Cheapskit — Admin product lifecycle: Hide / Unhide / Archive / Restore.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT.
--
-- Purely additive: one new NOT NULL text column (with a CHECK constraint) on
-- the existing `products` table (0001_core_schema.sql), defaulted to
-- 'active' — nothing existing is altered, dropped, or made non-null. Every
-- existing row is backfilled by the column default automatically; no UPDATE
-- statement is needed.
--
-- Why this is necessary: audited the full current schema across every prior
-- migration first (see this task's own final report). `products` has ZERO
-- existing lifecycle/state columns to reuse — unlike `listings.is_active`
-- (boolean), `deals.status` (candidate/active/expired/rejected/hidden), or
-- `data_sources.is_active`, there is nothing on `products` a Hide/Archive
-- feature could safely overload without conflating an unrelated concept.
-- `deals.status = 'hidden'`/`'rejected'` cannot be reused either — those
-- describe ONE evaluated deal tied to a listing's price evidence, not the
-- product identity row itself, and a product must be hide-able even with
-- zero listings/deals.
--
-- Three states, matching this task's own Hide vs. Archive distinction:
--   'active'   — default; publicly visible (subject to its own listings/
--                deals otherwise qualifying, unchanged).
--   'hidden'   — never shown on any public surface, but still visible in
--                the admin's normal/default product view.
--   'archived' — never shown on any public surface, AND excluded from the
--                admin's normal/default product view (visible only via an
--                explicit "Archived" admin filter).
-- Restore/Unhide are simply `UPDATE ... SET status = 'active'`.
--
-- No cascade: listings, deals, and price_history are NEVER deleted or
-- modified by a status change here — only `products.status` itself moves.
--
-- Safe to re-run: `ADD COLUMN IF NOT EXISTS` + `DROP CONSTRAINT IF EXISTS`
-- before `ADD CONSTRAINT`, the same idiom every other migration in this
-- repo uses (see e.g. 0004, 0006, 0010).
--
-- The whole file is one transaction: if anything fails, nothing here is
-- applied.
-- =============================================================================

begin;

alter table public.products
  add column if not exists status text not null default 'active';

alter table public.products
  drop constraint if exists products_status_check;

alter table public.products
  add constraint products_status_check check (status in ('active', 'hidden', 'archived'));

create index if not exists products_status_idx on public.products (status);

comment on column public.products.status is
  'Product-level lifecycle state, independent of any listing/deal status: active (default, publicly visible), hidden (excluded from every public surface, still shown in the admin''s normal product view), archived (excluded from every public surface AND from the admin''s normal product view — visible only via an explicit Archived filter). Never cascades to listings/deals/price_history.';

commit;
