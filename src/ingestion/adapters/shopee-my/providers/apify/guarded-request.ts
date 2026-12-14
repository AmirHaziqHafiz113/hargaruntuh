/**
 * The ONE place a paid Apify request is made. Wraps runApifyActorForItems with
 * the monthly budget kill switch and the usage ledger:
 *
 *   1. read budget settings           (invalid  -> fail closed)
 *   2. read month-to-date spend       (ONE ledger query; unreadable -> fail closed)
 *   3. spent + projected > budget     (-> fail closed, ZERO Apify requests)
 *   4. RESERVE a ledger row           (insert; failure -> fail closed, ZERO requests)
 *   5. the Apify request              (exactly one)
 *   6. FINALIZE the row with the outcome
 *
 * Reserving before the call means the spend is on the ledger even if the
 * Worker dies mid-request or the finalize write fails (the reserved row counts
 * at the estimate), so a paid call can never be invisible to the guard.
 * Extra Supabase subrequests per paid request: 3 (read, insert, update).
 * Calls happen once per source run, never per product.
 *
 * Nothing secret is ever put in the ledger: metadata is an explicit allowlist
 * (never the token, headers, or request body).
 */

import {
  checkApifyBudget,
  loadApifyBudgetConfig,
  type ApifyBudgetConfig,
  type ApifyBudgetEnv,
  type ApifyBudgetFailureReason,
  type ApifyCostBasis,
  type LoadApifyUsageRows,
} from "@/lib/observability/apify-budget";
import { getEnforcingRequestMeter, RequestMeterBlindError } from "@/lib/observability/request-meter";
import {
  finalizeServiceUsageEvent,
  loadApifyUsageEventsSince,
  reserveServiceUsageEvent,
  type FinalizeServiceUsageEventPatch,
  type RecordServiceUsageEventInput,
} from "@/lib/observability/usage-events";

import { APIFY_API_BASE_URL, ApifyProviderError, runApifyActorForItems, type ApifyRunInput, type FetchLike } from "./client";
import type { ApifyShopeeConfig } from "./configuration";

export const APIFY_USAGE_OPERATION = "shopee_search";

const APIFY_API_HOST = new URL(APIFY_API_BASE_URL).host;

export class ApifyBudgetError extends Error {
  readonly reason: ApifyBudgetFailureReason;

  constructor(reason: ApifyBudgetFailureReason, detail: string) {
    super(`${reason}: ${detail}`);
    this.name = "ApifyBudgetError";
    this.reason = reason;
  }
}

export interface GuardedApifyDeps {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  now?: () => Date;
  env?: ApifyBudgetEnv;
  loadUsageRows?: LoadApifyUsageRows;
  reserveEvent?: (input: RecordServiceUsageEventInput) => Promise<number | null>;
  finalizeEvent?: (id: number, patch: FinalizeServiceUsageEventPatch) => Promise<boolean>;
}

type UsageMetadata = Record<string, string | number | boolean | null>;

/** Search term kept in the ledger in a safe, bounded, normalized form. */
export function normalizeKeywordForLedger(keyword: string): string {
  return keyword.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 80);
}

