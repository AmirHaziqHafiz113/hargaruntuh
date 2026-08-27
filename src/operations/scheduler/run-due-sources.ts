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
import { supabaseAdmin } from "@/lib/supabase-admin";

import { processWithAttemptCap } from "./attempt-cap";
import { claimSourceSchedule } from "./claim";
import { CANDIDATE_FETCH_LIMIT, MAX_SOURCES_PER_INVOCATION } from "./config";
import { isSourceDueToRun } from "./due";
import { interpretRunResultForScheduler } from "./interpret-run-result";
import { calculateNextRunAt } from "./next-run";
import type { RunDueSourcesResult, SchedulerSourceResult, SchedulerSummary } from "./types";

interface CandidateSourceRow {
  id: string;
  slug: string;
  name: string;
  is_active: boolean;
  schedule_enabled: boolean;
  schedule_interval_minutes: number | null;
  next_run_at: string | null;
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
 */
async function loadCandidateSources(now: Date): Promise<CandidateSourceRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, slug, name, is_active, schedule_enabled, schedule_interval_minutes, next_run_at")
      .eq("is_active", true)
      .eq("schedule_enabled", true)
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

async function processCandidate(source: CandidateSourceRow, now: Date): Promise<SchedulerSourceResult> {
  const base = { sourceId: source.id, sourceSlug: source.slug, sourceName: source.name };

  const eligible = isSourceDueToRun(
    {
      isActive: source.is_active,
      slug: source.slug,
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
    const runResult = await runRegisteredSource(source.id);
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
export async function runDueSources(now: Date = new Date()): Promise<RunDueSourcesResult> {
  const candidates = await loadCandidateSources(now);

  if (candidates === null) {
    return { status: "error" };
  }

  const results = await processWithAttemptCap(
    candidates,
    (source) => processCandidate(source, now),
    (result) => result.outcome !== "not_due",
    MAX_SOURCES_PER_INVOCATION
  );

  return { status: "ok", summary: summarize(results, results.length) };
}
