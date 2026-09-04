import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, claimQueuedImportRunMock, runRegisteredSourceMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  claimQueuedImportRunMock: vi.fn(),
  runRegisteredSourceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion", () => ({ claimQueuedImportRun: claimQueuedImportRunMock }));
vi.mock("@/operations/imports/run-source", () => ({ runRegisteredSource: runRegisteredSourceMock }));

import { runQueuedManualCollections } from "./run-queued-manual-collections";
import { MAX_WEBSITE_CHUNKS_PER_TICK, WEBSITE_WORK_BUDGET_MS } from "./config";
import { createScheduledInvocationBudget, MANUAL_COLLECTION_CHUNK_RESERVED_COST } from "./scheduled-invocation-budget";

function mockQueuedRows(rows: Record<string, unknown>[]) {
  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        order: () => ({
          limit: () => Promise.resolve({ data: rows, error: null }),
        }),
      }),
    }),
  }));
}

const WEB_CRAWL_ROW = {
  id: "run-1",
  data_source_id: "source-1",
  data_source: { slug: "example-retailer-site", name: "Example Retailer", source_type: "web-crawl" },
};

/** One RunSourceOutcome-shaped resolved value for the mocked runRegisteredSource — every field a real chunk always carries, with `moreChunksRemain` set per scenario. */
function chunkResult(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    status: "ok",
    sourceId: "source-1",
    sourceSlug: "example-retailer-site",
    sourceName: "Example Retailer",
    importRunId: "run-1",
    importStatus: "succeeded",
    received: 5,
    processed: 5,
    created: 5,
    updated: 0,
    rejected: 0,
    errorCount: 0,
    dealEvaluation: { status: "skipped" },
    moreChunksRemain: false,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runQueuedManualCollections", () => {
  it("returns an empty, ok summary when nothing is queued", async () => {
    mockQueuedRows([]);

    const result = await runQueuedManualCollections();

    expect(result).toEqual({ status: "ok", summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] } });
    expect(claimQueuedImportRunMock).not.toHaveBeenCalled();
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
  });

  it("returns status error when the queued-request query itself fails", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) }),
    }));

    expect(await runQueuedManualCollections()).toEqual({ status: "error" });
  });

  it("ignores a queued row belonging to a non-web-crawl source (defensive scoping)", async () => {
    mockQueuedRows([
      { id: "run-2", data_source_id: "source-2", data_source: { slug: "shopee-my", name: "Shopee MY", source_type: "api" } },
    ]);

    const result = await runQueuedManualCollections();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(0);
    expect(claimQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("claims a queued web-crawl request and calls runRegisteredSource with the existing run id — the resumed run reuses the SAME row, never a second one", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue({
      status: "ok",
      sourceId: "source-1",
      sourceSlug: "example-retailer-site",
      sourceName: "Example Retailer",
      importRunId: "run-1",
      importStatus: "succeeded",
      received: 3,
      processed: 3,
      created: 3,
      updated: 0,
      rejected: 0,
      errorCount: 0,
      dealEvaluation: { status: "skipped" },
    });

    const result = await runQueuedManualCollections();

    expect(claimQueuedImportRunMock).toHaveBeenCalledWith("run-1");
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("source-1", { existingRunId: "run-1" });
    expect(result).toEqual({
      status: "ok",
      summary: {
        checked: 1,
        claimed: 1,
        succeeded: 1,
        failed: 0,
        cancelled: 0,
        errors: 0,
        results: [{ sourceId: "source-1", sourceSlug: "example-retailer-site", sourceName: "Example Retailer", outcome: "succeeded", importRunId: "run-1" }],
      },
    });
  });

  it("records a failed collection safely without throwing, and never calls it succeeded", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue({
      status: "ok",
      sourceId: "source-1",
      sourceSlug: "example-retailer-site",
      sourceName: "Example Retailer",
      importRunId: "run-1",
      importStatus: "failed",
      received: 0,
      processed: 0,
      created: 0,
      updated: 0,
      rejected: 0,
      errorCount: 1,
      dealEvaluation: { status: "skipped" },
    });

    const result = await runQueuedManualCollections();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.failed).toBe(1);
    expect(result.summary.succeeded).toBe(0);
  });

  it("skips a request whose claim is lost (already claimed by another invocation, or recovered by an admin) without calling runRegisteredSource", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(false);

    const result = await runQueuedManualCollections();

    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.results[0]).toMatchObject({ outcome: "claim_lost" });
    expect(result.summary.claimed).toBe(0);
  });

  it("never throws when runRegisteredSource itself throws unexpectedly", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockRejectedValue(new Error("unexpected"));

    const result = await runQueuedManualCollections();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.results[0]).toMatchObject({ outcome: "run_error" });
    expect(result.summary.errors).toBe(1);
  });
});

