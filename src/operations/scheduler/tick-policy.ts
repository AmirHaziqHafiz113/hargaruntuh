/**
 * Deterministic background-workload policy for the every-minute cron.
 *
 * A normal minute should be nearly free. The substantial optional jobs are therefore given fixed, DISJOINT minute
 * slots, and a tick may run AT MOST ONE of them:
 *
 *   priority  workload                  slot (UTC minute)           cost class
 *   1         discovery-planner         minute % 10 == 0            1 read when already planned; DeepSeek only if a plan is needed
 *   2         market-intelligence       minute % 30 == 7            one bounded product refresh (<= 16 requests)
 *   3         intelligence-maintenance  minute == 17 (see hours)    DB only: retention (03h) / backfill (every 6th hour)
 *   4         shopee-refresh-enqueue    minute % 15 == 11           DB only; scans listings/deals/clicks
 *
 * Disjoint slots mean a collision cannot normally happen; the priority order is still applied (first match wins) so
 * that changing a slot can never silently stack two heavy jobs in one invocation. A lower-priority job whose slot is
 * taken simply waits for its next slot.
 *
 * The Shopee daily acquisition is NOT part of this table: it is handled before any of this (dedicated invocation,
 * see cloudflare-scheduled-handler.ts) and nothing here can run in the same invocation.
 *
 * Pure and clock-injected: no I/O, no randomness. The only state read is the process environment kill switches.
 */

import { PLANNER_MINUTE_MODULUS } from "@/discovery/config";
import { REFRESH } from "@/intelligence/config";

export type BackgroundWorkload = "discovery-planner" | "market-intelligence" | "intelligence-maintenance" | "shopee-refresh-enqueue";

export const MAINTENANCE_MINUTE = 17;
export const SHOPEE_REFRESH_ENQUEUE_MINUTE_MODULUS = 15;
export const SHOPEE_REFRESH_ENQUEUE_MINUTE_OFFSET = 11;
/** UTC hour of the daily observation retention sweep. */
export const RETENTION_HOUR_UTC = 3;
/** The historical-evidence backfill runs when `hour % BACKFILL_HOUR_MODULUS == BACKFILL_HOUR_OFFSET`. */
export const BACKFILL_HOUR_MODULUS = 6;
export const BACKFILL_HOUR_OFFSET = 1;

type Env = Record<string, string | undefined>;

/** Which maintenance sub-jobs are due in this hour (both false = nothing to do, the tick stays a no-op). */
export function dueMaintenanceTasks(now: Date): { retention: boolean; backfill: boolean } {
  const hour = now.getUTCHours();

  return { retention: hour === RETENTION_HOUR_UTC, backfill: hour % BACKFILL_HOUR_MODULUS === BACKFILL_HOUR_OFFSET };
}

export interface WorkloadSlot {
  workload: BackgroundWorkload;
  due: (now: Date, env: Env) => boolean;
}

/** In PRIORITY ORDER: the first due slot wins the tick. */
export const WORKLOAD_SLOTS: readonly WorkloadSlot[] = [
  {
    workload: "discovery-planner",
    due: (now, env) => env.DISCOVERY_ENGINE_DISABLED !== "true" && now.getUTCMinutes() % PLANNER_MINUTE_MODULUS === 0,
  },
  {
    workload: "market-intelligence",
    due: (now, env) => env.MARKET_INTELLIGENCE_DISABLED !== "true" && now.getUTCMinutes() % REFRESH.MINUTE_MODULUS === REFRESH.MINUTE_OFFSET,
  },
  {
    workload: "intelligence-maintenance",
    due: (now, env) => {
      if (env.MARKET_INTELLIGENCE_DISABLED === "true" || now.getUTCMinutes() !== MAINTENANCE_MINUTE) return false;

      const tasks = dueMaintenanceTasks(now);

      return tasks.retention || tasks.backfill;
    },
  },
  {
    workload: "shopee-refresh-enqueue",
    due: (now) => now.getUTCMinutes() % SHOPEE_REFRESH_ENQUEUE_MINUTE_MODULUS === SHOPEE_REFRESH_ENQUEUE_MINUTE_OFFSET,
  },
];

/** The single background workload for this minute, or null for an ordinary (cheap) tick. Cheap: a few integer comparisons. */
export function selectBackgroundWorkload(now: Date, env: Env = process.env, slots: readonly WorkloadSlot[] = WORKLOAD_SLOTS): BackgroundWorkload | null {
  for (const slot of slots) {
    if (slot.due(now, env)) {
      return slot.workload;
    }
  }

  return null;
}

/** Every workload whose slot is due this minute (diagnostics/tests: more than one entry means a collision the priority order resolved). */
export function dueBackgroundWorkloads(now: Date, env: Env = process.env, slots: readonly WorkloadSlot[] = WORKLOAD_SLOTS): BackgroundWorkload[] {
  return slots.filter((slot) => slot.due(now, env)).map((slot) => slot.workload);
}
