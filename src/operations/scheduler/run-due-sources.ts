/**
 * The scheduled-import orchestration service — the one function a future
 * Cloudflare Cron Trigger (or, today, the development-only
 * POST /api/dev/run-scheduler route) calls.
 *
 *   find due sources -> claim each one's schedule -> runRegisteredSource()
 *   -> typed per-source outcome -> aggregate summary
 *
 * Deliberately does NOT import React, requireAdmin(), browser cookies, or
 * FormData — callable from any server context. It does NOT implement a
 * second ingestion path: every actual import goes through the exact same
 * runRegisteredSource() (src/operations/imports/run-source.ts) that
 * "Run Now" and "Retry" already use on /admin/sources and /admin/imports,
 * so it automatically inherits the overlap guard (migration 0007),
 * heartbeat, cooperative cancellation, stale-run recovery, and deal
 * evaluation — none of that is reimplemented here.
 *
 * WEBSITE (`source_type = 'web-crawl'`) RETAILERS ARE NEVER SELECTED HERE —
 * this is the legacy catalogue-wide collector's recurring trigger, and it is
 * deliberately excluded twice over: loadCandidateSources' own
 * `.neq("source_type", "web-crawl")` filter, and isSourceDueToRun's explicit
 * sourceType check (due.ts). A website retailer's ONLY automatic acquisition
 * path is scanRetailerForDeals (AI Scout) -> registered deal-hub watch
 * targets -> runDueDealWatchPages/runDueWebsiteDealVerifications
 * (src/operations/scheduler/run-due-deal-watch-pages.ts and
 * run-due-website-deal-verifications.ts), both already called BEFORE this
 * function in the Cloudflare scheduled handler
 * (cloudflare-scheduled-handler.ts). The old collector this function still
 * drives remains reachable ONLY via an explicit admin action — "Advanced ->
 * Manual Collect Products" -> a queued `import_runs` row ->
 * runQueuedManualCollections() (run-queued-manual-collections.ts) — never
 * automatically, and never through this recurring path, even for an
 * existing production row that still has `schedule_enabled = true` left
 * over from before this architecture change.
 *
 * Ordering is the load-bearing part of this module: for each due source,
 * the schedule is claimed (next_run_at advanced) BEFORE runRegisteredSource()
 * is ever called. That means a busy, failed, or cancelled outcome can never
 * roll `next_run_at` backward or cause the same scheduled occurrence to be
 * re-attempted on the next tick — the next occurrence was already committed
 * up front. Retry/backoff policy for failed sources is a deliberately
 * separate, not-yet-built concern (see the task's own scope notes).
 *
 * Processes claimed sources SEQUENTIALLY, not concurrently — simpler error
 * isolation, and avoids launching several marketplace imports against
 * external APIs (with their own rate limits) simultaneously from one
 * Cloudflare Worker invocation. Each source's failure is caught
 * independently (via runRegisteredSource()'s own typed result, plus a
 * defensive try/catch here) so one bad adapter can never prevent the next
 * due source from being attempted.
 *
 * The candidate query fetches a bounded window of CANDIDATE_FETCH_LIMIT rows
 * (config.ts) — wider than MAX_SOURCES_PER_INVOCATION — and
 * processWithAttemptCap (attempt-cap.ts) walks that window, skipping
 * not-actually-due candidates for free and stopping only once
 * MAX_SOURCES_PER_INVOCATION candidates have actually been attempted. This
 * is what prevents a run of unregistered/environment-blocked due rows at
 * the front of the queue from starving a runnable source further back —
 * see attempt-cap.ts's own doc for the full explanation.
 */

import "server-only";

import { runRegisteredSource } from "@/operations/imports/run-source";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { processWithAttemptCap } from "./attempt-cap";
import { claimSourceSchedule } from "./claim";
import { recoverStaleDedicatedRuns } from "./recover-stale-dedicated-run";
import { CANDIDATE_FETCH_LIMIT, DEDICATED_INVOCATION_SOURCE_SLUGS, MAX_SOURCES_PER_INVOCATION } from "./config";
import { isSourceDueToRun } from "./due";
import { interpretRunResultForScheduler } from "./interpret-run-result";
import { calculateNextRunAt } from "./next-run";
import {
  createScheduledInvocationBudget,
  RUN_DUE_SOURCE_RESERVED_COST,
  type ScheduledInvocationBudget,
} from "./scheduled-invocation-budget";
import type { RunDueSourcesResult, SchedulerSourceResult, SchedulerSummary } from "./types";

export interface CandidateSourceRow {
  id: string;
  slug: string;
  name: string;
  source_type: string;
  is_active: boolean;
  schedule_enabled: boolean;
  schedule_interval_minutes: number | null;
  next_run_at: string | null;
  /** Selected with the candidate so the run need not re-read the row (a request saved on the tight Shopee envelope). */
  configuration?: unknown;
  marketplace_id?: string | null;
}