function usd(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function baseMetadata(config: ApifyShopeeConfig, input: ApifyRunInput, budget: ApifyBudgetConfig, spentBeforeUsd: number): UsageMetadata {
  return {
    actorId: config.actorId,
    maxProducts: input.maxProducts,
    fetchDetail: input.fetchDetail,
    keyword: normalizeKeywordForLedger(input.keyword),
    estimatedCostUsd: usd(budget.estimatedRunCostUsd),
    actualCostUsd: null,
    budgetUsd: usd(budget.monthlyBudgetUsd),
    spentBeforeUsd: usd(spentBeforeUsd),
  };
}

interface FailureClassification {
  status: string;
  costBasis: ApifyCostBasis;
  errorKind: string;
  httpStatus: number | null;
}

/**
 * A request is only recorded as not charged when it is KNOWN never to have
 * started a run (a 4xx rejection other than 408). Timeouts, network drops,
 * 408 and 5xx may have started and billed a run, so they stay counted.
 */
function classifyFailure(error: unknown): FailureClassification {
  if (error instanceof ApifyProviderError) {
    if (error.kind === "http") {
      const status = error.httpStatus ?? 0;
      const rejectedBeforeRun = status >= 400 && status < 500 && status !== 408;

      return { status: "http_error", costBasis: rejectedBeforeRun ? "not_charged" : "possibly_charged", errorKind: "http", httpStatus: status || null };
    }

    if (error.kind === "invalid_response") {
      // The run completed and was billed; only the body was unusable.
      return { status: "invalid_response", costBasis: "estimated", errorKind: "invalid_response", httpStatus: null };
    }

    return { status: error.kind === "timeout" ? "timeout" : "network_error", costBasis: "possibly_charged", errorKind: error.kind, httpStatus: null };
  }

  return { status: "error", costBasis: "possibly_charged", errorKind: "unexpected", httpStatus: null };
}

export async function runBudgetedApifyRequest(config: ApifyShopeeConfig, input: ApifyRunInput, deps: GuardedApifyDeps = {}): Promise<unknown[]> {
  const now = deps.now ?? (() => new Date());
  const budget = loadApifyBudgetConfig(deps.env);
  const decision = await checkApifyBudget({ now: now(), config: budget, loadRows: deps.loadUsageRows ?? loadApifyUsageEventsSince });

  if (!decision.allowed) {
    if (decision.reason === "apify_monthly_budget_exceeded") {
      console.warn(
        `[shopee-apify] monthly budget guard blocked the request: spent=$${decision.spentUsd.toFixed(4)} projected=$${decision.projectedUsd.toFixed(4)} budget=$${decision.budgetUsd.toFixed(2)}`
      );

      throw new ApifyBudgetError(
        "apify_monthly_budget_exceeded",
        `month-to-date $${decision.spentUsd.toFixed(2)} + estimated next run $${decision.projectedUsd.toFixed(2)} would exceed the $${decision.budgetUsd.toFixed(2)} monthly budget — no Apify request was made`
      );
    }

    throw new ApifyBudgetError("apify_budget_check_unavailable", "could not verify the monthly Apify budget — no Apify request was made");
  }

  const metadata = baseMetadata(config, input, budget as ApifyBudgetConfig, decision.spentUsd);
  const reserveEvent = deps.reserveEvent ?? reserveServiceUsageEvent;
  const finalizeEvent = deps.finalizeEvent ?? finalizeServiceUsageEvent;

  const reservationId = await reserveEvent({
    service: "apify",
    operation: APIFY_USAGE_OPERATION,
    status: "reserved",
    inputUnits: input.maxProducts,
    metadata: { ...metadata, costBasis: "possibly_charged", succeeded: false },
  });

  if (reservationId === null) {
    throw new ApifyBudgetError("apify_budget_check_unavailable", "could not record the Apify usage reservation — no Apify request was made");
  }

  const startedAt = Date.now();

  // The Apify call is a request this run REQUIRES, so it doubles as the meter's blindness probe: if it
  // went out through the default (metered) path and the meter never saw api.apify.com, the meter is not
  // attached to the real fetch path. (An injected test fetchImpl bypasses the meter by design.)
  const meter = getEnforcingRequestMeter();
  const probeApply = meter !== null && deps.fetchImpl === undefined;

  try {
    const rows = await runApifyActorForItems(config, input, { fetchImpl: deps.fetchImpl, timeoutMs: deps.timeoutMs });

    if (probeApply) {
      meter.assertObserved(APIFY_API_HOST);
    }

    await finalizeSafely(finalizeEvent, reservationId, {
      status: "ok",
      outputUnits: rows.length,
      latencyMs: Date.now() - startedAt,
      metadata: { ...metadata, costBasis: "estimated", succeeded: true, resultCount: rows.length },
    });

    return rows;
  } catch (error) {
    if (error instanceof RequestMeterBlindError) {
      throw error;
    }

    if (probeApply) {
      meter.assertObserved(APIFY_API_HOST);
    }

    const failure = classifyFailure(error);

    await finalizeSafely(finalizeEvent, reservationId, {
      status: failure.status,
      outputUnits: 0,
      latencyMs: Date.now() - startedAt,
      metadata: { ...metadata, costBasis: failure.costBasis, succeeded: false, resultCount: 0, errorKind: failure.errorKind, httpStatus: failure.httpStatus },
    });

    throw error;
  }
}

/** A failed finalize leaves the (conservatively counted) reservation row in place — it must never mask the request's own outcome. */
async function finalizeSafely(
  finalizeEvent: NonNullable<GuardedApifyDeps["finalizeEvent"]>,
  id: number,
  patch: FinalizeServiceUsageEventPatch
): Promise<void> {
  try {
    if (!(await finalizeEvent(id, patch))) {
      console.error("[shopee-apify] could not finalize the Apify usage row; the reservation still counts toward the monthly budget.");
    }
  } catch {
    console.error("[shopee-apify] could not finalize the Apify usage row; the reservation still counts toward the monthly budget.");
  }
}
