import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fromSpy,
  evaluateDealsMock,
  runIngestionMock,
  finishImportRunMock,
  loadImportRunProgressMock,
  markImportRunResumableMock,
  recordFinalWebsiteCollectionProgressMock,
  resolveAdapterForSourceMock,
  recordOperationalEventMock,
} = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  evaluateDealsMock: vi.fn(),
  runIngestionMock: vi.fn(),
  finishImportRunMock: vi.fn(),
  loadImportRunProgressMock: vi.fn(),
  markImportRunResumableMock: vi.fn(),
  recordFinalWebsiteCollectionProgressMock: vi.fn(),
  resolveAdapterForSourceMock: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/deals", () => ({ evaluateDeals: evaluateDealsMock }));
vi.mock("@/ingestion", () => ({
  runIngestion: runIngestionMock,
  finishImportRun: finishImportRunMock,
  loadImportRunProgress: loadImportRunProgressMock,
  markImportRunResumable: markImportRunResumableMock,
  recordFinalWebsiteCollectionProgress: recordFinalWebsiteCollectionProgressMock,
}));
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
    expect(runIngestionMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ existingRunId: "queued-run-1" }));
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

function mockChunkedWebCrawlResolution(pagesExamined: number, totalEligiblePages: number) {
  resolveAdapterForSourceMock.mockResolvedValue({
    ok: true,
    dealEvaluationAllowed: true,
    chunked: true,
    createAdapter: (chunk: { progress: { pagesExamined: number; totalEligiblePages: number } }) => {
      chunk.progress.pagesExamined = pagesExamined;
      chunk.progress.totalEligiblePages = totalEligiblePages;

      return { sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() };
    },
  });
}

const WEB_CRAWL_SOURCE_ROW = {
  id: "s10",
  slug: "example-retailer-site",
  name: "Example Retailer",
  is_active: true,
  source_type: "web-crawl",
  configuration: {},
  marketplace_id: "m1",
};

