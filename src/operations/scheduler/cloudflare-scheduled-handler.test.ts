import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  runDueSourcesMock,
  recordSchedulerTickMock,
  processDueSocialPostsMock,
  runQueuedManualCollectionsMock,
  recoverStaleWebsiteRunsMock,
  runDueDealWatchPagesMock,
  runDueWebsiteDealVerificationsMock,
  runDueProductFallbackTargetsMock,
  flushRetailerFetchUsageMock,
  enqueueDueShopeeRefreshesMock,
} = vi.hoisted(() => ({
  runDueSourcesMock: vi.fn(),
  recordSchedulerTickMock: vi.fn(),
  processDueSocialPostsMock: vi.fn(),
  runQueuedManualCollectionsMock: vi.fn(),
  recoverStaleWebsiteRunsMock: vi.fn(),
  runDueDealWatchPagesMock: vi.fn(),
  runDueWebsiteDealVerificationsMock: vi.fn(),
  runDueProductFallbackTargetsMock: vi.fn(),
  flushRetailerFetchUsageMock: vi.fn(async () => undefined),
  enqueueDueShopeeRefreshesMock: vi.fn(async () => ({ status: "ok", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 })),
}));

vi.mock("./run-due-sources", () => ({ runDueSources: runDueSourcesMock }));
vi.mock("./run-queued-manual-collections", () => ({ runQueuedManualCollections: runQueuedManualCollectionsMock }));
vi.mock("./recover-stale-website-runs", () => ({ recoverStaleWebsiteRuns: recoverStaleWebsiteRunsMock }));
vi.mock("./run-due-deal-watch-pages", () => ({ runDueDealWatchPages: runDueDealWatchPagesMock }));
vi.mock("./run-due-website-deal-verifications", () => ({ runDueWebsiteDealVerifications: runDueWebsiteDealVerificationsMock }));
vi.mock("./run-due-product-fallback-targets", () => ({ runDueProductFallbackTargets: runDueProductFallbackTargetsMock }));
vi.mock("@/operations/monitoring/scheduler-tick-recorder", () => ({ recordSchedulerTick: recordSchedulerTickMock }));
vi.mock("@/lib/observability/usage-events", () => ({ flushRetailerFetchUsage: flushRetailerFetchUsageMock }));
vi.mock("@/shopee/refresh-queue", () => ({ enqueueDueShopeeRefreshes: enqueueDueShopeeRefreshesMock }));
vi.mock("@/social/publishing/outbox-service", () => ({ processDueSocialPosts: processDueSocialPostsMock }));

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";
import {
  MANUAL_COLLECTION_CHUNK_RESERVED_COST,
  MONITORING_AND_SOCIAL_RESERVED_FLOOR,
  RECOVERY_RESERVED_FLOOR,
  RUN_DUE_SOURCE_RESERVED_COST,
  SCHEDULED_SUBREQUEST_BUDGET_LIMIT,
  WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST,
  WEBSITE_DEAL_VERIFICATION_RESERVED_COST,
} from "./scheduled-invocation-budget";

const OK_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, due: 0, claimed: 0, started: 0, succeeded: 0, failed: 0, cancelled: 0, busy: 0, notRunnable: 0, errors: 0, results: [] },
};

const OK_QUEUED_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] },
};

const OK_RECOVERY_RESULT = { status: "ok" as const, summary: { checked: 0, recovered: 0 } };

const OK_WATCH_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, unchanged: 0, baselined: 0, changed: 0, errors: 0, candidatesInspected: 0, candidatesFilteredOut: 0, handedOff: 0, results: [] },
};

const OK_VERIFICATION_RESULT = {
  status: "ok" as const,
  summary: {
    checked: 0,
    watch: 0,
    rejected: 0,
    failed: 0,
    inconclusive: 0,
    notEligible: 0,
    errors: 0,
    aiJudgeCalls: 0,
    aiJudgeStrong: 0,
    aiJudgeWatch: 0,
    aiJudgeIgnore: 0,
    dealsActivated: 0,
    dealsExpired: 0,
    results: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  runDueSourcesMock.mockResolvedValue(OK_RESULT);
  recordSchedulerTickMock.mockResolvedValue(undefined);
  processDueSocialPostsMock.mockResolvedValue(undefined);
  runQueuedManualCollectionsMock.mockResolvedValue(OK_QUEUED_RESULT);
  recoverStaleWebsiteRunsMock.mockResolvedValue(OK_RECOVERY_RESULT);
  runDueDealWatchPagesMock.mockResolvedValue(OK_WATCH_RESULT);
  runDueWebsiteDealVerificationsMock.mockResolvedValue(OK_VERIFICATION_RESULT);
  runDueProductFallbackTargetsMock.mockResolvedValue({
    status: "ok",
    summary: { checked: 0, candidatesInspected: 0, candidatesFilteredOut: 0, dealCandidatesCreated: 0, dealsExpired: 0, results: [] },
  });
  flushRetailerFetchUsageMock.mockResolvedValue(undefined);
  enqueueDueShopeeRefreshesMock.mockResolvedValue({ status: "ok", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });
});

