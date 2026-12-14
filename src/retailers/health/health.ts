/** Retailer health derived ONLY from stored activity (import runs, import errors, listings) — no external monitoring. */

import type { RecentRetailerHealth } from "../selection/policy";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface SourceRunRow {
  retailerId: string;
  status: string;
  startedAt: string;
  itemsReceived: number;
  itemsRejected: number;
  errorCount: number;
}

export interface SourceErrorRow {
  retailerId: string;
  code: string | null;
  message: string;
}

export interface ListingActivity {
  retailerId: string;
  activeListings: number;
  lastSeenAt: string | null;
}

export type HealthState = "NOT_ONBOARDED" | "IDLE" | "HEALTHY" | "DEGRADED" | "FAILING";

export interface RetailerHealth {
  retailerId: string;
  state: HealthState;
  runs: number;
  successfulRuns: number;
  successRate: number | null;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  parserFailures: number;
  priceFailures: number;
  identityFailures: number;
  blockedOrRateLimited: number;
  activeListings: number;
  lastListingSeenAt: string | null;
  freshnessHours: number | null;
  recent: RecentRetailerHealth;
  notes: string[];
}

export function classifyImportError(error: Pick<SourceErrorRow, "code" | "message">): "blocked" | "price" | "identity" | "parser" {
  const text = `${error.code ?? ""} ${error.message}`;

  if (/\b(401|403|429)\b|blocked|rate.?limit|timeout|redirect/i.test(text)) return "blocked";
  if (/price/i.test(text)) return "price";
  if (/identity|ambig|duplicate|canonical/i.test(text)) return "identity";

  return "parser";
}

export function computeRetailerHealth(input: { retailerId: string; runs: readonly SourceRunRow[]; errors: readonly SourceErrorRow[]; listings: ListingActivity | null; enabled: boolean; now: Date }): RetailerHealth {
  const { now } = input;
  const runs = [...input.runs].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  const ok = runs.filter((run) => run.status === "succeeded");
  const failed = runs.filter((run) => run.status === "failed");
  const counts = { blocked: 0, price: 0, identity: 0, parser: 0 };

  for (const error of input.errors) counts[classifyImportError(error)] += 1;

  const lastSeenAt = input.listings?.lastSeenAt ?? null;
  const freshnessHours = lastSeenAt ? Math.round((now.getTime() - Date.parse(lastSeenAt)) / HOUR_MS) : null;
  const successRate = runs.length > 0 ? Math.round((ok.length / runs.length) * 100) / 100 : null;
  const recent = runs.slice(0, 5).map((run): "ok" | "failed" | "blocked" => (run.status === "succeeded" ? "ok" : counts.blocked > 0 && run.errorCount > 0 ? "blocked" : "failed"));
  const notes: string[] = [];

  let state: HealthState;

  if (runs.length === 0 && !input.listings?.activeListings) state = input.enabled ? "IDLE" : "NOT_ONBOARDED";
  else if (runs.length === 0) state = "IDLE";
  else if (runs.length >= 3 && runs.slice(0, 3).every((run) => run.status === "failed")) state = "FAILING";
  else if ((successRate ?? 1) < 0.8 || counts.blocked > 0 || (freshnessHours !== null && freshnessHours > 72 && (input.listings?.activeListings ?? 0) > 0)) state = "DEGRADED";
  else state = "HEALTHY";

  if (state === "DEGRADED" && counts.blocked > 0) notes.push("blocked / rate-limited responses recorded");
  if (freshnessHours !== null && freshnessHours > 72) notes.push("listings have not been seen for over 72h");

  return {
    retailerId: input.retailerId,
    state,
    runs: runs.length,
    successfulRuns: ok.length,
    successRate,
    lastSuccessAt: ok[0]?.startedAt ?? null,
    lastFailureAt: failed[0]?.startedAt ?? null,
    parserFailures: counts.parser,
    priceFailures: counts.price,
    identityFailures: counts.identity,
    blockedOrRateLimited: counts.blocked,
    activeListings: input.listings?.activeListings ?? 0,
    lastListingSeenAt: lastSeenAt,
    freshnessHours,
    recent: { recentOutcomes: recent, lastRunAt: runs[0]?.startedAt ?? null },
    notes,
  };
}

export const THIRTY_DAYS_MS = 30 * DAY_MS;
