/**
 * Apify monthly monetary budget — pure logic over `service_usage_events`
 * rows (service = 'apify'). No database or network access of its own: the row
 * loader is injected, so this is fully testable and the caller decides how a
 * failed read is surfaced. Every uncertain path resolves to "do not spend".
 *
 * Cost model (honest about what Apify tells us):
 *   - Apify's synchronous run-sync-get-dataset-items endpoint returns only the
 *     dataset items — no run id and no billed cost. A real cost would need a
 *     second Apify request, which this codebase deliberately does not make.
 *   - So every call is recorded with `estimatedCostUsd` (the configured
 *     APIFY_ESTIMATED_RUN_COST_USD) and `actualCostUsd: null`. The reader still
 *     prefers a numeric `actualCostUsd` if one is ever recorded.
 *   - A failed request is only counted as $0 when it is KNOWN not to have run
 *     (costBasis "not_charged": rejected with a 4xx before any run started).
 *     A timeout, network drop, 408 or 5xx may have started — and billed — a run,
 *     so those count at the estimate (costBasis "possibly_charged").
 *
 * Month boundary: the calendar month in UTC.
 */

import type { ApifyUsageRow } from "./usage-events";

export const DEFAULT_APIFY_MONTHLY_BUDGET_USD = 4.5;

/**
 * Default projected cost of ONE paid request (a 10-product keyword search).
 * Justification: the actor's public page lists "from $5.00 / 1,000 results"
 * (pay-per-event, plus Apify platform usage), i.e. ~$0.05 for 10 results at the
 * floor price. $0.15 is ~3x that floor — a deliberately conservative margin
 * for platform usage and higher-tier pricing — and bounds the month at 30
 * paid calls. Calibrate with the real figure from the Apify console after the
 * first live run and set APIFY_ESTIMATED_RUN_COST_USD accordingly.
 */
export const DEFAULT_APIFY_ESTIMATED_RUN_COST_USD = 0.15;

export type ApifyCostBasis = "estimated" | "possibly_charged" | "not_charged";

export interface ApifyBudgetEnv {
  APIFY_MONTHLY_BUDGET_USD?: string;
  APIFY_ESTIMATED_RUN_COST_USD?: string;
  [key: string]: string | undefined;
}

export interface ApifyBudgetConfig {
  monthlyBudgetUsd: number;
  estimatedRunCostUsd: number;
}

function parseNumber(raw: string | undefined, fallback: number, minExclusive: boolean): number | null {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }

  const parsed = Number(raw);

  if (!Number.isFinite(parsed) || parsed < 0 || (minExclusive && parsed === 0)) {
    return null;
  }

  return parsed;
}

/**
 * Reads the budget settings. Unset/blank uses the documented default; a value
 * that is SET but unusable (non-numeric, negative, or a zero run estimate)
 * returns null — the caller fails closed rather than guessing. A budget of 0 is
 * valid and blocks every call (a manual kill switch).
 */
export function loadApifyBudgetConfig(env: ApifyBudgetEnv = process.env): ApifyBudgetConfig | null {
  const monthlyBudgetUsd = parseNumber(env.APIFY_MONTHLY_BUDGET_USD, DEFAULT_APIFY_MONTHLY_BUDGET_USD, false);
  const estimatedRunCostUsd = parseNumber(env.APIFY_ESTIMATED_RUN_COST_USD, DEFAULT_APIFY_ESTIMATED_RUN_COST_USD, true);

  if (monthlyBudgetUsd === null || estimatedRunCostUsd === null) {
    return null;
  }

  return { monthlyBudgetUsd, estimatedRunCostUsd };
}

export function startOfUtcMonthIso(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

const MICROS = 1_000_000;

function toMicros(usd: number): number {
  return Math.round(usd * MICROS);
}

function fromMicros(micros: number): number {
  return micros / MICROS;
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Cost attributed to one ledger row: known-not-charged = 0; else actual if recorded, else the recorded estimate, else the CURRENT configured estimate (never 0). */
export function apifyRowCostUsd(row: ApifyUsageRow, fallbackEstimateUsd: number): number {
  const metadata = row.metadata ?? {};

  if (metadata.costBasis === "not_charged") {
    return 0;
  }

  const actual = finiteNonNegative(metadata.actualCostUsd);

  if (actual !== null) {
    return actual;
  }

  const estimated = finiteNonNegative(metadata.estimatedCostUsd);

  if (estimated !== null) {
    return estimated;
  }

  return fallbackEstimateUsd * Math.max(1, Number.isFinite(row.event_count) ? row.event_count : 1);
}

export interface ApifyMonthToDateSpend {
  spentUsd: number;
  calls: number;
}

export function sumApifySpend(rows: readonly ApifyUsageRow[], fallbackEstimateUsd: number): ApifyMonthToDateSpend {
  let micros = 0;
  let calls = 0;

  for (const row of rows) {
    micros += toMicros(apifyRowCostUsd(row, fallbackEstimateUsd));
    calls += Math.max(1, Number.isFinite(row.event_count) ? row.event_count : 1);
  }

  return { spentUsd: fromMicros(micros), calls };
}

export type ApifyBudgetFailureReason = "apify_monthly_budget_exceeded" | "apify_budget_check_unavailable";

export type ApifyBudgetDecision =
  | { allowed: true; spentUsd: number; projectedUsd: number; budgetUsd: number; remainingUsd: number; calls: number }
  | { allowed: false; reason: "apify_monthly_budget_exceeded"; spentUsd: number; projectedUsd: number; budgetUsd: number; remainingUsd: number; calls: number }
  | { allowed: false; reason: "apify_budget_check_unavailable" };

export type LoadApifyUsageRows = (sinceIso: string) => Promise<{ status: "ok"; value: ApifyUsageRow[] } | { status: "unavailable" } | { status: "error" }>;

export interface CheckApifyBudgetInput {
  now: Date;
  config: ApifyBudgetConfig | null;
  loadRows: LoadApifyUsageRows;
}

/**
 * Month-to-date spend + the next call's projected cost against the monthly
 * budget. Allowed iff spent + projected <= budget (exactly equal is allowed).
 * ONE ledger query per call; never throws — an unreadable ledger, a thrown
 * loader, or an invalid configuration all yield "apify_budget_check_unavailable".
 */
export async function checkApifyBudget(input: CheckApifyBudgetInput): Promise<ApifyBudgetDecision> {
  const unavailable: ApifyBudgetDecision = { allowed: false, reason: "apify_budget_check_unavailable" };

  if (!input.config) {
    return unavailable;
  }

  let loaded: Awaited<ReturnType<LoadApifyUsageRows>>;

  try {
    loaded = await input.loadRows(startOfUtcMonthIso(input.now));
  } catch {
    return unavailable;
  }

  if (loaded.status !== "ok" || !Array.isArray(loaded.value)) {
    return unavailable;
  }

  const { spentUsd, calls } = sumApifySpend(loaded.value, input.config.estimatedRunCostUsd);
  const budgetMicros = toMicros(input.config.monthlyBudgetUsd);
  const spentMicros = toMicros(spentUsd);
  const projectedMicros = toMicros(input.config.estimatedRunCostUsd);
  const figures = {
    spentUsd,
    projectedUsd: input.config.estimatedRunCostUsd,
    budgetUsd: input.config.monthlyBudgetUsd,
    remainingUsd: fromMicros(Math.max(0, budgetMicros - spentMicros)),
    calls,
  };

  if (spentMicros + projectedMicros > budgetMicros) {
    return { allowed: false, reason: "apify_monthly_budget_exceeded", ...figures };
  }

  return { allowed: true, ...figures };
}
