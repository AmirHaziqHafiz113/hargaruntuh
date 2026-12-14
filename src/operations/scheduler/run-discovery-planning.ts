/**
 * Scheduler pass that plans the NEXT Shopee discovery target (src/discovery/planner.ts).
 *
 * Why here and not in the Shopee run: the scheduled Apify acquisition already uses most of the 42-request Free
 * envelope. Strategic selection (reading history, ranking, one DeepSeek call, one insert) is done by an
 * ordinary tick that has headroom, and the acquisition only READS the stored result.
 *
 * Cheap by construction: it examines the schedule on one tick in PLANNER_MINUTE_MODULUS (the check itself is a
 * single read), is gated by the whole-invocation ScheduledInvocationBudget, and never throws.
 */

import "server-only";

import { isDeepSeekConfigured } from "@/ai/deepseek/config";
import { PLANNER_MINUTE_MODULUS, PLANNER_RESERVED_COST } from "@/discovery/config";
import { planNextDiscoveryTarget, type PlanResult, type PlannerDeps } from "@/discovery/planner";
import { isDiscoveryEngineDisabled } from "@/discovery/run-integration";
import { getRequestMeter } from "@/lib/observability/request-meter";

import type { ScheduledInvocationBudget } from "./scheduled-invocation-budget";

export type DiscoveryPlanningPassResult =
  | { status: "skipped"; reason: "disabled" | "not_this_tick" | "budget" }
  | { status: "done"; plan: PlanResult }
  | { status: "error" };

/** Requests the AI call may need (one call plus its single retry) must still fit in the invocation's meter. */
const AI_REQUEST_ALLOWANCE = 2;

export async function runDiscoveryPlanning(
  now: Date,
  budget: ScheduledInvocationBudget,
  deps: { plan?: (now: Date, deps: PlannerDeps) => Promise<PlanResult>; env?: Record<string, string | undefined> } = {}
): Promise<DiscoveryPlanningPassResult> {
  if (isDiscoveryEngineDisabled(deps.env)) {
    return { status: "skipped", reason: "disabled" };
  }

  if (now.getUTCMinutes() % PLANNER_MINUTE_MODULUS !== 0) {
    return { status: "skipped", reason: "not_this_tick" };
  }

  if (!budget.reserve(PLANNER_RESERVED_COST)) {
    return { status: "skipped", reason: "budget" };
  }

  try {
    const meter = getRequestMeter();
    const plan = await (deps.plan ?? planNextDiscoveryTarget)(now, {
      // AI only when DeepSeek is configured and this invocation's meter still has room for the call after the
      // planner's own reads. Otherwise the deterministic leader is used — the plan always proceeds.
      canUseAi: () => isDeepSeekConfigured() && (meter === null || meter.count + AI_REQUEST_ALLOWANCE + 4 <= meter.limit),
    });

    return { status: "done", plan };
  } catch (error) {
    console.error("[scheduler] discovery planning pass threw unexpectedly:", error instanceof Error ? error.message : "unknown error");

    return { status: "error" };
  }
}
