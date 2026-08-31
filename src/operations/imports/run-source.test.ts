import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, evaluateDealsMock, runIngestionMock, resolveAdapterForSourceMock, recordOperationalEventMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  evaluateDealsMock: vi.fn(),
  runIngestionMock: vi.fn(),
  resolveAdapterForSourceMock: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/deals", () => ({ evaluateDeals: evaluateDealsMock }));
vi.mock("@/ingestion", () => ({ runIngestion: runIngestionMock }));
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

describe("runRegisteredSource — deal-evaluation isolation (task item 7)", () => {
  it("never calls evaluateDeals() for a dynamically-resolved web-crawl source, even on a successful import", async () => {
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

  it("never calls evaluateDeals() for a web-crawl source even when the import itself fails", async () => {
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
