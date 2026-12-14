/** Whether the (opt-in) scheduled marketing planner is due on this tick. Pure; reads only the flag and the clock. */

import { isMarketingPlannerScheduled, MARKETING_PLANNER_MINUTE_MODULUS, MARKETING_PLANNER_MINUTE_OFFSET } from "./config";

export function isMarketingPlannerDue(now: Date, env: Record<string, string | undefined> = process.env): boolean {
  return isMarketingPlannerScheduled(env) && now.getUTCMinutes() % MARKETING_PLANNER_MINUTE_MODULUS === MARKETING_PLANNER_MINUTE_OFFSET;
}
