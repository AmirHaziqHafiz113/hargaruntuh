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
 * Documentation only — not read or enforced anywhere in this codebase; the
 * actual cadence is configured in wrangler.jsonc's `triggers.crons`
 * (currently every minute — changed from the previous every-5-minutes
 * schedule specifically so the deal-watcher's own WATCH_PAGE_MIN_INTERVAL_SECONDS=60
 * floor, src/watcher/config.ts, can actually be reached: a 5-minute
 * scheduler tick could never check a 60-second-interval watch page on
 * time). Recorded here so the chosen cadence has one canonical place to be
 * read from, rather than being decided again from scratch.
 *
 * A 1-minute scheduler tick does NOT mean every source/watch page runs
 * every minute: the scheduler wakes this often merely to check for due
 * work; each individual recurring source only actually runs when its own
 * `schedule_interval_minutes` has elapsed (minimum 15, per
 * MIN_SCHEDULE_INTERVAL_MINUTES above), and each watch page only actually
 * re-checks once WATCH_PAGE_MIN_INTERVAL_SECONDS has elapsed. Individual
 * source/watch-page POLICY is what controls when real work happens, not
 * the wake frequency itself.
 */
export const RECOMMENDED_SCHEDULER_TRIGGER_MINUTES = 1;

/**
 * Multi-chunk work-loop speed-up for resumable website collection
 * (production observation: one 5-page chunk per 5-minute tick meant a full
 * MAX_PRODUCT_PAGES_PER_MONITORING_RUN=50-page collection could take ~10
 * ticks / ~45–50 minutes to finish). One scheduler invocation may now
 * process up to MAX_WEBSITE_CHUNKS_PER_TICK chunks — of the same resumed
 * import, one immediately after another, or across several distinct queued
 * imports — see run-queued-manual-collections.ts's work loop. This does NOT
 * change MAX_WEBSITE_PAGES_PER_CHUNK (src/ingestion/adapters/web-crawl/configuration.ts)
 * or the 5-page durable chunk boundary itself; it only lets one Worker
 * invocation walk through several of those already-existing chunk
 * boundaries back to back instead of doing exactly one and stopping.
 *
 * Conservative: 3 chunks/tick turns the worst case from ~10 ticks down to
 * ~4, while still leaving every OTHER queued/due source (see
 * MAX_SOURCES_PER_INVOCATION above, and runDueSources's own per-tick cap)
 * a fair share of the same invocation's time.
 */
export const MAX_WEBSITE_CHUNKS_PER_TICK = 3;

/**
 * Conservative wall-clock work BUDGET (ms), checked before starting every
 * new chunk within one scheduler invocation — the AUTHORITATIVE stop
 * condition: once elapsed time reaches this budget, no further chunk is
 * ever started this tick, regardless of MAX_WEBSITE_CHUNKS_PER_TICK. A
 * chunk already in flight always finishes on its own terms (bounded by
 * MAX_WEBSITE_PAGES_PER_CHUNK's own ~40s worst case, itself bounded by each
 * page's existing fetch timeout) — this budget is never used to abort a
 * chunk mid-flight, only to decide whether to START the next one.
 *
 * 90s comfortably covers two full worst-case chunks (2 * ~40s = ~80s) with
 * margin, while still stopping well short of what three worst-case chunks
 * would take (~120s) — MAX_WEBSITE_CHUNKS_PER_TICK is a second, independent
 * bound, not redundant with this one: most real chunks finish well under
 * their worst case, so the chunk cap is what typically limits a fast tick,
 * and this budget is what protects a tick full of slow/timing-out pages.
 */
export const WEBSITE_WORK_BUDGET_MS = 90_000;

/**
 * Continuous deal-watcher scheduler pass (src/operations/scheduler/run-due-deal-watch-pages.ts):
 * upper bound on how many watch (deal/sale/clearance) pages one scheduler
 * invocation checks, across every retailer combined — mirrors
 * MAX_SOURCES_PER_INVOCATION's own reasoning (bound worst-case work per
 * invocation, never let one busy area starve the rest of one tick's
 * shared time). Deliberately small: each watch-page check is already tiny
 * (at most one page fetch plus up to MAX_NEW_PRODUCTS_PER_WATCH_CHECK
 * product-page fetches, src/watcher/config.ts) and this pass now runs
 * EVERY tick (every minute, see RECOMMENDED_SCHEDULER_TRIGGER_MINUTES) —
 * a low per-tick cap still adds up to real throughput without ever making
 * one tick's watcher work compete meaningfully with runDueSources'/
 * runQueuedManualCollections' own share of the same invocation.
 */
