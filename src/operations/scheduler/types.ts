/**
 * Shared contracts for the scheduler service
 * (src/operations/scheduler/run-due-sources.ts). Pure types only — no
 * database, no network. Safe to import from a dev-only route, a test file,
 * or a future Cloudflare scheduled handler.
 */

/**
 * What happened to one candidate source during a single scheduler
 * invocation.
 *
 *   - "not_due"       — examined but not actually due (redundant safety net;
 *                        the candidate query itself already filters most of
 *                        this, see loadCandidateSources).
 *   - "claim_lost"     — was due, but another concurrent scheduler
 *                        invocation claimed this occurrence first. Not an
 *                        error: exactly the race migration 0010's claim
 *                        exists to resolve. See src/operations/scheduler/claim.ts.
 *   - "claim_error"    — the claim update itself failed (DB error). The
 *                        schedule was NOT advanced.
 *   - "busy"           — claimed successfully (schedule already advanced),
 *                        but runRegisteredSource() found an in-flight run
 *                        for this source and skipped it. Migration 0007
 *                        remains the authoritative guard; this is just its
 *                        typed result surfacing here.
 *   - "succeeded" | "failed" | "cancelled" — claimed, and the import ran to
 *                        one of these terminal statuses. The schedule was
 *                        already advanced at claim time regardless of which
 *                        of these three it turned out to be — see the
 *                        module doc on run-due-sources.ts.
 *   - "not_runnable"   — claimed, but runRegisteredSource() rejected it for
 *                        a reason other than "busy" (e.g. deactivated
 *                        between the due-check and the run). Should be rare;
 *                        kept distinct from "busy" rather than folded into
 *                        it.
 *   - "run_error"      — runRegisteredSource() threw unexpectedly. Defensive
 *                        only; it is documented to never throw.
 */
export type SchedulerSourceOutcome =
  | "not_due"
  | "claim_lost"
  | "claim_error"
  | "busy"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "not_runnable"
  | "run_error";

/** Never includes `data_sources.configuration` — same rule as /admin/sources (src/lib/admin/imports/sources.ts). */
export interface SchedulerSourceResult {
  sourceId: string;
  sourceSlug: string;
  sourceName: string;
  outcome: SchedulerSourceOutcome;
  /** Set only when an import_runs row exists for this attempt (a fresh run, or the run already in flight for "busy"). */
  importRunId: string | null;
}

/**
 * Aggregate counts across one scheduler invocation, safe to log verbatim
 * (see src/operations/scheduler/log-summary.ts) — never source configuration,
 * credentials, or raw adapter errors.
 */
export interface SchedulerSummary {
  /** Candidate sources loaded from the due-source query, before per-source eligibility re-checks. */
  checked: number;
  /** Of `checked`, how many passed the full due-eligibility check (src/operations/scheduler/due.ts). */
  due: number;
  /** Of `due`, how many this invocation actually claimed (excludes claim_lost/claim_error). */
  claimed: number;
  /** Of `claimed`, how many actually reached runRegisteredSource() (excludes claim_error, which never gets that far). */
  started: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  busy: number;
  notRunnable: number;
  /** claim_error + run_error combined. */
  errors: number;
  results: SchedulerSourceResult[];
}

export type RunDueSourcesResult = { status: "ok"; summary: SchedulerSummary } | { status: "error" };