describe("runQueuedManualCollections — multi-chunk work loop (production speed-up)", () => {
  it("processes multiple chunks of the SAME row in one tick, re-claiming it each time, while it keeps reporting more chunks remain", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: true }))
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: true }))
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: false }));

    // This test exercises the LOCAL count/time-budget mechanism only — give
    // the shared budget enough room for all 3 chunks so it never becomes
    // the binding constraint here (that's covered by its own describe block).
    const result = await runQueuedManualCollections(createScheduledInvocationBudget(3 * MANUAL_COLLECTION_CHUNK_RESERVED_COST));

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(3);
    expect(claimQueuedImportRunMock).toHaveBeenCalledTimes(3);
    // Every call re-claims and resumes the EXACT same row — never a second row/run id.
    for (let i = 1; i <= 3; i += 1) {
      expect(claimQueuedImportRunMock).toHaveBeenNthCalledWith(i, "run-1");
      expect(runRegisteredSourceMock).toHaveBeenNthCalledWith(i, "source-1", { existingRunId: "run-1" });
    }

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(3);
  });

  it("marks the final chunk succeeded and stops the loop instead of re-claiming again", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: true }))
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: false }));

    const result = await runQueuedManualCollections(createScheduledInvocationBudget(2 * MANUAL_COLLECTION_CHUNK_RESERVED_COST));

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.results.at(-1)).toMatchObject({ outcome: "succeeded" });
    expect(result.summary.succeeded).toBe(2); // both chunks individually report a succeeded ingestion outcome — a per-chunk count, unrelated to which one was final (unchanged pre-existing semantics, see run-source.ts).
  });

  it("respects MAX_WEBSITE_CHUNKS_PER_TICK even when every chunk keeps reporting more remain and the time budget has room left", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue(chunkResult({ moreChunksRemain: true }));

    const result = await runQueuedManualCollections(createScheduledInvocationBudget(MAX_WEBSITE_CHUNKS_PER_TICK * MANUAL_COLLECTION_CHUNK_RESERVED_COST));

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(MAX_WEBSITE_CHUNKS_PER_TICK);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(MAX_WEBSITE_CHUNKS_PER_TICK);
    // The cap stopped the loop, not exhaustion of work — this row still had
    // more chunks remaining and is simply left `queued` (run-source.ts's own
    // responsibility, already covered there) for the next scheduler tick.
  });

  it("the authoritative time budget stops the loop from starting another chunk, even with chunks remaining under the count cap", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue(chunkResult({ moreChunksRemain: true }));

    const realNow = Date.now();
    let call = 0;

    // Call 1 = tickStartedAt. Call 2 = the budget check before the FIRST
    // chunk (must still be within budget, so that chunk is allowed to
    // start). Call 3+ = the budget check before every chunk after that —
    // jumped past WEBSITE_WORK_BUDGET_MS, so no second chunk is ever
    // started even though moreChunksRemain keeps coming back true and the
    // MAX_WEBSITE_CHUNKS_PER_TICK count cap has not been reached.
    vi.spyOn(Date, "now").mockImplementation(() => {
      call += 1;

      return call <= 2 ? realNow : realNow + WEBSITE_WORK_BUDGET_MS + 1;
    });

    const result = await runQueuedManualCollections();

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(1);

    vi.restoreAllMocks();
  });

  it("moves on to the next distinct queued row once the current one finishes, within the same tick's shared budget/cap", async () => {
    const secondRow = {
      id: "run-2",
      data_source_id: "source-2",
      data_source: { slug: "another-retailer-site", name: "Another Retailer", source_type: "web-crawl" },
    };

    mockQueuedRows([WEB_CRAWL_ROW, secondRow]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock
      .mockResolvedValueOnce(chunkResult({ moreChunksRemain: false }))
      .mockResolvedValueOnce(chunkResult({ sourceId: "source-2", importRunId: "run-2", moreChunksRemain: false }));

    const result = await runQueuedManualCollections(createScheduledInvocationBudget(2 * MANUAL_COLLECTION_CHUNK_RESERVED_COST));

    expect(claimQueuedImportRunMock).toHaveBeenNthCalledWith(1, "run-1");
    expect(claimQueuedImportRunMock).toHaveBeenNthCalledWith(2, "run-2");
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(2);
  });

  it("crash/resume: a row left mid-collection (cap reached, more chunks remain) is picked up fresh and re-claimed on the NEXT invocation, exactly like a brand-new queued row", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue(chunkResult({ moreChunksRemain: true }));

    // Invocation 1 ("tick N"): hits the count cap with the row still unfinished.
    const first = await runQueuedManualCollections(createScheduledInvocationBudget(MAX_WEBSITE_CHUNKS_PER_TICK * MANUAL_COLLECTION_CHUNK_RESERVED_COST));

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(MAX_WEBSITE_CHUNKS_PER_TICK);
    expect(first.status).toBe("ok");

    vi.clearAllMocks();
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValueOnce(chunkResult({ moreChunksRemain: false }));

    // Invocation 2 ("tick N+1", a fresh Worker invocation — indistinguishable
    // from one that resumes after the previous invocation crashed mid-chunk):
    // the row is claimed again from scratch via the exact same atomic claim,
    // and this time finishes.
    const second = await runQueuedManualCollections();

    expect(claimQueuedImportRunMock).toHaveBeenCalledWith("run-1");
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("source-1", { existingRunId: "run-1" });
    expect(second.status).toBe("ok");
    if (second.status !== "ok") return;
    expect(second.summary.results[0]).toMatchObject({ outcome: "succeeded" });
  });
});

