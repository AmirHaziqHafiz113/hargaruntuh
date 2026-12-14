-- =============================================================================
-- 0032_discovery_engine.sql
-- Cheapskit — Smart Discovery Engine: persistent search targets + selection history.
-- =============================================================================
--
--   NOT YET EXECUTED. DO NOT RUN AGAINST THE PRODUCTION SUPABASE PROJECT
--   until reviewed. Purely additive: two new tables, no change to any existing
--   table/column/constraint and no edit of an earlier migration.
--
-- Why two tables (and nothing else)
-- ---------------------------------
-- `discovery_targets`    what Cheapskit MAY hunt: keyword, category, enable switch,
--                        priority and exploration weight (admin/strategy levers).
-- `discovery_selections` what it DID/WILL hunt: one row per planning decision — the
--                        target, why (AI / deterministic / manual), the ranking it
--                        was chosen from, and — once the scheduled run has finished —
--                        the run's outcome and import_run_id.
--
-- Performance numbers are NOT stored: they are derived from `discovery_selections`
-- (+ affiliate_clicks via the listing ids an outcome records, + deals), so there is
-- no second copy to drift. Listings, deals, clicks, runs keep their own tables.
--
-- One planned selection at a time
-- -------------------------------
-- `discovery_selections_one_planned` (unique partial index) makes "the next target"
-- a single row: two planners racing cannot both plan, and the scheduled run always
-- has at most one unambiguous target to read.
--
-- Safety: discovery decides WHAT TO SEARCH only. It cannot activate a deal, change a
-- price, or touch the verification rules. No public RLS policy — supabaseAdmin only.
-- =============================================================================

create table if not exists public.discovery_targets (
  id                  uuid        primary key default gen_random_uuid(),
  keyword             text        not null,
  category            text        not null,
  enabled             boolean     not null default true,
  priority            integer     not null default 50,
  exploration_weight  numeric     not null default 1,
  source              text        not null default 'seed',
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint discovery_targets_keyword_not_blank check (length(trim(keyword)) > 0),
  constraint discovery_targets_keyword_lower check (keyword = lower(keyword)),
  constraint discovery_targets_category_not_blank check (length(trim(category)) > 0),
  constraint discovery_targets_priority_range check (priority between 0 and 100),
  constraint discovery_targets_exploration_range check (exploration_weight >= 0 and exploration_weight <= 5),
  constraint discovery_targets_source_check check (source in ('seed', 'admin', 'intelligence'))
);

-- Keywords are stored normalised (lower-case, single-spaced — see src/discovery/keyword.ts), so a plain
-- unique index is enough and works with PostgREST's on_conflict.
create unique index if not exists discovery_targets_keyword_unique
  on public.discovery_targets (keyword);

create table if not exists public.discovery_selections (
  id                  uuid        primary key default gen_random_uuid(),
  target_id           uuid        references public.discovery_targets (id) on delete set null,
  keyword             text        not null,
  category            text        not null,
  status              text        not null default 'planned',
  selection_mode      text        not null,
  reason              text,
  strategy            text,
  deterministic_score numeric,
  ranking             jsonb       not null default '[]'::jsonb,
  planned_at          timestamptz not null default now(),
  consumed_at         timestamptz,
  import_run_id       uuid        references public.import_runs (id) on delete set null,
  outcome             jsonb,

  constraint discovery_selections_status_check check (status in ('planned', 'consumed', 'superseded')),
  constraint discovery_selections_mode_check check (selection_mode in ('ai', 'deterministic', 'manual')),
  constraint discovery_selections_strategy_check check (strategy is null or strategy in ('performance', 'exploration', 'opportunity'))
);

create unique index if not exists discovery_selections_one_planned
  on public.discovery_selections ((true))
  where status = 'planned';

create index if not exists discovery_selections_target_planned_idx
  on public.discovery_selections (target_id, planned_at desc);

create index if not exists discovery_selections_planned_at_idx
  on public.discovery_selections (planned_at desc);

comment on table public.discovery_targets is
  'Smart Discovery Engine: the controlled pool of search targets scheduled Shopee runs may hunt.';
comment on table public.discovery_selections is
  'Smart Discovery Engine: one row per planning decision (the planned next target, then its recorded outcome).';
comment on column public.discovery_selections.outcome is
  'Run outcome recorded after the scheduled run: verification counts/result and persisted listing ids. Operational failures are marked and never count against the target.';

alter table public.discovery_targets enable row level security;
alter table public.discovery_selections enable row level security;

insert into public.discovery_targets (keyword, category) values
  ('power bank', 'power_charging'),
  ('usb c charger', 'power_charging'),
  ('usb c cable', 'power_charging'),
  ('earbuds', 'audio'),
  ('headphones', 'audio'),
  ('bluetooth speaker', 'audio'),
  ('mechanical keyboard', 'peripherals'),
  ('webcam', 'peripherals'),
  ('monitor', 'computing'),
  ('tablet accessories', 'computing'),
  ('laptop stand', 'computing'),
  ('ssd', 'storage'),
  ('external hard drive', 'storage'),
  ('memory card', 'storage'),
  ('wifi router', 'networking'),
  ('smart watch', 'wearables'),
  ('fitness band', 'wearables'),
  ('air fryer', 'home_appliances'),
  ('vacuum cleaner', 'home_appliances'),
  ('fan', 'home_appliances'),
  ('water filter', 'home_appliances'),
  ('electric kettle', 'home_appliances'),
  ('rice cooker', 'kitchen'),
  ('blender', 'kitchen'),
  ('cookware', 'kitchen'),
  ('storage box', 'home_living'),
  ('led lighting', 'home_living'),
  ('backpack', 'bags_travel'),
  ('luggage', 'bags_travel'),
  ('running shoes', 'footwear'),
  ('sports shoes', 'footwear'),
  ('yoga mat', 'sports'),
  ('dumbbell', 'sports'),
  ('badminton racket', 'sports'),
  ('electric shaver', 'personal_care'),
  ('hair dryer', 'personal_care'),
  ('hair trimmer', 'personal_care'),
  ('gaming headset', 'gaming'),
  ('game controller', 'gaming'),
  ('gaming keyboard', 'gaming'),
  ('gaming mouse', 'gaming'),
  ('gaming chair', 'gaming')
on conflict do nothing;
