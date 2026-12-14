/**
 * Phase observability for the scheduled invocation (`wrangler tail`).
 *
 *   [cron-phase] name=recovery elapsedMs=41 requests=1 outcome=ok
 *
 * `requests` is the delta of the per-invocation request meter (the same canonical count the 42 envelope enforces),
 * so it says exactly where external requests go. `elapsedMs` is WALL-CLOCK. On Workers the clock only advances
 * across I/O (Date.now() is frozen during pure JavaScript execution), so it measures network waiting, NOT CPU:
 * a phase that burns CPU shows up as a high `requests` count and/or a large response, not as a high elapsedMs.
 * Treat the two numbers together; do not read elapsedMs as CPU.
 *
 * Logs carry only the phase name, numbers and a fixed outcome word — never an error message, URL or secret.
 */

import "server-only";

import { getRequestMeter } from "@/lib/observability/request-meter";

import { HARD_REQUEST_CEILING, SKIPPED_REQUEST_HEADROOM } from "./request-headroom";

export type CronPhaseOutcome = "ok" | "error" | typeof SKIPPED_REQUEST_HEADROOM;

function formatPhaseLine(name: string, elapsedMs: number, requests: number | null, outcome: CronPhaseOutcome): string {
  return `[cron-phase] name=${name} elapsedMs=${elapsedMs} requests=${requests ?? "unmetered"} outcome=${outcome}`;
}

/** Logs a phase that was deliberately NOT started because the real request count left no safe headroom. */
export function logPhaseSkippedForHeadroom(name: string): void {
  console.log(formatPhaseLine(name, 0, 0, SKIPPED_REQUEST_HEADROOM));
}

/**
 * Runs `fn`, logs one `[cron-phase]` line when it settles (also when it throws, then rethrows unchanged).
 * `classify` lets a phase that returned normally report a different outcome (e.g. it stopped early for headroom).
 */
export async function runCronPhase<T>(name: string, fn: () => Promise<T>, classify?: (value: T) => CronPhaseOutcome): Promise<T> {
  const meter = getRequestMeter();
  const startedAt = Date.now();
  const requestsBefore = meter?.count ?? null;
  const requestsDelta = () => (meter && requestsBefore !== null ? meter.count - requestsBefore : null);

  try {
    const value = await fn();

    console.log(formatPhaseLine(name, Date.now() - startedAt, requestsDelta(), classify ? classify(value) : "ok"));

    return value;
  } catch (error) {
    console.log(formatPhaseLine(name, Date.now() - startedAt, requestsDelta(), "error"));

    throw error;
  }
}

/**
 * One compact end-of-tick line. It reports BOTH counters under unmistakable names and says outright whether the actual
 * hard envelope was respected:
 *   reservedBudget  = sum of stage reservations (estimates; NOT traffic)
 *   actualRequests  = real metered outbound requests (what Cloudflare counts)
 */
export function formatCronTickLine(input: {
  kind: "dedicated" | "foreground" | "background";
  workload: string | null;
  skipped: readonly string[];
  elapsedMs: number;
  /** Real metered request count (null = unmetered). */
  requests: number | null;
  /** Sum of reservations made on the shared ScheduledInvocationBudget (null when the tick has none, e.g. dedicated). */
  reservedBudget?: number | null;
}): string {
  const actual = input.requests;
  const remaining = actual === null ? "n/a" : Math.max(0, HARD_REQUEST_CEILING - actual);
  const within = actual === null ? "unknown" : String(actual <= HARD_REQUEST_CEILING);

  return (
    `[cron-phase] name=tick kind=${input.kind} workload=${input.workload ?? "none"} ` +
    `skipped=${input.skipped.length > 0 ? input.skipped.join(",") : "none"} elapsedMs=${input.elapsedMs} requests=${actual ?? "unmetered"} ` +
    `actualRequests=${actual ?? "unmetered"} reservedBudget=${input.reservedBudget ?? "n/a"} hardLimit=${HARD_REQUEST_CEILING} ` +
    `actualRemaining=${remaining} withinHardLimit=${within}`
  );
}
