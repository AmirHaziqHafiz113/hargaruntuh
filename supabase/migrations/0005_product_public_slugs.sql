-- =============================================================================
-- 0005_product_public_slugs.sql
-- HargaRuntuh — make `products.slug` a permanent, unique public URL slug
-- before /products/[slug] is introduced.
-- =============================================================================
--
--   TO BE EXECUTED MANUALLY against the existing Supabase project.
--
-- `products.slug` today is nullable and not guaranteed unique — it was a
-- best-effort, non-key value written by the ingestion pipeline. This
-- migration backfills every missing/blank slug from the product's name plus
-- a short fragment of its own id, then locks the column down: NOT NULL, plus
-- a unique constraint. From this point on, the application (see
-- src/lib/slug.ts / src/ingestion/repository.ts) generates a slug exactly
-- once, when a product is first created, and never rewrites it — including
-- when the product's name later changes.
--
-- Additive and non-destructive: no product is deleted or merged, and no
-- existing non-empty slug is rewritten. Section 1 defensively aborts the
-- whole transaction if any existing non-empty slug is already duplicated
-- across more than one row — that is a data decision for a human to resolve
-- by hand, never something this migration silently fixes.
--
-- Safe to re-run: the collision guard passes trivially once no duplicates
-- remain, the backfill UPDATE only ever touches NULL/blank slugs (a no-op
-- the second time), `ALTER COLUMN ... SET NOT NULL` is idempotent once
-- already set, and the constraint/index statements DROP ... IF EXISTS before
-- (re-)creating.
--
-- The whole file is one transaction: if the guard in section 1 fires,
-- nothing below it is applied.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Existing slug collision guard
-- -----------------------------------------------------------------------------
-- WHY: `products.slug` has never been enforced unique, so it is possible —
-- though not expected on today's fixture data — that two rows already share
-- the same non-empty, hand-written-or-legacy slug. Adding a unique
-- constraint below would then fail with an opaque low-level error, or worse,
-- invite silently renaming one of the two products to "fix" it. This raises
-- a clear, actionable exception instead and aborts before anything else in
-- this migration runs. Resolving a genuine duplicate is a data decision, not
-- something a migration should make on its own.
do $$
declare
  duplicate_slug_total  integer;
  duplicate_slug_sample text;
begin
  with duplicates as (
    select slug
    from public.products
    where slug is not null and btrim(slug) <> ''
    group by slug
    having count(*) > 1
  ),
  limited as (
    select * from duplicates limit 10
  )
  select
    (select count(*) from duplicates),
    (select string_agg(format('%L', slug), ', ') from limited)
  into duplicate_slug_total, duplicate_slug_sample;

  if duplicate_slug_total > 0 then
    raise exception using
      errcode = 'unique_violation',
      message = format(
        '0005_product_public_slugs aborted: %s existing product slug value(s) are duplicated across more than one row.',
        duplicate_slug_total
      ),
      detail = format(
        'Affected slugs (showing up to 10): %s',
        coalesce(duplicate_slug_sample, '(none)')
      ),
      hint = 'Give the duplicated products distinct slugs by hand, then re-run this migration. It will not rewrite or merge them for you.';
  end if;
end
$$;

-- -----------------------------------------------------------------------------
-- 2. Backfill missing/blank slugs
-- -----------------------------------------------------------------------------
-- WHY: every row reaching this point either already has a genuine, distinct
-- slug (left untouched below) or has NULL/blank slug that needs one before
-- the column can become NOT NULL. The generated value is the product name,
-- lowercased and reduced to ASCII letters/digits/hyphens (repeated
-- separators collapsed, leading/trailing hyphens trimmed, capped to a
-- reasonable length so the id fragment always fits), plus an 8-character
-- fragment of the product's own uuid for uniqueness — the same shape the
-- application generates for new products (see src/lib/slug.ts). A name that
-- normalizes to nothing (e.g. all punctuation, non-ASCII) falls back to the
-- literal base "product". The uuid fragment is what guarantees every
-- backfilled slug is unique, not the name.
with normalized as (
  select
    id,
    left(
      regexp_replace(
        regexp_replace(lower(name), '[^a-z0-9]+', '-', 'g'),
        '^-+|-+$', '', 'g'
      ),
      60
    ) as base
  from public.products
  where slug is null or btrim(slug) = ''
)
update public.products p
set slug =
  case
    when regexp_replace(normalized.base, '-+$', '', 'g') = ''
      then 'product-' || substr(replace(p.id::text, '-', ''), 1, 8)
    else regexp_replace(normalized.base, '-+$', '', 'g')
         || '-' || substr(replace(p.id::text, '-', ''), 1, 8)
  end
from normalized
where p.id = normalized.id;

-- -----------------------------------------------------------------------------
-- 3. Lock the column down
-- -----------------------------------------------------------------------------
-- Every row is guaranteed non-null/non-blank by section 2, and guaranteed
-- free of duplicates among its pre-existing values by section 1 (the fresh
-- backfilled values are, in turn, unique by construction — each carries a
-- fragment of its own distinct product id).
alter table public.products
  alter column slug set not null;

-- Drop the constraint (if a prior run of this migration already created it)
-- BEFORE the plain-index drop below: dropping the constraint also drops its
-- backing index, so the two statements can never conflict with each other on
-- a re-run.
alter table public.products
  drop constraint if exists products_slug_key;

-- Separately, drop a same-named plain index: `products_slug_key` was
-- declared as a partial (non-unique-enforcing-when-null) index in the 0001
-- baseline for a hypothetical fresh bootstrap. If this migration runs
-- against an environment seeded from that baseline, the old plain index must
-- go before a constraint of the same name can be created; if it never
-- existed (or was just dropped above as part of the constraint), this is a
-- no-op.
drop index if exists public.products_slug_key;

alter table public.products
  add constraint products_slug_key unique (slug);

comment on column public.products.slug is
  'Permanent public URL slug (see /products/[slug]). Generated exactly once when the product is created (src/lib/slug.ts) and must never be rewritten automatically — including when the product''s name later changes.';

commit;
