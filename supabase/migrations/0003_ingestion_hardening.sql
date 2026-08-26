-- =============================================================================
-- 0003_ingestion_hardening.sql
-- HargaRuntuh — make the listing identity airtight and seed the fixture source.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- Additive and non-destructive. It adds one index, tightens one column, and
-- inserts one row. It does not drop anything, does not merge or delete any
-- listing, and does not touch the unique identity constraint on
-- (marketplace_id, external_product_id, external_variant_id) — that constraint
-- is already correct and is left exactly as it is.
--
-- Safe to re-run: the collision guard passes trivially once variants are
-- normalized, the UPDATE becomes a no-op, the column alterations are
-- idempotent, the index uses IF NOT EXISTS, and the fixture insert uses
-- ON CONFLICT DO NOTHING.
--
-- The whole file is one transaction. If the collision guard in section 1 fires,
-- the transaction aborts and NOTHING in this migration is applied.
--
-- Deliberately NOT addressed here (later phases): product orphan cleanup,
-- product fuzzy matching, price-history uniqueness, advisory locking.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Normalize listing variant ids
-- -----------------------------------------------------------------------------
-- WHY: the listing identity is (marketplace_id, external_product_id,
-- external_variant_id), enforced by a unique constraint. `external_variant_id`
-- is currently nullable, and Postgres does not treat two NULLs as equal in a
-- unique index — so NULL variants silently escape the constraint and the same
-- listing can be inserted twice.
--
-- The ingestion engine already normalizes a missing or blank variant to
-- 'default' (src/ingestion/validation.ts), so today this holds only by
-- convention. Making the column NOT NULL DEFAULT 'default' turns that
-- convention into something the database enforces, for any writer.

-- Defensive guard, BEFORE the backfill.
--
-- Rewriting NULL/blank variants to 'default' could collide with an existing
-- row: either a row that already literally holds 'default', or a second
-- NULL/blank row for the same product. Both are possible precisely because
-- NULLs bypass the unique constraint today.
--
-- Any (marketplace_id, external_product_id) group holding more than one row
-- that would end up as 'default' is such a collision. This raises instead of
-- resolving it: merging or deleting listings is a data decision, not something
-- a migration should make silently.
do $$
declare
  collision_total  integer;
  collision_sample text;
begin
  with candidates as (
    select marketplace_id, external_product_id
    from public.listings
    where external_variant_id is null
       or btrim(external_variant_id) = ''
       or external_variant_id = 'default'
    group by marketplace_id, external_product_id
    having count(*) > 1
  ),
  limited as (
    select * from candidates limit 10
  )
  select
    (select count(*) from candidates),
    (
      select string_agg(
        format('(marketplace_id=%s, external_product_id=%s)',
               marketplace_id, external_product_id),
        ', '
      )
      from limited
    )
  into collision_total, collision_sample;

  if collision_total > 0 then
    raise exception using
      errcode = 'unique_violation',
      message = format(
        '0003_ingestion_hardening aborted: normalizing blank/NULL external_variant_id to ''default'' would violate the listing identity for %s product group(s).',
        collision_total
      ),
      detail = format(
        'Affected groups (showing up to 10): %s',
        coalesce(collision_sample, '(none)')
      ),
      hint = 'Give these listings real, distinct variant ids by hand, then re-run this migration. It will not merge or delete rows for you.';
  end if;
end
$$;

-- Backfill. Safe now that the guard above has proven no identity collides.
update public.listings
set external_variant_id = 'default'
where external_variant_id is null
   or btrim(external_variant_id) = '';

alter table public.listings
  alter column external_variant_id set default 'default';

alter table public.listings
  alter column external_variant_id set not null;

comment on column public.listings.external_variant_id is
  'Marketplace variant id. Never NULL: sources with no variant concept use ''default'', so the (marketplace_id, external_product_id, external_variant_id) identity always dedupes.';

-- -----------------------------------------------------------------------------
-- 2. Price-history lookup index
-- -----------------------------------------------------------------------------
-- The price chart and the ingestion engine's price-change check both read the
-- newest observations for one listing. This is the index that query needs. It
-- was declared in the 0001 baseline, which was never executed, so its existence
-- here is not guaranteed — hence IF NOT EXISTS rather than an assumption.
create index if not exists price_history_listing_observed_idx
  on public.price_history (listing_id, observed_at desc);

-- -----------------------------------------------------------------------------
-- 3. Development fixture data source
-- -----------------------------------------------------------------------------
-- WHY: `runIngestion()` resolves an adapter to a row in `data_sources` and
-- fails with `source_not_found` when there is none. The table is empty, so no
-- ingestion can run at all today. This row is the controlled, offline source
-- used to exercise the pipeline end to end without touching any marketplace.
--
-- It is development scaffolding, not product data. It reads real listings from
-- nowhere: `marketplace_id` is NULL because the fixture is not tied to any one
-- marketplace, and `source_type` is 'fixture'.
--
-- SAFE TO REMOVE OR DISABLE BEFORE PRODUCTION LAUNCH. Either:
--   update public.data_sources set is_active = false where slug = 'local-fixture';
-- or delete the row once no import_runs need to reference it (the FK is
-- ON DELETE RESTRICT, so its run history must be cleared first — deactivating
-- is the safer option and preserves that history).
--
-- ON CONFLICT DO NOTHING, keyed on the unique `slug`: if the row already
-- exists, its configuration and is_active flag are left exactly as they are.
-- This migration will not overwrite settings someone has since adjusted.
insert into public.data_sources (
  marketplace_id,
  name,
  slug,
  source_type,
  is_active,
  configuration
)
values (
  null,
  'HargaRuntuh Local Fixture',
  'local-fixture',
  'fixture',
  true,
  '{}'::jsonb
)
on conflict (slug) do nothing;

commit;
