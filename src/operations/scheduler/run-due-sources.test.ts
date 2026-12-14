import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, claimSourceScheduleMock, runRegisteredSourceMock, recoverMock } = vi.hoisted(() => ({
  recoverMock: vi.fn(async () => ({ inspected: 0, recovered: 0, stillRunning: 0 })),
  fromSpy: vi.fn(),
  claimSourceScheduleMock: vi.fn(),
  runRegisteredSourceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./recover-stale-dedicated-run", () => ({ recoverStaleDedicatedRuns: recoverMock }));
vi.mock("./claim", () => ({ claimSourceSchedule: claimSourceScheduleMock }));
vi.mock("@/operations/imports/run-source", () => ({ runRegisteredSource: runRegisteredSourceMock }));
// The real static registry (src/ingestion/registry.ts) has exactly one
// entry (local-fixture), deliberately never schedulable — see due.test.ts's
// own comment. Stubbed here so an otherwise-eligible API/feed row can
// actually reach "claimed" in this test, same as due.test.ts's own
// ALWAYS_SCHEDULABLE fake.
vi.mock("@/ingestion/registry", () => ({ getSourceSchedulingCapability: () => ({ schedulable: true }) }));

import { findDueDedicatedSource, runDedicatedSource, runDueSources } from "./run-due-sources";
import { createScheduledInvocationBudget, RUN_DUE_SOURCE_RESERVED_COST } from "./scheduled-invocation-budget";

interface QueryBuilder {
  select: ReturnType<typeof vi.fn>;
  eq: ReturnType<typeof vi.fn>;
  neq: ReturnType<typeof vi.fn>;
  lte: ReturnType<typeof vi.fn>;
  order: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
}

function mockCandidateRows(rows: Record<string, unknown>[]): QueryBuilder {
  const builder = {} as QueryBuilder;

  builder.select = vi.fn(() => builder);
  builder.eq = vi.fn(() => builder);
  builder.neq = vi.fn(() => builder);
  builder.lte = vi.fn(() => builder);
  builder.order = vi.fn(() => builder);
  builder.limit = vi.fn().mockResolvedValue({ data: rows, error: null });

  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") return builder;

    throw new Error(`unexpected table ${table}`);
  });

  return builder;
}

const NOW = new Date("2026-08-27T10:00:00.000Z");

const WEB_CRAWL_ROW = {
  id: "source-web-1",
  slug: "example-retailer-site",
  name: "Example Retailer",
  source_type: "web-crawl",
  is_active: true,
  schedule_enabled: true,
  schedule_interval_minutes: 60,
  next_run_at: "2026-08-27T09:00:00.000Z",
};

const API_ROW = {
  id: "source-api-1",
  slug: "shopee-affiliate-feed",
  name: "Shopee",
  source_type: "api",
  is_active: true,
  schedule_enabled: true,
  schedule_interval_minutes: 60,
  next_run_at: "2026-08-27T09:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runDueSources — web-crawl exclusivity (Part 17): the AI Scout + deal watcher is the ONLY automatic website acquisition path", () => {
  it("queries data_sources with an explicit source_type != 'web-crawl' filter", async () => {
    const builder = mockCandidateRows([]);

    await runDueSources(NOW);

    expect(builder.neq).toHaveBeenCalledWith("source_type", "web-crawl");
  });

  it("never claims or runs a web-crawl row, even with schedule_enabled=true and an otherwise-due schedule, if one somehow reached the candidate set — isSourceDueToRun's own explicit sourceType guard is the second, independent line of defense", async () => {
    mockCandidateRows([WEB_CRAWL_ROW]);

    const result = await runDueSources(NOW);

    expect(claimSourceScheduleMock).not.toHaveBeenCalled();
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.summary.due).toBe(0);
    }
  });

  it("an API/feed source with schedule_enabled=true is still selected and run normally — only web-crawl is excluded", async () => {
    mockCandidateRows([API_ROW]);
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockResolvedValue({
      status: "ok",
      sourceId: "source-api-1",
      sourceSlug: "shopee-affiliate-feed",
      sourceName: "Shopee",
      importRunId: "run-1",
      importStatus: "succeeded",
      received: 1,
      processed: 1,
      created: 1,
      updated: 0,
      rejected: 0,
      errorCount: 0,
      dealEvaluation: { status: "skipped" },
      moreChunksRemain: false,
    });

    const result = await runDueSources(NOW);

    expect(claimSourceScheduleMock).toHaveBeenCalledTimes(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("source-api-1", { trigger: "scheduled" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.summary.succeeded).toBe(1);
    }
  });
});