describe("runRegisteredSource — resumable chunked website collection (production incident fix)", () => {
  it("resumes from the run's saved cursor for an existing run, rather than always starting at 0", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue({ cursor: 15, total: 50 });
    mockChunkedWebCrawlResolution(5, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "queued-run-10" });
    markImportRunResumableMock.mockResolvedValue(true);

    await runRegisteredSource("s10", { existingRunId: "queued-run-10" });

    expect(loadImportRunProgressMock).toHaveBeenCalledWith("queued-run-10");
    expect(markImportRunResumableMock).toHaveBeenCalledWith("queued-run-10", { cursor: 20, total: 50 });
  });

  it("starts at cursor 0 for a brand-new run (no existingRunId, nothing to load)", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    mockChunkedWebCrawlResolution(5, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "new-run-1" });
    markImportRunResumableMock.mockResolvedValue(true);

    await runRegisteredSource("s10");

    expect(loadImportRunProgressMock).not.toHaveBeenCalled();
    expect(markImportRunResumableMock).toHaveBeenCalledWith("new-run-1", { cursor: 5, total: 50 });
  });

  it("leaves an intermediate chunk resumable — never left 'succeeded' when more pages remain — and skips deal evaluation entirely", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue(null);
    mockChunkedWebCrawlResolution(5, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "run-mid" });
    markImportRunResumableMock.mockResolvedValue(true);

    const result = await runRegisteredSource("s10", { existingRunId: "run-mid" });

    expect(markImportRunResumableMock).toHaveBeenCalledWith("run-mid", { cursor: 5, total: 50 });
    expect(evaluateDealsMock).not.toHaveBeenCalled();
    expect(result.status === "ok" && result.dealEvaluation).toEqual({ status: "skipped" });
    // The multi-chunk work loop (run-queued-manual-collections.ts) reads
    // exactly this field to decide whether to immediately claim/process
    // another chunk of this SAME run within the same scheduler tick.
    expect(result.status === "ok" && result.moreChunksRemain).toBe(true);
  });

  it("marks the final chunk complete (leaves the terminal 'succeeded' status alone) and DOES evaluate deals once the whole batch is examined", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue({ cursor: 45, total: 50 });
    mockChunkedWebCrawlResolution(5, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "run-final" });
    evaluateDealsMock.mockResolvedValue({ evaluated: 1, qualifying: 0, activated: 0, candidates: 0, expired: 0, unchanged: 1, errors: [] });

    const result = await runRegisteredSource("s10", { existingRunId: "run-final" });

    expect(markImportRunResumableMock).not.toHaveBeenCalled();
    expect(recordFinalWebsiteCollectionProgressMock).toHaveBeenCalledWith("run-final", { cursor: 50, total: 50 });
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
    expect(result.status === "ok" && result.dealEvaluation.status).toBe("succeeded");
    expect(result.status === "ok" && result.moreChunksRemain).toBe(false);
  });

  it("treats zero pages examined (nothing left to look at) as the final chunk too, even if the recorded total is technically higher", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue({ cursor: 30, total: 50 });
    mockChunkedWebCrawlResolution(0, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "run-exhausted" });
    evaluateDealsMock.mockResolvedValue({ evaluated: 0, qualifying: 0, activated: 0, candidates: 0, expired: 0, unchanged: 0, errors: [] });

    await runRegisteredSource("s10", { existingRunId: "run-exhausted" });

    expect(markImportRunResumableMock).not.toHaveBeenCalled();
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
  });

  it("caps the planned total at MAX_PRODUCT_PAGES_PER_MONITORING_RUN even when the retailer has far more discovered product pages", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue({ cursor: 45, total: 50 });
    mockChunkedWebCrawlResolution(5, 187); // a big retailer — collector reports the RAW total
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "run-capped" });
    evaluateDealsMock.mockResolvedValue({ evaluated: 0, qualifying: 0, activated: 0, candidates: 0, expired: 0, unchanged: 0, errors: [] });

    await runRegisteredSource("s10", { existingRunId: "run-capped" });

    // 45 + 5 = 50, capped total is also 50 (min(187, 50)) — so this IS the final chunk, not chunk 10 of 38.
    expect(markImportRunResumableMock).not.toHaveBeenCalled();
    expect(recordFinalWebsiteCollectionProgressMock).toHaveBeenCalledWith("run-capped", { cursor: 50, total: 50 });
  });

  it("does not evaluate deals for a failed intermediate chunk", async () => {
    mockSourceRow(WEB_CRAWL_SOURCE_ROW);
    loadImportRunProgressMock.mockResolvedValue({ cursor: 0, total: 50 });
    mockChunkedWebCrawlResolution(5, 50);
    runIngestionMock.mockResolvedValue({ ...SUCCEEDED_INGESTION, runId: "run-failed", status: "failed" });

    const result = await runRegisteredSource("s10", { existingRunId: "run-failed" });

    expect(markImportRunResumableMock).not.toHaveBeenCalled();
    expect(evaluateDealsMock).not.toHaveBeenCalled();
    // A failed chunk is never treated as "more chunks remain" — the work
    // loop must not immediately re-claim and retry it in the same tick.
    expect(result.status === "ok" && result.moreChunksRemain).toBe(false);
  });

  it("leaves a non-chunked (static registry) source's flow completely untouched — no progress read/write of any kind", async () => {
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
      chunked: false,
    });
    runIngestionMock.mockResolvedValue(SUCCEEDED_INGESTION);
    evaluateDealsMock.mockResolvedValue({ evaluated: 1, qualifying: 0, activated: 0, candidates: 0, expired: 0, unchanged: 1, errors: [] });

    const result = await runRegisteredSource("s2");

    expect(loadImportRunProgressMock).not.toHaveBeenCalled();
    expect(markImportRunResumableMock).not.toHaveBeenCalled();
    expect(recordFinalWebsiteCollectionProgressMock).not.toHaveBeenCalled();
    expect(evaluateDealsMock).toHaveBeenCalledTimes(1);
    expect(result.status === "ok" && result.moreChunksRemain).toBe(false);
  });
});
