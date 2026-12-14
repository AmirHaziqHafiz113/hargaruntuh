/**
 * Scheduler pass for Price & Market Intelligence: refreshes persisted retailer observations for ONE product per run.
 * Ordinary scheduled work inside the existing cron — no second scheduler — and deliberately kept OUT of the Shopee
 * acquisition invocation (which has no spare requests). Retention and the DB-only backfill are NOT part of this pass:
 * they have their own slot (run-intelligence-maintenance.ts) so one invocation never stacks them on a live refresh.
 *
 * Metered and fail-closed on the Workers Free envelope:
 *   - it only runs when the whole-invocation ScheduledInvocationBudget can reserve its worst case, AND the real
 *     request meter (when present) still has that much headroom under the 42 envelope;
 *   - its own acquisition is bounded by REFRESH.JOB_REQUEST_LIMIT hops on top of a handful of DB reads/writes;
 *   - it runs on one tick in REFRESH.MINUTE_MODULUS (offset away from the discovery planner's minutes). The handler
 *     (tick-policy.ts) makes that tick a BACKGROUND tick: the watcher family does not share the invocation, so the
 *     shared budget is guaranteed to have room for the job's reservation.
 * The measured request count is logged; it never throws.
 */

import "server-only";

import { REFRESH } from "@/intelligence/config";
import { classifyJobOutcome, runMarketIntelligenceJob, type RefreshJobResult } from "@/intelligence/refresh-job";
import { getRequestMeter, FREE_PLAN_ENVELOPE } from "@/lib/observability/request-meter";

import type { ScheduledInvocationBudget } from "./scheduled-invocation-budget";

export type MarketIntelligencePassResult =
  | { status: "skipped"; reason: "disabled" | "not_this_tick" | "budget" | "envelope" }
  | { status: "done"; job: RefreshJobResult; requests: number | null }
  | { status: "error" };

export function isMarketIntelligenceDisabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKET_INTELLIGENCE_DISABLED === "true";
}

export async function runMarketIntelligence(
  now: Date,
  budget: ScheduledInvocationBudget,
  deps: { job?: typeof runMarketIntelligenceJob; env?: Record<string, string | undefined> } = {}
): Promise<MarketIntelligencePassResult> {
  if (isMarketIntelligenceDisabled(deps.env)) {
    return { status: "skipped", reason: "disabled" };
  }

  if (now.getUTCMinutes() % REFRESH.MINUTE_MODULUS !== REFRESH.MINUTE_OFFSET) {
    return { status: "skipped", reason: "not_this_tick" };
  }

  const meter = getRequestMeter();

  if (meter && meter.count + REFRESH.JOB_RESERVED_COST > Math.min(meter.limit, FREE_PLAN_ENVELOPE)) {
    return { status: "skipped", reason: "envelope" };
  }

  if (!budget.reserve(REFRESH.JOB_RESERVED_COST)) {
    return { status: "skipped", reason: "budget" };
  }

  const before = meter?.count ?? null;

  try {
    const job = await (deps.job ?? runMarketIntelligenceJob)({ now });
    const requests = meter && before !== null ? meter.count - before : null;

    console.log(`[intelligence] job=${job.status}${"reason" in job ? `(${job.reason})` : ""} outcome=${classifyJobOutcome(job)} requests=${requests ?? "unmetered"}`);

    return { status: "done", job, requests };
  } catch (error) {
    console.error("[scheduler] market intelligence pass threw unexpectedly:", error instanceof Error ? error.message : "unknown error");

    return { status: "error" };
  }
}