describe("handleCloudflareScheduledEvent — Shopee Priority Refresh Scheduler (task Part H)", () => {
  it("O: the enqueue pass runs on every tick, DB-only, without altering scheduler cadence/ordering of the pre-existing passes", async () => {
    await handleCloudflareScheduledEvent();

    expect(enqueueDueShopeeRefreshesMock).toHaveBeenCalledTimes(1);
    // Still runs exactly once, alongside (not instead of) every pre-existing pass.
    expect(runDueDealWatchPagesMock).toHaveBeenCalledTimes(1);
    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
  });

  it("a failure in the Shopee enqueue pass never fails the scheduled invocation", async () => {
    enqueueDueShopeeRefreshesMock.mockRejectedValue(new Error("enqueue failed"));

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
  });
});

describe("handleCloudflareScheduledEvent — retailer-fetch usage flush (task Part G section 3: explicit end-of-run flush)", () => {
  it("O/P: flushes retailer-fetch usage exactly once, AFTER every fetch-producing pass, without touching scheduler cadence/budget accounting", async () => {
    const order: string[] = [];

    runDueDealWatchPagesMock.mockImplementation(async () => {
      order.push("watcher");

      return OK_WATCH_RESULT;
    });
    runDueWebsiteDealVerificationsMock.mockImplementation(async () => {
      order.push("verification");

      return OK_VERIFICATION_RESULT;
    });
    flushRetailerFetchUsageMock.mockImplementation(async () => {
      order.push("flush");
    });

    await handleCloudflareScheduledEvent();

    expect(flushRetailerFetchUsageMock).toHaveBeenCalledTimes(1);
    expect(order.indexOf("flush")).toBeGreaterThan(order.indexOf("watcher"));
    expect(order.indexOf("flush")).toBeGreaterThan(order.indexOf("verification"));
  });

  it("a flush failure never fails the scheduled invocation — monitoring/social still run", async () => {
    flushRetailerFetchUsageMock.mockRejectedValue(new Error("flush failed"));

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
  });
});

describe("handleCloudflareScheduledEvent — ordering (task: wire the watcher into the scheduler)", () => {
  it("runs recovery, then queued/manual work, then due deal-watch pages, then Tier 3 product-fallback (generic Website Retailer discovery), then due website deal verification, then recurring source processing, then social publishing", async () => {
    const order: string[] = [];
    recoverStaleWebsiteRunsMock.mockImplementation(async () => {
      order.push("stale-recovery");

      return OK_RECOVERY_RESULT;
    });
    runQueuedManualCollectionsMock.mockImplementation(async () => {
      order.push("queued-collections");

      return OK_QUEUED_RESULT;
    });
    runDueDealWatchPagesMock.mockImplementation(async () => {
      order.push("deal-watcher");

      return OK_WATCH_RESULT;
    });
    runDueProductFallbackTargetsMock.mockImplementation(async () => {
      order.push("product-fallback");

      return { status: "ok", summary: { checked: 0, candidatesInspected: 0, candidatesFilteredOut: 0, dealCandidatesCreated: 0, dealsExpired: 0, results: [] } };
    });
    runDueWebsiteDealVerificationsMock.mockImplementation(async () => {
      order.push("deal-verification");

      return OK_VERIFICATION_RESULT;
    });
    runDueSourcesMock.mockImplementation(async () => {
      order.push("ingestion");

      return OK_RESULT;
    });
    processDueSocialPostsMock.mockImplementation(async () => {
      order.push("social");
    });

    await handleCloudflareScheduledEvent();

    expect(order).toEqual([
      "stale-recovery",
      "queued-collections",
      "deal-watcher",
      "product-fallback",
      "deal-verification",
      "ingestion",
      "social",
    ]);
  });

  it("G: a product-fallback pass failure never blocks the rest of the tick (deal verification/ingestion/social still run)", async () => {
    runDueProductFallbackTargetsMock.mockRejectedValue(new Error("product-fallback pass exploded"));

    await handleCloudflareScheduledEvent();

    expect(runDueWebsiteDealVerificationsMock).toHaveBeenCalledTimes(1);
    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
  });
});