/**
 * Narrows in SQL to what is cheap and unambiguous there (active,
 * schedule-enabled, actually due, ordered most-overdue-first, capped at
 * CANDIDATE_FETCH_LIMIT — deliberately WIDER than MAX_SOURCES_PER_INVOCATION,
 * see that constant's doc in config.ts) and leaves the rest — interval
 * validity and registry/environment runnability — to isSourceDueToRun's
 * single authoritative check below. That means every "is this due" decision
 * is made in exactly one place in code, even though this query also filters
 * on two of the same fields for efficiency (matches the partial index added
 * by supabase/migrations/0010_source_scheduling.sql). The actual per-run
 * execution cap is enforced separately, by processWithAttemptCap in
 * runDueSources below — NOT by this query's limit.
 *
 * The `.neq("source_type", WEB_CRAWL_SOURCE_TYPE)` filter is the FIRST of
 * two independent web-crawl exclusions (the second is isSourceDueToRun's own
 * explicit sourceType check, below) — website retailers' only automatic
 * acquisition path is the AI Scout + deal watcher, never this recurring
 * catalogue-wide collector, REGARDLESS of what `schedule_enabled` says on an
 * existing row (see due.ts's module doc). Filtering here also means a
 * web-crawl row never even occupies a slot in the bounded
 * CANDIDATE_FETCH_LIMIT window in the first place.
 */
export async function loadCandidateSources(now: Date): Promise<CandidateSourceRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, slug, name, source_type, is_active, schedule_enabled, schedule_interval_minutes, next_run_at, configuration, marketplace_id")
      .eq("is_active", true)
      .eq("schedule_enabled", true)
      .neq("source_type", WEB_CRAWL_SOURCE_TYPE)
      .lte("next_run_at", now.toISOString())
      .order("next_run_at", { ascending: true })
      .limit(CANDIDATE_FETCH_LIMIT);

    if (error) {
      console.error("[scheduler] candidate source query failed:", error.message);

      return null;
    }

    return (data ?? []) as unknown as CandidateSourceRow[];
  } catch (error) {
    console.error("[scheduler] candidate source query threw:", error);

    return null;
  }
}

async function processCandidate(
  source: CandidateSourceRow,
  now: Date,
  scheduledBudget: ScheduledInvocationBudget,
  inFlightKnownIdle = false
): Promise<SchedulerSourceResult> {
  const base = { sourceId: source.id, sourceSlug: source.slug, sourceName: source.name };

  const eligible = isSourceDueToRun(
    {
      isActive: source.is_active,
      slug: source.slug,
      sourceType: source.source_type,
      scheduleEnabled: source.schedule_enabled,
      scheduleIntervalMinutes: source.schedule_interval_minutes,
      nextRunAt: source.next_run_at,
    },
    now
  );

  if (!eligible) {
    return { ...base, outcome: "not_due", importRunId: null };
  }

  // isSourceDueToRun already confirmed these are non-null and valid.
  const nextRun = calculateNextRunAt(source.next_run_at as string, source.schedule_interval_minutes as number, now);

  if (!nextRun.ok) {
    return { ...base, outcome: "not_due", importRunId: null };
  }

  // Whole-invocation subrequest budget (subrequest-exhaustion hardening,
  // whole-invocation follow-up) — checked BEFORE claiming, deliberately: the
  // schedule (next_run_at) is only ever advanced once a source's run
  // actually starts, so a budget-caused skip here leaves this source's due
  // status completely untouched — it stays due and is reconsidered on the
  // very next tick, "defer safely using existing semantics" (reused as
  // "not_due" rather than a new outcome — from the schedule's own point of
  // view a budget-deferred source and a not-yet-due one are identical:
  // examined, never started, next_run_at unchanged). runIngestion()'s own
  // real fan-out (a marketplace catalog sync) is not further bounded here —
  // out of scope, unchanged ingestion semantics — this only gates whether a
  // NEW source run starts on a tick that clearly cannot afford even its
  // minimum viable cost.
  if (!scheduledBudget.canReserve(RUN_DUE_SOURCE_RESERVED_COST)) {
    return { ...base, outcome: "not_due", importRunId: null };
  }

  scheduledBudget.reserve(RUN_DUE_SOURCE_RESERVED_COST);

  const claimOutcome = await claimSourceSchedule({
    sourceId: source.id,
    expectedNextRunAt: source.next_run_at as string,
    expectedScheduleIntervalMinutes: source.schedule_interval_minutes as number,
    newNextRunAt: nextRun.nextRunAt,
    claimedAtIso: now.toISOString(),
  });

  if (claimOutcome === "lost") {
    return { ...base, outcome: "claim_lost", importRunId: null };
  }

  if (claimOutcome === "error") {
    return { ...base, outcome: "claim_error", importRunId: null };
  }

  // Claimed — the schedule is already advanced from here on, regardless of
  // what runRegisteredSource() reports below.
  try {
    const runResult = await runRegisteredSource(source.id, {
      trigger: "scheduled",
      ...(inFlightKnownIdle ? { skipInFlightPrecheck: true } : {}),
      ...(source.configuration !== undefined && source.marketplace_id !== undefined
        ? { knownSource: { id: source.id, slug: source.slug, name: source.name, is_active: source.is_active, source_type: source.source_type, configuration: source.configuration, marketplace_id: source.marketplace_id } }
        : {}),
    });
    const interpreted = interpretRunResultForScheduler(runResult);

    return { ...base, outcome: interpreted.outcome, importRunId: interpreted.importRunId };
  } catch (error) {
    // runRegisteredSource() is documented to never throw — defensive
    // backstop only, mirroring the same defensive catch already in
    // src/operations/imports/run-source.ts around runIngestion().
    console.error("[scheduler] runRegisteredSource threw unexpectedly:", error);

    return { ...base, outcome: "run_error", importRunId: null };
  }
}

