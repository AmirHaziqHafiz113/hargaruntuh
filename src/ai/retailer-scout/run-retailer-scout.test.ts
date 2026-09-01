import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fromSpy,
  getDiscoveredPagesMock,
  upsertManualWatchUrlMock,
  isDeepSeekConfiguredMock,
  scoutMock,
  buildScoutEvidenceMock,
} = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  getDiscoveredPagesMock: vi.fn(),
  upsertManualWatchUrlMock: vi.fn(),
  isDeepSeekConfiguredMock: vi.fn(),
  scoutMock: vi.fn(),
  buildScoutEvidenceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({
  getDiscoveredPages: getDiscoveredPagesMock,
  upsertManualWatchUrl: upsertManualWatchUrlMock,
}));

vi.mock("@/ai/deepseek/config", () => ({ isDeepSeekConfigured: isDeepSeekConfiguredMock }));

vi.mock("./deepseek-scout", () => ({ createDeepSeekRetailerScout: () => ({ scout: scoutMock }) }));

vi.mock("./build-evidence", () => ({ buildScoutEvidence: buildScoutEvidenceMock }));

import { runRetailerScout } from "./run-retailer-scout";

const ACTIVE_WEB_CRAWL_SOURCE = {
  id: "source-1",
  source_type: "web-crawl",
  configuration: { version: 1, rootUrl: "https://www.example.com", hostname: "www.example.com" },
};

const HOT_DEALS_ROW = {
  id: "page-1",
  url: "https://www.example.com/hot-deals/",
  normalizedUrl: "https://www.example.com/hot-deals/",
  pageType: "sale",
  pageTypeConfidence: 0.7,
  pageTypeReason: null,
  discoveryStatus: "discovered",
  discoveryMethod: "root",
  discoveredFrom: null,
  robotsAllowed: true,
  firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
  lastDiscoveredAt: "2026-01-01T00:00:00.000Z",
  lastCheckedAt: null,
  nextCheckAt: null,
  watchLastChangedAt: null,
};

function mockDataSourcesQuery(row: unknown) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };

  return builder;
}

function mockSourceLookup(row: unknown) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") return mockDataSourcesQuery(row);

    throw new Error(`unexpected table ${table}`);
  });
}

function evidenceEntry(overrides: { productLinkCount?: number; structuredProductCount?: number } = {}) {
  return {
    pathname: "/hot-deals/",
    evidence: {
      url: "https://www.example.com/hot-deals/",
      pathname: "/hot-deals/",
      pageTitle: "Hot Deals",
      existingPageType: "sale",
      productLinkCount: overrides.productLinkCount ?? 5,
      structuredProductCount: overrides.structuredProductCount ?? 3,
      productSignalCount: 5,
      sampleProductTitles: ["Widget"],
      discountBadgeCount: 2,
      sampleDiscounts: [20],
      anchorText: null,
      discoveryMethod: "root",
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSourceLookup(ACTIVE_WEB_CRAWL_SOURCE);
  isDeepSeekConfiguredMock.mockReturnValue(true);
  getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [HOT_DEALS_ROW], total: 1 });
  buildScoutEvidenceMock.mockResolvedValue([evidenceEntry()]);
  upsertManualWatchUrlMock.mockResolvedValue({ status: "ok", result: { id: "page-1", created: true, promoted: false } });
});

describe("runRetailerScout — WATCH + high confidence + deterministic pass -> registered (Part H)", () => {
  it("registers the watch target", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "Repeated discounted products" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(1);
      expect(result.result.failedFinalQualification).toBe(0);
    }
    expect(upsertManualWatchUrlMock).toHaveBeenCalledTimes(1);
  });
});