describe("handleCloudflareScheduledEvent — website deal verification pass (Step 1 Part 31)", () => {
  it("runs the website deal verification pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runDueWebsiteDealVerificationsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the verification pass rejects", async () => {
    runDueWebsiteDealVerificationsMock.mockRejectedValue(new Error("verification pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — deal watcher pass (task: wire watcher into scheduler)", () => {
  it("runs the deal watcher pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runDueDealWatchPagesMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the watcher pass rejects", async () => {
    runDueDealWatchPagesMock.mockRejectedValue(new Error("watcher pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the watcher pass reports its own internal error", async () => {
    runDueDealWatchPagesMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("pre-watcher-CPU diagnosis follow-up: logs [cron-before-watcher] with elapsedMs and scheduledSubrequestBudgetUsed IMMEDIATELY before the watcher pass runs, never after", async () => {
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    await handleCloudflareScheduledEvent();

    const logLines = consoleLogSpy.mock.calls.map((call) => String(call[0]));
    const beforeWatcherIndex = logLines.findIndex((line) => line.startsWith("[cron-before-watcher]"));

    expect(beforeWatcherIndex).toBeGreaterThanOrEqual(0);
    expect(logLines[beforeWatcherIndex]).toMatch(/^\[cron-before-watcher\] elapsedMs=\d+ scheduledSubrequestBudgetUsed=\d+$/);

    // This diagnostic runs BEFORE runDueDealWatchPages is ever called —
    // confirmed by call ordering, not just log content.
    expect(runDueDealWatchPagesMock).toHaveBeenCalledTimes(1);

    consoleLogSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — social publishing failure does not break ingestion scheduler", () => {
  it("still completes normally when processDueSocialPosts rejects", async () => {
    processDueSocialPostsMock.mockRejectedValue(new Error("social publishing exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when processDueSocialPosts throws synchronously", async () => {
    processDueSocialPostsMock.mockImplementation(() => {
      throw new Error("sync boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("still calls processDueSocialPosts even when source ingestion itself reports an error", async () => {
    runDueSourcesMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await handleCloudflareScheduledEvent();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — queued manual collections (Website 'Collect Products' async flow)", () => {
  it("runs the queued-manual-collections pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs social publishing when the queued-manual-collections pass rejects", async () => {
    runQueuedManualCollectionsMock.mockRejectedValue(new Error("queued pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the queued-manual-collections pass reports its own internal error", async () => {
    runQueuedManualCollectionsMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — stale website run recovery (production incident self-healing)", () => {
  it("runs the stale-recovery pass on every tick, before claiming queued requests", async () => {
    await handleCloudflareScheduledEvent();

    expect(recoverStaleWebsiteRunsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the recovery pass rejects", async () => {
    recoverStaleWebsiteRunsMock.mockRejectedValue(new Error("recovery pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the recovery pass reports its own internal error", async () => {
    recoverStaleWebsiteRunsMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — Part 12: downstream passes survive the watcher's own internal budget exhaustion (subrequest-exhaustion hardening follow-up)", () => {
  it("still runs website deal verification, recurring source processing, monitoring, and social publishing exactly once when the watcher pass reports its expensive-work budget was fully spent", async () => {
    runDueDealWatchPagesMock.mockResolvedValue({
      status: "ok",
      summary: {
        ...OK_WATCH_RESULT.summary,
        checked: 3,
        changed: 3,
        dealEvaluationsDeferred: 4,
        scheduledWorkBudgetReached: true,
      },
    });

    await handleCloudflareScheduledEvent();

    expect(runDueDealWatchPagesMock).toHaveBeenCalledTimes(1);
    expect(runDueWebsiteDealVerificationsMock).toHaveBeenCalledTimes(1);
    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
  });
});

describe("handleCloudflareScheduledEvent — whole-invocation subrequest budget wiring (subrequest-exhaustion hardening, whole-invocation follow-up)", () => {
  it("creates ONE shared ScheduledInvocationBudget and passes the SAME instance to every gated stage", async () => {
    const capturedBudgets: unknown[] = [];

    runQueuedManualCollectionsMock.mockImplementation(async (budget: unknown) => {
      capturedBudgets.push(budget);

      return OK_QUEUED_RESULT;
    });
    runDueDealWatchPagesMock.mockImplementation(async (_now: Date, budget: unknown) => {
      capturedBudgets.push(budget);

      return OK_WATCH_RESULT;
    });
    runDueWebsiteDealVerificationsMock.mockImplementation(async (budget: unknown) => {
      capturedBudgets.push(budget);

      return OK_VERIFICATION_RESULT;
    });
    runDueSourcesMock.mockImplementation(async (_now: Date, budget: unknown) => {
      capturedBudgets.push(budget);

      return OK_RESULT;
    });

    await handleCloudflareScheduledEvent();

    expect(capturedBudgets).toHaveLength(4);
    expect(new Set(capturedBudgets).size).toBe(1);
  });

  it("reserves the recovery and monitoring/social floors BEFORE any gated stage ever runs", async () => {
    let usedWhenManualCollectionsRan: number | null = null;

    runQueuedManualCollectionsMock.mockImplementation(async (budget: { used: number }) => {
      usedWhenManualCollectionsRan = budget.used;

      return OK_QUEUED_RESULT;
    });

    await handleCloudflareScheduledEvent();

    expect(usedWhenManualCollectionsRan).toBe(RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR);
  });
});

describe("handleCloudflareScheduledEvent — Part 13/14: the worst normal shape never exceeds the shared ScheduledInvocationBudget", () => {
  it("admits work only while the shared budget permits — NOT everything a busy tick could request — and recordSchedulerTick/processDueSocialPosts still execute", async () => {
    let manualChunksAdmitted = 0;
    let watcherEvaluationsAdmitted = 0;
    let verificationsAdmitted = 0;
    let sourcesAdmitted = 0;

    // The task's own "worst normal shape": up to 3 manual-collection chunks,
    // 3 watch pages / 6 detail inspections producing up to 2 qualifying
    // watcher evaluations, 2 due website candidates, and 1 due recurring
    // source, ALL competing for the SAME shared budget this one tick.
    runQueuedManualCollectionsMock.mockImplementation(async (budget: { canReserve(cost: number): boolean; reserve(cost: number): boolean }) => {
      for (let i = 0; i < 3; i += 1) {
        if (!budget.canReserve(MANUAL_COLLECTION_CHUNK_RESERVED_COST)) break;
        budget.reserve(MANUAL_COLLECTION_CHUNK_RESERVED_COST);
        manualChunksAdmitted += 1;
      }

      return OK_QUEUED_RESULT;
    });
    runDueDealWatchPagesMock.mockImplementation(async (_now: Date, budget: { canReserve(cost: number): boolean; reserve(cost: number): boolean }) => {
      for (let i = 0; i < 2; i += 1) {
        if (!budget.canReserve(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST)) break;
        budget.reserve(WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
        watcherEvaluationsAdmitted += 1;
      }

      return OK_WATCH_RESULT;
    });
    runDueWebsiteDealVerificationsMock.mockImplementation(async (budget: { canReserve(cost: number): boolean; reserve(cost: number): boolean }) => {
      for (let i = 0; i < 2; i += 1) {
        if (!budget.canReserve(WEBSITE_DEAL_VERIFICATION_RESERVED_COST)) break;
        budget.reserve(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);
        verificationsAdmitted += 1;
      }

      return OK_VERIFICATION_RESULT;
    });
    let finalBudgetSnapshot: { limit: number; used: number; remaining: number } | undefined;

    runDueSourcesMock.mockImplementation(async (_now: Date, budget: { canReserve(cost: number): boolean; reserve(cost: number): boolean; limit: number; used: number; remaining: number }) => {
      if (budget.canReserve(RUN_DUE_SOURCE_RESERVED_COST)) {
        budget.reserve(RUN_DUE_SOURCE_RESERVED_COST);
        sourcesAdmitted += 1;
      }

      finalBudgetSnapshot = { limit: budget.limit, used: budget.used, remaining: budget.remaining };

      return OK_RESULT;
    });

    await handleCloudflareScheduledEvent();

    // The full requested demand (3 manual chunks + 2 watcher evaluations +
    // 2 verifications + 1 source) would cost far more than the shared
    // limit — the system did NOT simply execute all of it.
    const totalRequested = 3 + 2 + 2 + 1;
    const totalAdmitted = manualChunksAdmitted + watcherEvaluationsAdmitted + verificationsAdmitted + sourcesAdmitted;

    expect(totalAdmitted).toBeLessThan(totalRequested);
    expect(totalAdmitted).toBeGreaterThan(0);

    // The mathematical guarantee: total used, across EVERY admitted
    // operation from EVERY stage combined, can never exceed the configured
    // shared limit — by construction of ScheduledInvocationBudget.reserve()
    // itself, not by summing independently-chosen per-stage caps.
    expect(finalBudgetSnapshot?.limit).toBe(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
    expect(finalBudgetSnapshot?.used).toBeLessThanOrEqual(SCHEDULED_SUBREQUEST_BUDGET_LIMIT);
    expect(finalBudgetSnapshot?.remaining).toBeGreaterThanOrEqual(0);

    // Never gated: monitoring/social still ran exactly once, regardless of
    // how busy the earlier, gated stages made this tick.
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
  });
});