describe("runDueSources — participates in the shared ScheduledInvocationBudget (subrequest-exhaustion hardening, whole-invocation follow-up)", () => {
  it("a due source is never claimed when the shared budget cannot afford RUN_DUE_SOURCE_RESERVED_COST — deferred as 'not_due', schedule left untouched", async () => {
    mockCandidateRows([API_ROW]);
    const scheduledBudget = createScheduledInvocationBudget(RUN_DUE_SOURCE_RESERVED_COST - 1);

    const result = await runDueSources(NOW, scheduledBudget);

    expect(claimSourceScheduleMock).not.toHaveBeenCalled();
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.summary.due).toBe(0);
    }
    // Never spent — the reservation was refused, not partially taken.
    expect(scheduledBudget.used).toBe(0);
  });

  it("a second due source is deferred once the shared budget is exhausted by the first, even though both are otherwise due and claimable", async () => {
    const secondRow = { ...API_ROW, id: "source-api-2", slug: "lazada-affiliate-feed", name: "Lazada" };

    mockCandidateRows([API_ROW, secondRow]);
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockResolvedValue({
      status: "ok",
      sourceId: "source-api-1",
      sourceSlug: "shopee-affiliate-feed",
      sourceName: "Shopee",
      importRunId: "run-1",
      importStatus: "succeeded",
      received: 1,
      processed: 1,
      created: 1,
      updated: 0,
      rejected: 0,
      errorCount: 0,
      dealEvaluation: { status: "skipped" },
      moreChunksRemain: false,
    });
    // Room for exactly ONE source's reservation, never two.
    const scheduledBudget = createScheduledInvocationBudget(RUN_DUE_SOURCE_RESERVED_COST);

    const result = await runDueSources(NOW, scheduledBudget);

    expect(claimSourceScheduleMock).toHaveBeenCalledTimes(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("source-api-1", { trigger: "scheduled" });
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.summary.succeeded).toBe(1);
      expect(result.summary.due).toBe(1);
    }
    expect(scheduledBudget.used).toBe(RUN_DUE_SOURCE_RESERVED_COST);
    expect(scheduledBudget.remaining).toBe(0);
  });
});

describe("runDueSources — candidate query failure", () => {
  it("returns status error without throwing", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            neq: () => ({
              lte: () => ({
                order: () => ({
                  limit: () => Promise.resolve({ data: null, error: { message: "boom" } }),
                }),
              }),
            }),
          }),
        }),
      }),
    }));

    expect(await runDueSources(NOW)).toEqual({ status: "error" });
  });
});

