import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, discoverRetailerSiteMock, recordOperationalEventMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  discoverRetailerSiteMock: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/discover", () => ({ discoverRetailerSite: discoverRetailerSiteMock }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));

import { runRetailerDiscovery } from "./discovery-runner";

function mockSource(row: { id: string; source_type: string; configuration: unknown } | null) {
  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: row, error: null }),
      }),
    }),
  }));
}

const EMPTY_SUCCESS_RESULT = {
  pagesDiscovered: 3,
  pagesInserted: 3,
  pagesUpdated: 0,
  blockedByRobots: 0,
  productCandidates: 1,
  categoryCandidates: 1,
  saleCandidates: 1,
  rootScopeUrlsSeen: 3,
  rootScopeUrlsAccepted: 3,
  rootScopeUrlsRejected: 0,
  errors: [],
};

const RUN_LEVEL_FAILURE_RESULT = {
  pagesDiscovered: 0,
  pagesInserted: 0,
  pagesUpdated: 0,
  blockedByRobots: 0,
  productCandidates: 0,
  categoryCandidates: 0,
  saleCandidates: 0,
  rootScopeUrlsSeen: 0,
  rootScopeUrlsAccepted: 0,
  rootScopeUrlsRejected: 0,
  errors: [{ stage: "robots" as const, url: "https://www.example.com/robots.txt", message: "robots.txt could not be confirmed" }],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runRetailerDiscovery", () => {
  it("returns not_found for an unknown source id", async () => {
    mockSource(null);

    const result = await runRetailerDiscovery("missing-id");

    expect(result).toEqual({ status: "not_found" });
    expect(discoverRetailerSiteMock).not.toHaveBeenCalled();
  });

  it("returns not_web_crawl for a source of a different type", async () => {
    mockSource({ id: "source-1", source_type: "api", configuration: {} });

    const result = await runRetailerDiscovery("source-1");

    expect(result).toEqual({ status: "not_web_crawl" });
    expect(discoverRetailerSiteMock).not.toHaveBeenCalled();
  });

  it("returns invalid_configuration when configuration does not parse", async () => {
    mockSource({ id: "source-1", source_type: "web-crawl", configuration: { version: 1 } });

    const result = await runRetailerDiscovery("source-1");

    expect(result).toEqual({ status: "invalid_configuration" });
    expect(discoverRetailerSiteMock).not.toHaveBeenCalled();
  });

  it("calls discoverRetailerSite with the resolved target on a valid web-crawl source", async () => {
    mockSource({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    discoverRetailerSiteMock.mockResolvedValue(EMPTY_SUCCESS_RESULT);

    const result = await runRetailerDiscovery("source-1");

    expect(discoverRetailerSiteMock).toHaveBeenCalledWith({
      dataSourceId: "source-1",
      rootUrl: "https://www.example.com/",
      hostname: "www.example.com",
    });
    expect(result).toEqual({ status: "ok", result: EMPTY_SUCCESS_RESULT });
  });

  it("passes a caller-supplied maxRequestsPerRun override through as a full limits object (Step 0 shared scan budget)", async () => {
    mockSource({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    discoverRetailerSiteMock.mockResolvedValue(EMPTY_SUCCESS_RESULT);

    await runRetailerDiscovery("source-1", { maxRequestsPerRun: 25 });

    expect(discoverRetailerSiteMock).toHaveBeenCalledTimes(1);
    const [, limits] = discoverRetailerSiteMock.mock.calls[0];
    expect(limits).toMatchObject({ maxRequestsPerRun: 25 });
  });

  it("never passes a negative maxRequestsPerRun through, even if the caller computed a negative allowance", async () => {
    mockSource({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    discoverRetailerSiteMock.mockResolvedValue(EMPTY_SUCCESS_RESULT);

    await runRetailerDiscovery("source-1", { maxRequestsPerRun: -5 });

    const [, limits] = discoverRetailerSiteMock.mock.calls[0];
    expect(limits).toMatchObject({ maxRequestsPerRun: 0 });
  });

  it("records one operational event on a run-level failure", async () => {
    mockSource({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    discoverRetailerSiteMock.mockResolvedValue(RUN_LEVEL_FAILURE_RESULT);

    await runRetailerDiscovery("source-1");

    expect(recordOperationalEventMock).toHaveBeenCalledTimes(1);
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "retailer_discovery_failed", sourceId: "source-1" })
    );
  });

  it("does not record an operational event for a normal successful/partial run", async () => {
    mockSource({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    discoverRetailerSiteMock.mockResolvedValue(EMPTY_SUCCESS_RESULT);

    await runRetailerDiscovery("source-1");

    expect(recordOperationalEventMock).not.toHaveBeenCalled();
  });
});
