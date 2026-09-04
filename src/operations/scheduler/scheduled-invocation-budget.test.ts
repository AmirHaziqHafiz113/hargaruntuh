import { describe, expect, it } from "vitest";

import {
  createScheduledInvocationBudget,
  MANUAL_COLLECTION_CHUNK_RESERVED_COST,
  MONITORING_AND_SOCIAL_RESERVED_FLOOR,
  PRODUCT_DETAIL_FETCH_RESERVATION,
  RECOVERY_RESERVED_FLOOR,
  RUN_DUE_SOURCE_RESERVED_COST,
  SCHEDULED_SUBREQUEST_BUDGET_LIMIT,
  SCHEDULED_SUBREQUEST_PLATFORM_LIMIT_ASSUMPTION,
  WATCH_PAGE_CHECK_RESERVATION,
  WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST,
  WEBSITE_DEAL_VERIFICATION_RESERVED_COST,
} from "./scheduled-invocation-budget";

describe("createScheduledInvocationBudget", () => {
  it("defaults to SCHEDULED_SUBREQUEST_BUDGET_LIMIT with nothing spent", () => {
    const budget = createScheduledInvocationBudget();

    expect(budget.limit).toBe(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
    expect(budget.used).toBe(0);
    expect(budget.remaining).toBe(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
  });

  it("canReserve is a pure check — never mutates state", () => {
    const budget = createScheduledInvocationBudget(10);

    expect(budget.canReserve(10)).toBe(true);
    expect(budget.canReserve(11)).toBe(false);
    expect(budget.used).toBe(0);
  });

  it("reserve() succeeds and deducts when the cost fits", () => {
    const budget = createScheduledInvocationBudget(10);

    expect(budget.reserve(4)).toBe(true);
    expect(budget.used).toBe(4);
    expect(budget.remaining).toBe(6);
  });

  it("reserve() refuses (and does not mutate) when the cost would exceed the limit", () => {
    const budget = createScheduledInvocationBudget(10);

    budget.reserve(8);
    expect(budget.reserve(3)).toBe(false);
    expect(budget.used).toBe(8);
    expect(budget.remaining).toBe(2);
  });

  it("never exceeds its own limit no matter how many reservations are attempted", () => {
    const budget = createScheduledInvocationBudget(5);

    for (let i = 0; i < 20; i += 1) {
      budget.reserve(1);
    }

    expect(budget.used).toBe(5);
    expect(budget.remaining).toBe(0);
    expect(budget.canReserve(1)).toBe(false);
  });

  it("keeps a deliberate margin under the assumed Workers Free platform ceiling, never 100% of it", () => {
    expect(SCHEDULED_SUBREQUEST_BUDGET_LIMIT).toBeLessThan(SCHEDULED_SUBREQUEST_PLATFORM_LIMIT_ASSUMPTION);
  });

  it("the two upfront-reserved floors plus at least one of every gated stage's own reservation cost still fit under the shared limit", () => {
    const reservedFloors = RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR;

    expect(reservedFloors).toBeLessThan(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);

    const remainingPool = SCHEDULED_SUBREQUEST_BUDGET_LIMIT - reservedFloors;

    // At least ONE of each gated stage's own operation must be admissible
    // from what's left, even if not all of them simultaneously — the whole
    // point of a SHARED pool is that stages compete for it, never that each
    // one gets an independent guaranteed slice.
    expect(remainingPool).toBeGreaterThanOrEqual(MANUAL_COLLECTION_CHUNK_RESERVED_COST);
    expect(remainingPool).toBeGreaterThanOrEqual(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
    expect(remainingPool).toBeGreaterThanOrEqual(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);
    expect(remainingPool).toBeGreaterThanOrEqual(RUN_DUE_SOURCE_RESERVED_COST);
    expect(remainingPool).toBeGreaterThanOrEqual(WATCH_PAGE_CHECK_RESERVATION);
    expect(remainingPool).toBeGreaterThanOrEqual(PRODUCT_DETAIL_FETCH_RESERVATION);
  });

  it("whole-invocation accounting-gap follow-up: the watcher's OWN hub-page-check and detail-fetch reservations are strictly smaller than its post-fetch expensive-evaluation reservation — no double counting of the fetch itself", () => {
    // WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST covers persist+eligibility+
    // DeepSeek+save+deal-write ONLY — the fetch is charged separately via
    // PRODUCT_DETAIL_FETCH_RESERVATION, so the two must never be conflated.
    expect(PRODUCT_DETAIL_FETCH_RESERVATION).toBeLessThan(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
    expect(WATCH_PAGE_CHECK_RESERVATION).toBeGreaterThan(0);
    expect(PRODUCT_DETAIL_FETCH_RESERVATION).toBeGreaterThan(0);
  });

  it("starvation-arithmetic regression guard: floors + one complete watch-page-check + detail-fetch + expensive-evaluation path MUST fit in a single fresh invocation — the watcher must always be able to reach DealVerifier at least once per tick when nothing else has spent anything yet", () => {
    const oneCompleteWatcherPath =
      RECOVERY_RESERVED_FLOOR +
      MONITORING_AND_SOCIAL_RESERVED_FLOOR +
      WATCH_PAGE_CHECK_RESERVATION +
      PRODUCT_DETAIL_FETCH_RESERVATION +
      WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST;

    expect(SCHEDULED_SUBREQUEST_BUDGET_LIMIT).toBeGreaterThanOrEqual(oneCompleteWatcherPath);
    // Never simply raised to (or past) the assumed platform ceiling to
    // satisfy the invariant above — a real margin must remain.
    expect(SCHEDULED_SUBREQUEST_BUDGET_LIMIT).toBeLessThan(SCHEDULED_SUBREQUEST_PLATFORM_LIMIT_ASSUMPTION);
  });

  it("a fresh invocation still has room for one due-candidate website-deal verification after both floors are reserved — the following tick's own throughput ('watcher reaches Verifier this tick, candidate reaches Judge next tick') is never blocked", () => {
    const reservedFloors = RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR;

    expect(SCHEDULED_SUBREQUEST_BUDGET_LIMIT - reservedFloors).toBeGreaterThanOrEqual(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);
  });
});
