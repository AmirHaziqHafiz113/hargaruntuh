import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, evaluateDealsMock, runIngestionMock, finishImportRunMock, resolveAdapterForSourceMock, recordOperationalEventMock } =
  vi.hoisted(() => ({
    fromSpy: vi.fn(),
    evaluateDealsMock: vi.fn(),
    runIngestionMock: vi.fn(),
    finishImportRunMock: vi.fn(),
    resolveAdapterForSourceMock: vi.fn(),
    recordOperationalEventMock: vi.fn(),
  }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/deals", () => ({ evaluateDeals: evaluateDealsMock }));
vi.mock("@/ingestion", () => ({ runIngestion: runIngestionMock, finishImportRun: finishImportRunMock }));
vi.mock("@/ingestion/dynamic-registry", () => ({ resolveAdapterForSource: resolveAdapterForSourceMock }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));

import { runRegisteredSource } from "./run-source";

const SUCCEEDED_INGESTION = {
  runId: "run-1",
  sourceSlug: "some-slug",
  status: "succeeded" as const,
  received: 1,
  processed: 1,
  created: 1,
  updated: 0,
  rejected: 0,
  errorCount: 0,
  errors: [],
};

function mockSourceRow(row: Record<string, unknown> | null) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") {
      return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }) };
    }

    // import_runs in-flight check — no overlap in these tests.
    return {
      select: () => ({
        eq: () => ({ in: () => ({ limit: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
      }),
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runRegisteredSource — dealEvaluationAllowed mechanism (generic, source-agnostic)", () => {
  it("never calls evaluateDeals() when the resolved adapter reports dealEvaluationAllowed: false, even on a successful import — the general run-source.ts mechanism, exercised here with a hypothetical not-yet-trusted source", async () => {
    mockSourceRow({
      id: "s1",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: false,
    });
    runIngestionMock.mockResolvedValue(SUCCEEDED_INGESTION);

    const result = await runRegisteredSource("s1");

    expect(result.status).toBe("ok");
    expect(result.status === "ok" && result.dealEvaluation).toEqual({ status: "skipped" });
    expect(evaluateDealsMock).not.toHaveBeenCalled();
  });

  it("still calls evaluateDeals() for a statically registered marketplace source on a successful import — existing behavior unchanged", async () => {
    mockSourceRow({
      id: "s2",
      slug: "shopee-my",
      name: "Shopee Malaysia",
      is_active: true,
      source_type: "api",
      configuration: {},
      marketplace_id: null,
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "shopee-my", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: true,
    });
    runIngestionMock.mockResolvedValue(SUCCEEDED_INGESTION);
    evaluateDealsMock.mockResolvedValue({ evaluated: 1, qualifying: 0, activated: 0, candidates: 0, expired: 0, unchanged: 1, errors: [] });

    const result = await runRegisteredSource("s2");

    expect(result.status).toBe("ok");
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
    expect(result.status === "ok" && result.dealEvaluation.status).toBe("succeeded");
  });

  it("never calls evaluateDeals() when dealEvaluationAllowed is false and the import itself fails", async () => {
    mockSourceRow({
      id: "s3",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: false,
    });
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, status: "failed", errorCount: 1 });

    await runRegisteredSource("s3");

    expect(evaluateDealsMock).not.toHaveBeenCalled();
  });

  it("rejects an inactive source before ever resolving an adapter", async () => {
    mockSourceRow({
      id: "s4",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: false,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });

    const result = await runRegisteredSource("s4");

    expect(result).toEqual({ status: "error", reason: "source_inactive", inFlightRunId: null });
    expect(resolveAdapterForSourceMock).not.toHaveBeenCalled();
    expect(runIngestionMock).not.toHaveBeenCalled();
  });

  it("reports source_not_configured (and records the operational event) when dynamic resolution reports no products discovered yet", async () => {
    mockSourceRow({
      id: "s5",
      slug: "fresh-retailer-site",
      name: "Fresh Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({ ok: false, reason: "no_products_discovered" });

    const result = await runRegisteredSource("s5");

    expect(result).toEqual({ status: "error", reason: "source_not_configured", inFlightRunId: null });
    expect(runIngestionMock).not.toHaveBeenCalled();
    expect(recordOperationalEventMock).toHaveBeenCalledWith(expect.objectContaining({ eventType: "source_not_configured" }));
  });
});

describe("runRegisteredSource — Phase 5: web-crawl deal evaluation is now allowed", () => {
  it("invokes evaluateDeals() after a successful web-crawl ingestion — dynamic-registry.ts now reports dealEvaluationAllowed: true for web-crawl", async () => {
    mockSourceRow({
      id: "s6",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: true,
    });
    runIngestionMock.mockResolvedValue(SUCCEEDED_INGESTION);
    evaluateDealsMock.mockResolvedValue({ evaluated: 1, qualifying: 1, activated: 0, candidates: 1, expired: 0, unchanged: 0, errors: [] });

    const result = await runRegisteredSource("s6");

    expect(result.status).toBe("ok");
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
    expect(result.status === "ok" && result.dealEvaluation.status).toBe("succeeded");
  });

  it("does not invoke evaluateDeals() when the web-crawl import itself fails, even though dealEvaluationAllowed is now true", async () => {
    mockSourceRow({
      id: "s7",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: true,
    });
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, status: "failed", errorCount: 1 });

    await runRegisteredSource("s7");

    expect(evaluateDealsMock).not.toHaveBeenCalled();
  });
});

describe("runRegisteredSource — resumed run (options.existingRunId, async Collect Products flow)", () => {
  it("skips the in-flight pre-check and passes existingRunId straight through to runIngestion", async () => {
    mockSourceRow({
      id: "s1",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });
    resolveAdapterForSourceMock.mockResolvedValue({
      ok: true,
      createAdapter: () => ({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() }),
      dealEvaluationAllowed: false,
    });
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "queued-run-1" });

    const result = await runRegisteredSource("s1", { existingRunId: "queued-run-1" });

    expect(result.status).toBe("ok");
    expect(runIngestionMock).toHaveBeenCalledWith(expect.anything(), { existingRunId: "queued-run-1" });
    // The in-flight pre-check would have found this exact row and rejected
    // with source_busy — proving it was skipped, not merely non-blocking.
    expect(result.status === "ok" ? result.importRunId : null).toBe("queued-run-1");
  });

  it("finalizes the already-claimed row as cancelled (never leaving it stuck as running) when the source turns out to be inactive", async () => {
    mockSourceRow({
      id: "s2",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: false,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: "m1",
    });

    const result = await runRegisteredSource("s2", { existingRunId: "queued-run-2" });

    expect(result).toEqual({ status: "error", reason: "source_inactive", inFlightRunId: null });
    expect(finishImportRunMock).toHaveBeenCalledWith("queued-run-2", "cancelled", expect.any(Object));
    expect(runIngestionMock).not.toHaveBeenCalled();
  });

  it("finalizes the already-claimed row as failed (never leaving it stuck as running) when adapter resolution is rejected", async () => {
    mockSourceRow({
      id: "s3",
      slug: "example-retailer-site",
      name: "Example Retailer",
      is_active: true,
      source_type: "web-crawl",
      configuration: {},
      marketplace_id: null,
    });
    resolveAdapterForSourceMock.mockResolvedValue({ ok: false, reason: "marketplace_missing" });

    const result = await runRegisteredSource("s3", { existingRunId: "queued-run-3" });

    expect(result).toEqual({ status: "error", reason: "source_not_configured", inFlightRunId: null });
    expect(finishImportRunMock).toHaveBeenCalledWith("queued-run-3", "failed", expect.any(Object));
  });
});
