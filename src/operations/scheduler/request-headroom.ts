/**
 * Hard request ceiling for scheduled invocations, enforced from the REAL request meter.
 *
 * Two counters exist and they are NOT the same thing:
 *   - `ScheduledInvocationBudget.used` (scheduledSubrequestBudgetUsed / reservedBudget) is a sum of RESERVATIONS: audited
 *     worst-case estimates a stage books before it starts. Passes that book nothing (product fallback, the idle reads
 *     of every pass, health, usage flush, anything an adapter does inside a booked unit) are invisible to it, so it
 *     can read 15 while the invocation has really made 43 requests.
 *   - `getRequestMeter().count` (actualRequests) counts every outbound request through `meteredFetch`. It is the only
 *     source of truth for the Cloudflare Free subrequest limit.
 *
 * Enforcement therefore uses the meter:
 *   HARD_REQUEST_CEILING   42  never exceeded: the standard tick arms the meter, which REFUSES the 43rd request
 *                              (SubrequestBudgetExceededError, nothing is sent) as a last-resort backstop.
 *   PREFERRED_STOP         40  where a normal tick is expected to end.
 *   TAIL_RESERVE            6  capacity kept free for what still has to happen after optional work:
 *                              scheduler health (2 requests) + usage flush (1) + the verification pass's idle read (1)
 *                              + 2 of margin = 6. Optional work may only fill the invocation up to 42 - 6 = 36, so a
 *                              normal tick finishes at ~40 and even a worst-case tail cannot cross 42.
 * Admission is checked BEFORE a unit of work starts (never mid-write): an in-flight DB write is never interrupted.
 *
 * Outside a meter scope (unit tests of single passes) there is nothing to measure and everything is admitted.
 */

import "server-only";

import { FREE_PLAN_ENVELOPE, getRequestMeter } from "@/lib/observability/request-meter";

export const HARD_REQUEST_CEILING = FREE_PLAN_ENVELOPE;
export const PREFERRED_STOP = 40;
export const TAIL_RESERVE = 6;

/** Real outbound requests made so far in this invocation, or null when unmetered. */
export function actualRequests(): number | null {
  return getRequestMeter()?.count ?? null;
}

/** The most requests optional work may bring the invocation to. */
export function optionalCeiling(): number {
  return HARD_REQUEST_CEILING - TAIL_RESERVE;
}

/**
 * True iff `cost` more requests still leave `reserveAfter` free under the hard ceiling, judged on the REAL count.
 * Pure check — nothing is spent. Defaults to protecting the tail.
 */
export function hasRequestHeadroom(cost: number, reserveAfter: number = TAIL_RESERVE): boolean {
  const used = actualRequests();

  return used === null || used + cost + reserveAfter <= HARD_REQUEST_CEILING;
}

/** `[cron-phase]` outcome word for a phase that was not started (or cut short) for lack of real request headroom. */
export const SKIPPED_REQUEST_HEADROOM = "skipped_request_headroom";