describe("runRetailerScout — WATCH + high confidence + deterministic fail -> not registered (Part H)", () => {
  it("does not register when assessDealWatchTarget rejects the page", async () => {
    buildScoutEvidenceMock.mockResolvedValue([evidenceEntry({ productLinkCount: 0, structuredProductCount: 0 })]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "looked promising" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
      expect(result.result.failedFinalQualification).toBe(1);
    }
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — low confidence rejected (Part H)", () => {
  it("does not register a WATCH verdict below AI_SCOUT_MIN_CONFIDENCE", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 50, reason: "unsure" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
    }
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — Scout threshold boundary at 70 (Step 0 Part 4)", () => {
  it("69% WATCH does not qualify (deterministic gate never even runs)", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 69, reason: "close but no" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
      expect(result.result.failedFinalQualification).toBe(0);
    }
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });

  it("70% WATCH + deterministic pass -> registered", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 70, reason: "real deal hub" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(1);
    }
    expect(upsertManualWatchUrlMock).toHaveBeenCalledTimes(1);
  });

  it("70% WATCH + deterministic fail -> not registered", async () => {
    buildScoutEvidenceMock.mockResolvedValue([evidenceEntry({ productLinkCount: 0, structuredProductCount: 0 })]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 70, reason: "looked promising" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
      expect(result.result.failedFinalQualification).toBe(1);
    }
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });

  it("IGNORE at 100% confidence is never registered — confidence never overrides the verdict itself", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "IGNORE", confidence: 100, reason: "definitely not a deal hub" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
    }
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — API key absent -> graceful (Part K)", () => {
  it("returns ai_not_configured and never calls the scout provider or discovered_pages read", async () => {
    isDeepSeekConfiguredMock.mockReturnValue(false);

    const result = await runRetailerScout("source-1");

    expect(result).toEqual({ status: "ai_not_configured" });
    expect(scoutMock).not.toHaveBeenCalled();
    expect(getDiscoveredPagesMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — AI unavailable -> graceful (Part K)", () => {
  it("returns ai_unavailable and registers nothing", async () => {
    scoutMock.mockResolvedValue({ status: "unavailable", reason: "timeout" });

    const result = await runRetailerScout("source-1");

    expect(result).toEqual({ status: "ai_unavailable", reason: "timeout" });
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — never creates products/deals/social rows (Part I)", () => {
  it("only ever reads data_sources directly; every other write goes through the existing discovered_pages repository", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "ok" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    await runRetailerScout("source-1");

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("data_sources");
    }
  });
});

describe("runRetailerScout — previously stored out-of-scope rows are never sent to Scout again (Part D)", () => {
  it("excludes a stored /fr/ page from candidates when the source root is /my/, without deleting the row", async () => {
    mockSourceLookup({
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/my/", hostname: "www.example.com" },
    });

    const inScopeRow = { ...HOT_DEALS_ROW, id: "page-my", url: "https://www.example.com/my/hot-deals/", normalizedUrl: "https://www.example.com/my/hot-deals/" };
    const outOfScopeRow = { ...HOT_DEALS_ROW, id: "page-fr", url: "https://www.example.com/fr/hot-deals/", normalizedUrl: "https://www.example.com/fr/hot-deals/" };

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [inScopeRow, outOfScopeRow], total: 2 });
    buildScoutEvidenceMock.mockResolvedValue([]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 1, outputTokens: 1, latencyMs: 1 },
    });

    await runRetailerScout("source-1");

    expect(buildScoutEvidenceMock).toHaveBeenCalledTimes(1);
    const passedCandidates = buildScoutEvidenceMock.mock.calls[0][0].candidates;

    expect(passedCandidates.map((c: { url: string }) => c.url)).toEqual([inScopeRow.url]);
    // The out-of-scope row itself was never deleted — getDiscoveredPages was
    // read as-is; only the in-memory candidate list was narrowed.
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — source eligibility", () => {
  it("returns not_found for an unknown source", async () => {
    mockSourceLookup(null);

    const result = await runRetailerScout("missing");

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns not_web_crawl for a non-web-crawl source", async () => {
    mockSourceLookup({ ...ACTIVE_WEB_CRAWL_SOURCE, source_type: "feed" });

    const result = await runRetailerScout("source-1");

    expect(result).toEqual({ status: "not_web_crawl" });
  });

  it("returns invalid_configuration when configuration cannot be parsed", async () => {
    mockSourceLookup({ ...ACTIVE_WEB_CRAWL_SOURCE, configuration: {} });

    const result = await runRetailerScout("source-1");

    expect(result).toEqual({ status: "invalid_configuration" });
  });
});