function summarize(results: SchedulerSourceResult[], checked: number): SchedulerSummary {
  const summary: SchedulerSummary = {
    checked,
    due: 0,
    claimed: 0,
    started: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    busy: 0,
    notRunnable: 0,
    errors: 0,
    results,
  };

  for (const result of results) {
    switch (result.outcome) {
      case "not_due":
        break;
      case "claim_lost":
        summary.due += 1;
        break;
      case "claim_error":
        summary.due += 1;
        summary.errors += 1;
        break;
      case "busy":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.busy += 1;
        break;
      case "succeeded":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.succeeded += 1;
        break;
      case "failed":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.failed += 1;
        break;
      case "cancelled":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.cancelled += 1;
        break;
      case "not_runnable":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.notRunnable += 1;
        break;
      case "run_error":
        summary.due += 1;
        summary.claimed += 1;
        summary.started += 1;
        summary.errors += 1;
        break;
      default: {
        const exhaustive: never = result.outcome;

        throw new Error(`Unhandled scheduler outcome: ${String(exhaustive)}`);
      }
    }
  }

  return summary;
}

/**
 * Sequential by design — see the module doc above. Never throws: every
 * failure mode (candidate query, claim, the run itself) is caught and
 * surfaced as a typed per-source outcome or an overall "error" result.
 *
 * The candidate window (CANDIDATE_FETCH_LIMIT rows) can be wider than
 * MAX_SOURCES_PER_INVOCATION; processWithAttemptCap is what actually
 * enforces the execution cap, by skipping "not_due" candidates for free and
 * stopping once MAX_SOURCES_PER_INVOCATION candidates have actually been
 * attempted (claimed, or a claim was tried) — see attempt-cap.ts.
 */
export async function runDueSources(
  now: Date = new Date(),
  /**
   * Whole-invocation subrequest budget (subrequest-exhaustion hardening,
   * whole-invocation follow-up) — shared with every OTHER scheduled-work
   * subsystem this SAME cron invocation runs; see cloudflare-scheduled-
   * handler.ts's own doc. Defaults to a fresh, unshared instance so every
   * OTHER existing caller/test (including the dev-only manual-trigger
   * route) keeps its current behavior unchanged.
   */
  scheduledBudget: ScheduledInvocationBudget = createScheduledInvocationBudget(),
  /** Candidates already loaded by the caller (the handler loads them once, before choosing the tick type) — saves the second identical query. */
  preloadedCandidates?: CandidateSourceRow[]
): Promise<RunDueSourcesResult> {
  const candidates = preloadedCandidates ?? (await loadCandidateSources(now));

  if (candidates === null) {
    return { status: "error" };
  }

  const results = await processWithAttemptCap(
    candidates,
    (source) => processCandidate(source, now, scheduledBudget),
    (result) => result.outcome !== "not_due",
    MAX_SOURCES_PER_INVOCATION
  );

  return { status: "ok", summary: summarize(results, results.length) };
}

/**
 * The first candidate that is actually due AND belongs to DEDICATED_INVOCATION_SOURCE_SLUGS (config.ts), or
 * null. Uses the same isSourceDueToRun() decision as processCandidate — no second notion of "due".
 */
export function findDueDedicatedSource(candidates: CandidateSourceRow[], now: Date): CandidateSourceRow | null {
  for (const source of candidates) {
    if (!DEDICATED_INVOCATION_SOURCE_SLUGS.includes(source.slug)) {
      continue;
    }

    const due = isSourceDueToRun(
      {
        isActive: source.is_active,
        slug: source.slug,
        sourceType: source.source_type,
        scheduleEnabled: source.schedule_enabled,
        scheduleIntervalMinutes: source.schedule_interval_minutes,
        nextRunAt: source.next_run_at,
      },
      now
    );

    if (due) {
      return source;
    }
  }

  return null;
}

/**
 * Runs exactly one dedicated source through the SAME claim -> runRegisteredSource path as every other
 * scheduled source (claim advances next_run_at BEFORE the run, so a busy/failed/cancelled outcome is never
 * re-attempted before the next scheduled slot). Never throws.
 */
export async function runDedicatedSource(source: CandidateSourceRow, now: Date): Promise<RunDueSourcesResult> {
  // Clear a genuinely stale in-flight run BEFORE the claim/busy decision. Recovery never starts a run or
  // touches next_run_at — the claim below still decides whether this occurrence runs.
  const recovery = await recoverStaleDedicatedRuns(source, now);

  const result = await processCandidate(source, now, createScheduledInvocationBudget(), recovery.idle);

  return { status: "ok", summary: summarize([result], 1) };
}
