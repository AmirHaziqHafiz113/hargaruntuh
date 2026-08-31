import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, collectProductPreviewMock, checkWebCrawlMonitoringReadinessMock, runRegisteredSourceMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  collectProductPreviewMock: vi.fn(),
  checkWebCrawlMonitoringReadinessMock: vi.fn(),
  runRegisteredSourceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/collector", () => ({ collectProductPreview: collectProductPreviewMock }));
vi.mock("@/ingestion/adapters/web-crawl/monitoring-readiness", () => ({
  checkWebCrawlMonitoringReadiness: checkWebCrawlMonitoringReadinessMock,
}));
vi.mock("@/operations/imports/run-source", () => ({ runRegisteredSource: runRegisteredSourceMock }));

import { runProductCollection } from "./collect-runner";

function mockTables(sourceRow: Record<string, unknown> | null, marketplaceRow: Record<string, unknown> | null) {
  fromSpy.mockImplementation((table: string) => {
    const row = table === "data_sources" ? sourceRow : table === "marketplaces" ? marketplaceRow : null;

    return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }) };
  });
}

function previewItem(overrides: Partial<{ productOutcome: string; priceObservable: boolean; status: string }> = {}) {
  return { productOutcome: "confirmed_product", priceObservable: true, status: "ok", ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runProductCollection", () => {
  it("returns not_found for a missing source", async () => {
    mockTables(null, null);

    expect(await runProductCollection("missing")).toEqual({ status: "not_found" });
    expect(collectProductPreviewMock).not.toHaveBeenCalled();
    expect(runRegisteredSourceMock).not.toHaveBeenCalled();
  });

  it("returns not_web_crawl for a source of a different type", async () => {
    mockTables({ id: "s1", source_type: "api", configuration: {}, marketplace_id: "m1" }, null);

    expect(await runProductCollection("s1")).toEqual({ status: "not_web_crawl" });
  });

  it("returns invalid_configuration when configuration does not parse", async () => {
    mockTables({ id: "s1", source_type: "web-crawl", configuration: { version: 1 }, marketplace_id: "m1" }, null);
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({ status: "invalid_configuration" });

    expect(await runProductCollection("s1")).toEqual({ status: "invalid_configuration" });
  });

  it("returns no_products_discovered when no product pages exist yet", async () => {
    mockTables({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" }, null);
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({ status: "no_products_discovered", configuration: {} });

    expect(await runProductCollection("s1")).toEqual({ status: "no_products_discovered" });
  });

  it("returns marketplace_missing when the marketplace row cannot be found", async () => {
    mockTables({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" }, null);
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });

    expect(await runProductCollection("s1")).toEqual({ status: "marketplace_missing" });
  });

  it("runs the preview pass and the real ingestion pass, and summarizes the result", async () => {
    mockTables(
      { id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" },
      { slug: "example-retailer", name: "Example Retailer" }
    );
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    collectProductPreviewMock.mockResolvedValue({
      items: [
        previewItem({ status: "ok" }),
        previewItem({ status: "monitored", priceObservable: false }),
        previewItem({ productOutcome: "not_product", status: "extraction_failed", priceObservable: false }),
        previewItem({ status: "fetch_failed", priceObservable: false, productOutcome: "not_product" }),
      ],
      totalEligiblePages: 4,
    });
    runRegisteredSourceMock.mockResolvedValue({ status: "ok", importRunId: "run-1", importStatus: "succeeded", created: 1, updated: 0 });

    const result = await runProductCollection("s1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.summary).toMatchObject({
      pagesChecked: 4,
      confirmedProducts: 2,
      priceObservable: 1,
      skippedNoPrice: 1,
      extractionFailures: 1,
      errors: 1,
    });
    expect(result.ingestion).toEqual({ status: "ok", importRunId: "run-1", importStatus: "succeeded", created: 1, updated: 0 });
    expect(runRegisteredSourceMock).toHaveBeenCalledWith("s1");
  });

  it("flags a quality regression when confirmation rate collapses on a large-enough sample, without blocking ingestion", async () => {
    mockTables(
      { id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" },
      { slug: "example-retailer", name: "Example Retailer" }
    );
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    collectProductPreviewMock.mockResolvedValue({
      items: Array.from({ length: 10 }, () => previewItem({ productOutcome: "not_product", status: "extraction_failed", priceObservable: false })),
      totalEligiblePages: 10,
    });
    runRegisteredSourceMock.mockResolvedValue({ status: "ok", importRunId: "run-1", importStatus: "succeeded", created: 0, updated: 0 });

    const result = await runProductCollection("s1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.summary.qualityFlagged).toBe(true);
    expect(runRegisteredSourceMock).toHaveBeenCalled();
  });
});
