/**
 * Pure validation helpers for the imports admin area. No database, no clock
 * beyond the `now` parameter.
 */

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

const HOURS_24_MS = 24 * 60 * 60 * 1000;
const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;
const DAYS_30_MS = 30 * 24 * 60 * 60 * 1000;

/** ISO boundary for a period filter, or null for "all" (no lower bound). */
export function resolvePeriodBoundary(
  period: "all" | "24h" | "7d" | "30d",
  now: Date = new Date()
): string | null {
  switch (period) {
    case "24h":
      return new Date(now.getTime() - HOURS_24_MS).toISOString();
    case "7d":
      return new Date(now.getTime() - DAYS_7_MS).toISOString();
    case "30d":
      return new Date(now.getTime() - DAYS_30_MS).toISOString();
    case "all":
    default:
      return null;
  }
}
