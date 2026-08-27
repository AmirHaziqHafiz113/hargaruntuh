/**
 * Central, hard-coded scheduler tuning constants. No database, no env vars —
 * every other scheduler module imports these rather than restating them, so
 * there is exactly one place to change the MVP limits.
 */

/**
 * Minimum allowed `data_sources.schedule_interval_minutes`. Mirrors the
 * `data_sources_schedule_interval_range` CHECK constraint added by
 * supabase/migrations/0010_source_scheduling.sql — keep both in sync if this
 * ever changes; this constant does not itself enforce anything in the
 * database.
 */
export const MIN_SCHEDULE_INTERVAL_MINUTES = 15;

/**
 * Upper bound on how many due sources a single scheduler invocation will
 * attempt. Chosen for this MVP to bound worst-case work per invocation given
 * Cloudflare Worker runtime limits, external marketplace API latency, and to
 * keep one slow/misbehaving source from starving every other source's
 * schedule. A source that stays uncapped-overdue simply gets picked up on a
 * later invocation instead — see loadCandidateSources in
 * src/operations/scheduler/run-due-sources.ts, which orders by how overdue a
 * source is (oldest `next_run_at` first) before applying this cap.
 */
export const MAX_SOURCES_PER_INVOCATION = 10;

/**
 * Size of the bounded window fetched from `data_sources` before per-row
 * eligibility — including registry/environment runnability, which only
 * exists in code, never in SQL (see src/operations/scheduler/due.ts) — is
 * evaluated. Deliberately LARGER than MAX_SOURCES_PER_INVOCATION: rows are
 * ordered oldest-`next_run_at`-first, so if the first several due rows
 * happen to be unregistered or environment-blocked, a fetch limited to
 * exactly MAX_SOURCES_PER_INVOCATION could starve a genuinely runnable
 * source sitting just behind them — see loadCandidateSources and
 * processWithAttemptCap in src/operations/scheduler/run-due-sources.ts.
 * Still a fixed, bounded query — never an unbounded table scan.
 */
export const CANDIDATE_FETCH_LIMIT = 50;

/**
 * Documentation only — not read or enforced anywhere in this codebase. The
 * actual cadence is configured wherever the Cloudflare Cron Trigger itself
 * is declared (a `wrangler.toml`/`wrangler.jsonc` `[triggers].crons` entry),
 * which does not exist yet in this repository — see the module doc on
 * src/operations/scheduler/cloudflare-scheduled-handler.ts. Recorded here so
 * the chosen cadence has one canonical place to be read from once that file
 * exists, rather than being decided again from scratch.
 *
 * A 5-minute scheduler tick does NOT mean every source runs every 5 minutes:
 * the scheduler runs this often merely to check for due work; each
 * individual source only actually runs when its own
 * `schedule_interval_minutes` has elapsed (minimum 15, per
 * MIN_SCHEDULE_INTERVAL_MINUTES above).
 */
export const RECOMMENDED_SCHEDULER_TRIGGER_MINUTES = 5;
