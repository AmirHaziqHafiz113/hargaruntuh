/**
 * Bounded, failure-isolated execution of provider operations.
 *
 * Rules enforced here (not left to each provider):
 *   - an operation the retailer does not support, or that is switched off, is UNSUPPORTED — no request is made;
 *   - the operation's estimated cost must fit BOTH the retailer's per-run cap and the real remaining request headroom,
 *     otherwise nothing runs (BUDGET_EXHAUSTED / HEADROOM_DEFERRED);
 *   - a thrown error becomes a retailer-scoped outcome and never propagates;
 *   - several retailers run SEQUENTIALLY and one retailer's failure never stops the next; there is no parallel fan-out.
 */

import type { ProviderBudget, ProviderResult, RetailerDefinition, RetailerOutcome } from "../types";
import { emptyResult, newBudget, spendBudget, type RetailerProvider } from "./contract";

export type ProviderOperation = "discover" | "fetchProduct";

export interface ExecutionContext {
  /** Real request headroom check (the scheduler's `hasRequestHeadroom`); omitted = unmetered (tests / admin). */
  hasHeadroom?: (cost: number) => boolean;
  /** Requests this retailer has already used today (daily cap). */
  usedToday?: number;
  now?: Date;
}

function estimate(def: RetailerDefinition, operation: ProviderOperation): number {
  return operation === "discover" ? def.budget.discoveryRequestEstimate : def.budget.detailRequestEstimate;
}

function classifyError(error: unknown): RetailerOutcome {
  const name = error instanceof Error ? error.name : "";

  if (name === "AbortError" || name === "TimeoutError") return "RATE_LIMITED";
  if (name === "SubrequestBudgetExceededError") return "HEADROOM_DEFERRED";

  return "PARSER_FAILED";
}

export async function runProviderOperation<T>(
  def: RetailerDefinition,
  provider: RetailerProvider,
  operation: ProviderOperation,
  call: (budget: ProviderBudget) => Promise<ProviderResult<T>>,
  context: ExecutionContext = {}
): Promise<ProviderResult<T>> {
  const supported = operation === "discover" ? def.discoveryEnabled && provider.discover !== undefined : def.detailEnabled && provider.fetchProduct !== undefined;

  if (!def.enabled || !supported) return emptyResult("UNSUPPORTED", operation);

  const cost = estimate(def, operation);

  if (def.budget.dailyRequests - (context.usedToday ?? 0) < cost) return emptyResult("BUDGET_EXHAUSTED", "daily_cap");
  if (cost > def.budget.perRunRequests) return emptyResult("BUDGET_EXHAUSTED", "per_run_cap");
  if (context.hasHeadroom && !context.hasHeadroom(cost)) return emptyResult("HEADROOM_DEFERRED", "request_headroom");

  const budget = newBudget(def.budget.perRunRequests);

  if (!spendBudget(budget, 0)) return emptyResult("BUDGET_EXHAUSTED", "per_run_cap");

  try {
    const result = await call(budget);

    return { ...result, requestsUsed: Math.max(result.requestsUsed, budget.spent) };
  } catch (error) {
    return { outcome: classifyError(error), data: null, requestsUsed: budget.spent, detail: "provider_threw" };
  }
}

export interface RetailerTask<T> {
  def: RetailerDefinition;
  provider: RetailerProvider;
  operation: ProviderOperation;
  call: (budget: ProviderBudget) => Promise<ProviderResult<T>>;
}

export interface RetailerRunSummary<T> {
  retailerId: string;
  result: ProviderResult<T>;
}

/**
 * Runs retailer tasks one after another under a shared run-level request ceiling. A retailer that fails, is blocked or
 * runs out of budget is recorded and skipped; the next retailer still runs. Once the shared ceiling cannot afford a
 * task's estimate, remaining tasks are deferred (HEADROOM_DEFERRED) without any request.
 */
export async function runAcrossRetailers<T>(tasks: readonly RetailerTask<T>[], sharedRequestCeiling: number, context: ExecutionContext = {}): Promise<RetailerRunSummary<T>[]> {
  const summaries: RetailerRunSummary<T>[] = [];
  let spent = 0;

  for (const task of tasks) {
    const cost = estimate(task.def, task.operation);

    if (spent + cost > sharedRequestCeiling) {
      summaries.push({ retailerId: task.def.id, result: emptyResult("HEADROOM_DEFERRED", "run_ceiling") });
      continue;
    }

    const result = await runProviderOperation(task.def, task.provider, task.operation, task.call, context);

    spent += result.requestsUsed;
    summaries.push({ retailerId: task.def.id, result });
  }

  return summaries;
}
