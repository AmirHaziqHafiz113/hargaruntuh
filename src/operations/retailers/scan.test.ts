import { beforeEach, describe, expect, it, vi } from "vitest";

const { runRetailerDiscoveryMock, runRetailerScoutMock } = vi.hoisted(() => ({
  runRetailerDiscoveryMock: vi.fn(),
  runRetailerScoutMock: vi.fn(),
}));

vi.mock("./discovery-runner", () => ({ runRetailerDiscovery: runRetailerDiscoveryMock }));
vi.mock("@/ai/retailer-scout/run-retailer-scout", () => ({ runRetailerScout: runRetailerScoutMock }));

import { scanRetailerForDeals } from "./scan";

const DISCOVERY_RESULT = {
  pagesDiscovered: 18,
  pagesInserted: 18,
  pagesUpdated: 0,
  blockedByRobots: 0,
  productCandidates: 10,
  categoryCandidates: 3,
  saleCandidates: 5,
  rootScopeUrlsSeen: 18,
  rootScopeUrlsAccepted: 18,
  rootScopeUrlsRejected: 0,
  errors: [],
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("scanRetailerForDeals — composes discovery + Scout, never duplicates their logic (Part 1)", () => {
  it("calls discovery then Scout, in that order, and returns a combined summary", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({
      status: "ok",
      result: {
        candidatesAnalyzed: 18,
        verdicts: [{ url: "https://x.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" }],
        registered: 3,
        failedFinalQualification: 0,
        usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 1, outputTokens: 1, latencyMs: 1 },
      },
    });

    const result = await scanRetailerForDeals("source-1");

    expect(runRetailerDiscoveryMock).toHaveBeenCalledWith("source-1");
    expect(runRetailerScoutMock).toHaveBeenCalledWith("source-1");
    expect(result).toEqual({
      status: "ok",
      result: {
        discovery: DISCOVERY_RESULT,
        candidatesAnalyzed: 18,
        dealPagesRegistered: 3,
        verdicts: [{ url: "https://x.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" }],
        aiProvider: "deepseek",
        aiModel: "deepseek-v4-flash",
      },
    });
  });

  it("never calls Scout when discovery itself fails", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "not_found" });

    const result = await scanRetailerForDeals("source-1");

    expect(result).toEqual({ status: "not_found" });
    expect(runRetailerScoutMock).not.toHaveBeenCalled();
  });
});

describe("scanRetailerForDeals — AI unavailable degrades gracefully, retailer/discovery already stands (Part 2)", () => {
  it("ai_not_configured -> ai_unavailable, still surfaces the discovery count", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({ status: "ai_not_configured" });

    const result = await scanRetailerForDeals("source-1");

    expect(result).toEqual({ status: "ai_unavailable", reason: "not_configured", discovery: DISCOVERY_RESULT });
  });

  it("ai_unavailable (timeout/429/etc) passes the reason through", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({ status: "ai_unavailable", reason: "timeout" });

    const result = await scanRetailerForDeals("source-1");

    expect(result).toEqual({ status: "ai_unavailable", reason: "timeout", discovery: DISCOVERY_RESULT });
  });

  it("a generic Scout error also degrades to ai_unavailable rather than a hard failure", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({ status: "error" });

    const result = await scanRetailerForDeals("source-1");

    expect(result).toEqual({ status: "ai_unavailable", reason: "error", discovery: DISCOVERY_RESULT });
  });
});

describe("scanRetailerForDeals — source eligibility passthrough", () => {
  it("propagates not_web_crawl", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "not_web_crawl" });

    await expect(scanRetailerForDeals("source-1")).resolves.toEqual({ status: "not_web_crawl" });
  });

  it("propagates invalid_configuration", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "invalid_configuration" });

    await expect(scanRetailerForDeals("source-1")).resolves.toEqual({ status: "invalid_configuration" });
  });

  it("propagates a discovery-level error", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "error" });

    await expect(scanRetailerForDeals("source-1")).resolves.toEqual({ status: "error" });
  });
});
