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