describe("runQueuedManualCollections — participates in the shared ScheduledInvocationBudget (subrequest-exhaustion hardening, whole-invocation follow-up)", () => {
  it("processes zero chunks when the shared budget cannot afford even one — the row stays queued for the next tick", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue(chunkResult({ moreChunksRemain: true }));
    const scheduledBudget = createScheduledInvocationBudget(MANUAL_COLLECTION_CHUNK_RESERVED_COST - 1);

    const result = await runQueuedManualCollections(scheduledBudget);

    expect(claimQueuedImportRunMock).not.toHaveBeenCalled();
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(0);
    expect(scheduledBudget.used).toBe(0);
  });

  it("stops starting new chunks once the shared budget is spent, even though MAX_WEBSITE_CHUNKS_PER_TICK and the time budget still have room", async () => {
    mockQueuedRows([WEB_CRAWL_ROW]);
    claimQueuedImportRunMock.mockResolvedValue(true);
    runRegisteredSourceMock.mockResolvedValue(chunkResult({ moreChunksRemain: true }));
    // Room for exactly ONE chunk, never MAX_WEBSITE_CHUNKS_PER_TICK (>1).
    const scheduledBudget = createScheduledInvocationBudget(MANUAL_COLLECTION_CHUNK_RESERVED_COST);

    const result = await runQueuedManualCollections(scheduledBudget);

    expect(runRegisteredSourceMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(1);
    expect(scheduledBudget.used).toBe(MANUAL_COLLECTION_CHUNK_RESERVED_COST);
    expect(scheduledBudget.remaining).toBe(0);
  });
});
