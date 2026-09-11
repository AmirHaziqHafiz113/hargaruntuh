/**
 * Deterministic explanatory copy (task Part D section 12) — hardcoded
 * strings, never AI-generated. Explains WHY DeepSeek/Tavily usage should
 * normally stay low, so an admin reading the cost dashboard has the right
 * mental model without needing to ask.
 */
export const COST_VS_ROUTINE_CHECK_EXPLANATIONS: string[] = [
  "A routine, unchanged retailer check usually costs 0 DeepSeek calls and 0 Tavily calls — it's a plain fetch/compare.",
  "DeepSeek is only called when a candidate is new/changed and deterministic matching alone can't confidently decide (deal verification, deal judging, or an ambiguous canonical-product identity match).",
  "Tavily is only called during Malaysia market-benchmark discovery for a MARKETPLACE listing (e.g. Shopee) — never for a retailer/official-store listing, and never for a routine price recheck.",
];

// -----------------------------------------------------------------------------
// Alert conditions (task section 13) — deterministic thresholds only, no
// anomaly detection/AI.
// -----------------------------------------------------------------------------

export interface FreshnessAlertInput {
  veryStaleCount: number;
  neverCheckedNotCheckedIn24hCount: number;
  manualRefreshRequiredCount: number;
  /** Distinct discovered_pages sources not checked in 24h — null when unavailable. */
  retailerTargetsNotCheckedIn24h: number | null;
  /** null when usage data is unavailable (0028 not applied) — "unusual usage" is never claimed without a real baseline. */
  deepSeekCallsToday: number | null;
  deepSeekCallsPrevious7DayAverage: number | null;
}

/** A simple, explicit, deterministic baseline — never a statistical/ML anomaly detector (task: "Do not invent anomaly detection"). Flags only when today's count is at least 3x a real, non-trivial 7-day average. */
const UNUSUAL_USAGE_MULTIPLIER = 3;
const UNUSUAL_USAGE_MIN_BASELINE = 5;

export function buildFreshnessAlerts(input: FreshnessAlertInput): string[] {
  const alerts: string[] = [];

  if (input.veryStaleCount > 0) {
    alerts.push(`${input.veryStaleCount} listing${input.veryStaleCount === 1 ? "" : "s"} stale >72h`);
  }

  if (input.retailerTargetsNotCheckedIn24h !== null && input.retailerTargetsNotCheckedIn24h > 0) {
    alerts.push(`${input.retailerTargetsNotCheckedIn24h} retailer target${input.retailerTargetsNotCheckedIn24h === 1 ? "" : "s"} not checked in 24h`);
  }

  if (input.manualRefreshRequiredCount > 0) {
    alerts.push(`${input.manualRefreshRequiredCount} Shopee listing${input.manualRefreshRequiredCount === 1 ? "" : "s"} need manual refresh`);
  }

  if (
    input.deepSeekCallsToday !== null &&
    input.deepSeekCallsPrevious7DayAverage !== null &&
    input.deepSeekCallsPrevious7DayAverage >= UNUSUAL_USAGE_MIN_BASELINE &&
    input.deepSeekCallsToday >= input.deepSeekCallsPrevious7DayAverage * UNUSUAL_USAGE_MULTIPLIER
  ) {
    alerts.push(`Unusual DeepSeek usage today (${input.deepSeekCallsToday} vs a ${Math.round(input.deepSeekCallsPrevious7DayAverage)}/day average)`);
  }

  return alerts;
}