describe("dedicated scheduled source (shopee-my, daily)", () => {
  const SHOPEE_ROW = {
    id: "source-shopee",
    slug: "shopee-my",
    name: "Shopee Malaysia",
    source_type: "api",
    is_active: true,
    schedule_enabled: true,
    schedule_interval_minutes: 1440,
    next_run_at: "2026-08-27T09:00:00.000Z",
  };
  const OK_RUN = {
    status: "ok",
    sourceId: "source-shopee",
    sourceSlug: "shopee-my",
    sourceName: "Shopee Malaysia",
    importRunId: "run-1",
    importStatus: "succeeded",
    received: 1,
    processed: 1,
    created: 1,
    updated: 0,
    rejected: 0,
    errorCount: 0,
    dealEvaluation: { status: "skipped" },
    moreChunksRemain: false,
  };

  it("findDueDedicatedSource picks only a DUE dedicated source (disabled / not-yet-due / other slugs are ignored)", () => {
    expect(findDueDedicatedSource([SHOPEE_ROW], NOW)?.slug).toBe("shopee-my");
    expect(findDueDedicatedSource([{ ...SHOPEE_ROW, schedule_enabled: false }], NOW)).toBeNull();
    expect(findDueDedicatedSource([{ ...SHOPEE_ROW, next_run_at: "2026-08-28T09:00:00.000Z" }], NOW)).toBeNull();
    expect(findDueDedicatedSource([{ ...SHOPEE_ROW, slug: "other-api" }], NOW)).toBeNull();
  });

  it("recovers a stale in-flight run BEFORE the claim, and recovery alone never runs the source", async () => {
    claimSourceScheduleMock.mockResolvedValue("lost");

    await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(recoverMock).toHaveBeenCalledWith(SHOPEE_ROW, NOW);
    expect(recoverMock.mock.invocationCallOrder[0]).toBeLessThan(claimSourceScheduleMock.mock.invocationCallOrder[0]);
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
  });

  it("claims the occurrence first (next_run_at advances one day from the slot), then runs once, marked as scheduled", async () => {
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockResolvedValue(OK_RUN);

    const result = await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(claimSourceScheduleMock).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: "source-shopee", expectedNextRunAt: SHOPEE_ROW.next_run_at, newNextRunAt: "2026-08-28T09:00:00.000Z" })
    );
    expect(claimSourceScheduleMock.mock.invocationCallOrder[0]).toBeLessThan(runRegisteredSourceMock.mock.invocationCallOrder[0]);
    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("source-shopee", { trigger: "scheduled" });
    expect(result.status === "ok" && result.summary.succeeded).toBe(1);
  });

  it("DUPLICATE CRON TRIGGERS: when another invocation already won the occurrence, the claim is lost and NO second Apify run starts", async () => {
    claimSourceScheduleMock.mockResolvedValue("lost");

    const result = await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
    expect(result.status === "ok" && result.summary.results[0].outcome).toBe("claim_lost");
  });

  it("a claim error never runs the source either (fail closed)", async () => {
    claimSourceScheduleMock.mockResolvedValue("error");

    await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
  });

  it("an import still in flight reports 'busy'; the schedule already advanced, so there is NO immediate retry on the next minute", async () => {
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockResolvedValue({ status: "error", reason: "source_busy", inFlightRunId: "run-old" });

    const result = await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(result.status === "ok" && result.summary.busy).toBe(1);
    expect(claimSourceScheduleMock.mock.calls[0][0].newNextRunAt).toBe("2026-08-28T09:00:00.000Z");
    // The next minute's tick reads the advanced next_run_at: the source is no longer due.
    expect(findDueDedicatedSource([{ ...SHOPEE_ROW, next_run_at: "2026-08-28T09:00:00.000Z" }], new Date("2026-08-27T10:01:00.000Z"))).toBeNull();
  });

  it("a failed run (provider failure, budget exhausted, request_meter_blind) is not retried before the next daily slot", async () => {
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockResolvedValue({ ...OK_RUN, importStatus: "failed", errorCount: 1 });

    const result = await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(result.status === "ok" && result.summary.failed).toBe(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
    expect(findDueDedicatedSource([{ ...SHOPEE_ROW, next_run_at: claimSourceScheduleMock.mock.calls[0][0].newNextRunAt }], new Date("2026-08-27T10:01:00.000Z"))).toBeNull();
  });

  it("a run that throws unexpectedly is contained (run_error), never retried", async () => {
    claimSourceScheduleMock.mockResolvedValue("claimed");
    runRegisteredSourceMock.mockRejectedValue(new Error("boom"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await runDedicatedSource(SHOPEE_ROW, NOW);

    expect(result.status === "ok" && result.summary.errors).toBe(1);
    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
  });
});