export const MAX_WATCH_PAGES_PER_TICK = 3;

/**
 * Conservative wall-clock work BUDGET (ms) for the deal-watcher scheduler
 * pass — the AUTHORITATIVE stop condition, checked before starting every
 * new watch-page check within one invocation, same posture as
 * WEBSITE_WORK_BUDGET_MS above. A check already in flight always finishes
 * on its own terms (bounded by each page's existing fetch timeout,
 * DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs = 8s, times at most
 * 1 + MAX_NEW_PRODUCTS_PER_WATCH_CHECK fetches) — this budget only ever
 * decides whether to START the next target's check.
 *
 * 40s leaves comfortable headroom under this pass's own worst case
 * (roughly (1 + 10) * 8s ≈ 88s for a single maximally busy target) while
 * still being short enough that this pass can never meaningfully delay
 * runDueSources'/runQueuedManualCollections' own work within the SAME
 * 1-minute tick — MAX_WATCH_PAGES_PER_TICK is a second, independent
 * bound, not redundant with this one.
 */
export const WATCHER_WORK_BUDGET_MS = 40_000;

/**
 * Step 1 Part 9/31: independent second verification for a website deal
 * candidate — src/operations/scheduler/run-due-website-deal-verifications.ts.
 * Upper bound on how many due candidates one scheduler invocation
 * re-verifies, across every retailer combined — same worst-case-bounding
 * reasoning as MAX_WATCH_PAGES_PER_TICK. Each verification is one product-
 * page re-fetch plus a full persist (resolveMerchantId/persistListing/
 * insertPriceHistory) plus one AI Deal Judge call plus deal-row writes
 * (refreshDealFacts/promoteVerifiedCandidateToActive-or-reject/
 * patchDealReason, possibly social-queue writes on promotion) —
 * src/deals/verify-website-candidate.ts — audited at roughly the same
 * ~14-subrequest worst case per candidate as the watcher's own expensive
 * evaluations (see src/watcher/expensive-evaluation-budget.ts's own doc).
 *
 * Subrequest-exhaustion hardening follow-up: reduced from 3 to 2. This pass
 * runs immediately AFTER runDueDealWatchPages() in the SAME scheduled
 * invocation (cloudflare-scheduled-handler.ts) — production hit
 * Cloudflare's "Too many subrequests" limit from the watcher pass ALONE, so
 * this pass' own worst case must be small enough to still leave headroom
 * for runDueSources()/monitoring/social afterward, on top of whatever the
 * watcher pass already spent. 2 candidates x ~14 subrequests (~28) is a
 * deliberate, audited reduction, not a guess — see this task's own
 * subrequest-cost table for the full breakdown.
 */
export const MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK = 2;

/**
 * Conservative wall-clock work BUDGET (ms) for the website deal
 * verification scheduler pass — the AUTHORITATIVE stop condition, checked
 * before starting every new candidate's verification within one
 * invocation, same posture as WATCHER_WORK_BUDGET_MS above. A verification
 * already in flight always finishes on its own terms (bounded by the
 * product-page fetch's own timeout plus one bounded DeepSeek Deal Judge
 * call, src/ai/deal-judge/config.ts's DEEPSEEK_JUDGE_TIMEOUT_MS=20s) — this
 * budget only ever decides whether to START the next candidate's
 * verification.
 */
export const WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS = 40_000;

/**
 * Sources whose single run is sized to fill (nearly) the whole Workers Free request envelope
 * (src/lib/observability/request-meter.ts FREE_PLAN_ENVELOPE) and therefore must not share a cron
 * invocation with the watcher/verification/social passes. When one of these is due, the tick is a
 * DEDICATED tick: it runs only that source (the other passes run on the next minute's tick, which
 * fires every minute anyway). Which source slug it is carries no deal/keyword logic — the scheduler
 * simply runs whatever the source's own configuration says.
 */
export const DEDICATED_INVOCATION_SOURCE_SLUGS: readonly string[] = ["shopee-my"];
