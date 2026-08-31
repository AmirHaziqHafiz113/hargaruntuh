import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, checkWebCrawlMonitoringReadinessMock, findInFlightRunIdMock, createQueuedImportRunMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  checkWebCrawlMonitoringReadinessMock: vi.fn(),
  findInFlightRunIdMock: vi.fn(),
  createQueuedImportRunMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/monitoring-readiness", () => ({
  checkWebCrawlMonitoringReadiness: checkWebCrawlMonitoringReadinessMock,
}));
vi.mock("@/operations/imports/run-source", () => ({ findInFlightRunId: findInFlightRunIdMock }));
vi.mock("@/ingestion", () => ({ createQueuedImportRun: createQueuedImportRunMock }));

import { requestProductCollection } from "./collect-runner";

function mockSourceRow(row: Record<string, unknown> | null) {
  fromSpy.mockImplementation(() => ({
    select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error: null }) }) }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requestProductCollection", () => {
  it("returns not_found for a missing source, without ever checking readiness or queueing", async () => {
    mockSourceRow(null);

    const result = await requestProductCollection("missing");

    expect(result).toEqual({ status: "not_found" });
    expect(checkWebCrawlMonitoringReadinessMock).not.toHaveBeenCalled();
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("returns not_web_crawl for a source of a different type", async () => {
    mockSourceRow({ id: "s1", source_type: "api", configuration: {} });

    expect(await requestProductCollection("s1")).toEqual({ status: "not_web_crawl" });
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("returns invalid_configuration when configuration does not parse, without queueing", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: { version: 1 } });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({ status: "invalid_configuration" });

    expect(await requestProductCollection("s1")).toEqual({ status: "invalid_configuration" });
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("returns no_products_discovered when no product pages exist yet, without queueing", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: {} });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({ status: "no_products_discovered", configuration: {} });

    expect(await requestProductCollection("s1")).toEqual({ status: "no_products_discovered" });
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("returns marketplace_missing (without queueing) when the source has no marketplace configured", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: null });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });

    const result = await requestProductCollection("s1");

    expect(result).toEqual({ status: "marketplace_missing" });
    expect(findInFlightRunIdMock).not.toHaveBeenCalled();
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("returns already_queued (and does not create a second row) when a collection is already queued or running", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    findInFlightRunIdMock.mockResolvedValue("existing-run-1");

    const result = await requestProductCollection("s1");

    expect(result).toEqual({ status: "already_queued", importRunId: "existing-run-1" });
    expect(createQueuedImportRunMock).not.toHaveBeenCalled();
  });

  it("queues a new run and returns immediately, without performing any collection itself", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    findInFlightRunIdMock.mockResolvedValue(null);
    createQueuedImportRunMock.mockResolvedValue("new-run-1");

    const result = await requestProductCollection("s1");

    expect(result).toEqual({ status: "queued", importRunId: "new-run-1" });
    expect(createQueuedImportRunMock).toHaveBeenCalledWith("s1");
  });

  it("returns a safe error when queueing itself throws", async () => {
    mockSourceRow({ id: "s1", source_type: "web-crawl", configuration: {}, marketplace_id: "m1" });
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    findInFlightRunIdMock.mockResolvedValue(null);
    createQueuedImportRunMock.mockRejectedValue(new Error("db unavailable"));

    expect(await requestProductCollection("s1")).toEqual({ status: "error" });
  });
});
