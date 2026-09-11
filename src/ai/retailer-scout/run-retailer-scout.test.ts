import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fromSpy,
  getDiscoveredPagesMock,
  upsertVerifiedWatchTargetsMock,
  isDeepSeekConfiguredMock,
  scoutMock,
  buildScoutEvidenceMock,
} = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  getDiscoveredPagesMock: vi.fn(),
  upsertVerifiedWatchTargetsMock: vi.fn(),
  isDeepSeekConfiguredMock: vi.fn(),
  scoutMock: vi.fn(),
  buildScoutEvidenceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({
  getDiscoveredPages: getDiscoveredPagesMock,
  upsertVerifiedWatchTargets: upsertVerifiedWatchTargetsMock,
}));

vi.mock("@/ai/deepseek/config", () => ({ isDeepSeekConfigured: isDeepSeekConfiguredMock }));

vi.mock("./deepseek-scout", () => ({ createDeepSeekRetailerScout: () => ({ scout: scoutMock }) }));

vi.mock("./build-evidence", () => ({ buildScoutEvidence: buildScoutEvidenceMock }));

import { runRetailerScout } from "./run-retailer-scout";
import { createRetailerScanBudget } from "@/operations/retailers/scan-budget";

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

function evidenceEntry(overrides: { productLinkCount?: number; structuredProductCount?: number; existingPageType?: string } = {}) {
  return {
    pathname: "/hot-deals/",
    evidence: {
      url: "https://www.example.com/hot-deals/",
      pathname: "/hot-deals/",
      pageTitle: "Hot Deals",
      existingPageType: overrides.existingPageType ?? "sale",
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
  upsertVerifiedWatchTargetsMock.mockResolvedValue({ status: "ok", result: { created: 1, promoted: 0, unchanged: 0 } });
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
    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledTimes(1);
  });
});

describe("runRetailerScout — generic Website Retailer discovery mode accuracy fix (production follow-up)", () => {
  it("preserves a 'category' candidate's own page_type through verification — never collapsed to 'sale', so Mode: Catalog fallback stays reportable after registration", async () => {
    buildScoutEvidenceMock.mockResolvedValue([evidenceEntry({ existingPageType: "category" })]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "Repeated products" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    await runRetailerScout("source-1");

    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledWith("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/", pageType: "category" },
    ]);
  });

  it("still writes 'sale' for an ordinary sale-classified candidate (unchanged default)", async () => {
    buildScoutEvidenceMock.mockResolvedValue([evidenceEntry({ existingPageType: "sale" })]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "Repeated products" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    await runRetailerScout("source-1");

    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledWith("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/", pageType: "sale" },
    ]);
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledTimes(1);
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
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
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
  });
});

describe("runRetailerScout — bulk registration (Step 0 Part 5/7): ONE call for every qualified verdict, never a per-verdict loop", () => {
  it("calls upsertVerifiedWatchTargets exactly once with every qualified target, regardless of how many verdicts qualify", async () => {
    const rows = [
      { ...HOT_DEALS_ROW, id: "page-1", url: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
      { ...HOT_DEALS_ROW, id: "page-2", url: "https://www.example.com/clearance/", normalizedUrl: "https://www.example.com/clearance/" },
      { ...HOT_DEALS_ROW, id: "page-3", url: "https://www.example.com/warehouse-sale/", normalizedUrl: "https://www.example.com/warehouse-sale/" },
    ];

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: rows, total: rows.length });
    buildScoutEvidenceMock.mockResolvedValue([
      evidenceEntry(),
      { ...evidenceEntry(), pathname: "/clearance/", evidence: { ...evidenceEntry().evidence, url: "https://www.example.com/clearance/", pathname: "/clearance/" } },
      { ...evidenceEntry(), pathname: "/warehouse-sale/", evidence: { ...evidenceEntry().evidence, url: "https://www.example.com/warehouse-sale/", pathname: "/warehouse-sale/" } },
    ]);
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [
        { url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "ok" },
        { url: "https://www.example.com/clearance/", verdict: "WATCH", confidence: 90, reason: "ok" },
        { url: "https://www.example.com/warehouse-sale/", verdict: "WATCH", confidence: 88, reason: "ok" },
      ],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });
    upsertVerifiedWatchTargetsMock.mockResolvedValue({ status: "ok", result: { created: 2, promoted: 1, unchanged: 0 } });

    const result = await runRetailerScout("source-1");

    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledTimes(1);
    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledWith("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/", pageType: "sale" },
      { rawUrl: "https://www.example.com/clearance/", normalizedUrl: "https://www.example.com/clearance/", pageType: "sale" },
      { rawUrl: "https://www.example.com/warehouse-sale/", normalizedUrl: "https://www.example.com/warehouse-sale/", pageType: "sale" },
    ]);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      // created + promoted, unchanged deliberately excluded (Part 19).
      expect(result.result.registered).toBe(3);
    }
  });

  it("reports registrationFailed (not a silent drop) when the bulk registration call itself fails", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "ok" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });
    upsertVerifiedWatchTargetsMock.mockResolvedValue({ status: "error" });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(0);
      expect(result.result.registrationFailed).toBe(1);
    }
  });
});

describe("runRetailerScout — bounded evidence fetches defer lower-priority candidates (Step 0 Part 9/11)", () => {
  it("fetches evidence for at most MAX_AI_SCOUT_EVIDENCE_FETCHES candidates and reports the rest as deferred", async () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({
      ...HOT_DEALS_ROW,
      id: `page-${index}`,
      url: `https://www.example.com/hot-deals-${index}/`,
      normalizedUrl: `https://www.example.com/hot-deals-${index}/`,
    }));

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: rows, total: rows.length });
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 1, outputTokens: 1, latencyMs: 1 },
    });

    const result = await runRetailerScout("source-1");

    expect(buildScoutEvidenceMock).toHaveBeenCalledTimes(1);
    expect(buildScoutEvidenceMock.mock.calls[0][0].candidates).toHaveLength(12);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.candidatesDeferred).toBe(3);
    }
  });
});

describe("runRetailerScout — honors a caller-supplied shared RetailerScanBudget (subrequest-limit hardening follow-up)", () => {
  it("caps evidence fetches below MAX_AI_SCOUT_EVIDENCE_FETCHES when the shared budget is low, but still reserves room for DeepSeek + registration", async () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({
      ...HOT_DEALS_ROW,
      id: `page-${index}`,
      url: `https://www.example.com/hot-deals-${index}/`,
      normalizedUrl: `https://www.example.com/hot-deals-${index}/`,
    }));

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: rows, total: rows.length });
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 1, outputTokens: 1, latencyMs: 1 },
    });

    // Only 5 requests left in the shared budget (e.g. discovery spent
    // heavily) — RESERVED_FOR_DEEPSEEK_AND_REGISTRATION (3) is reserved
    // FIRST, leaving only 2 for evidence fetches, well below the local
    // ceiling of 12.
    const budget = createRetailerScanBudget(5);

    const result = await runRetailerScout("source-1", budget);

    expect(buildScoutEvidenceMock).toHaveBeenCalledTimes(1);
    // Exactly 2 candidates were actually PASSED to buildScoutEvidence — the
    // shared-budget-derived allowance, well below the local ceiling of 12.
    expect(buildScoutEvidenceMock.mock.calls[0][0].candidates).toHaveLength(2);
    // DeepSeek still runs — the whole point of the reservation.
    expect(scoutMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.candidatesDeferred).toBe(13);
      expect(result.result.budgetLimited).toBe(true);
    }
  });

  it("skips evidence collection entirely (and never calls DeepSeek) when the shared budget cannot even cover the DeepSeek+registration reserve", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [HOT_DEALS_ROW], total: 1 });

    // Fewer than RESERVED_FOR_DEEPSEEK_AND_REGISTRATION (3) remain — never
    // spend on evidence if DeepSeek + registration could not run anyway.
    const budget = createRetailerScanBudget(2);

    const result = await runRetailerScout("source-1", budget);

    expect(buildScoutEvidenceMock).not.toHaveBeenCalled();
    expect(scoutMock).not.toHaveBeenCalled();
    expect(upsertVerifiedWatchTargetsMock).not.toHaveBeenCalled();
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.candidatesAnalyzed).toBe(0);
      expect(result.result.candidatesDeferred).toBe(1);
      expect(result.result.budgetLimited).toBe(true);
    }
    // Never reached a state where DeepSeek succeeded but registration
    // couldn't run — here neither ran at all, which is the safe direction.
    expect(budget.used).toBe(0);
  });

  it("defaults to a fresh full budget when none is supplied — the standalone Find Deal Pages admin action keeps working unchanged", async () => {
    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [{ url: "https://www.example.com/hot-deals/", verdict: "WATCH", confidence: 94, reason: "ok" }],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 10, outputTokens: 5, latencyMs: 100 },
    });

    const result = await runRetailerScout("source-1");

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.result.registered).toBe(1);
      expect(result.result.budgetLimited).toBe(false);
    }
  });
});

describe("runRetailerScout — production-shape scan (Step 0 Part 18): 19 candidates, 8 WATCH, 6 deterministic qualifications", () => {
  it("stays within budget end to end: one DeepSeek call, bounded evidence fetches, one bulk registration call, excess deferred, successful work committed", async () => {
    const TOTAL_CANDIDATES = 19;
    const rows = Array.from({ length: TOTAL_CANDIDATES }, (_, index) => ({
      ...HOT_DEALS_ROW,
      id: `page-${index}`,
      url: `https://www.example.com/deal-${index}/`,
      normalizedUrl: `https://www.example.com/deal-${index}/`,
    }));

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: rows, total: rows.length });

    // Candidates 0-5 (6) carry real product-collection evidence (pass
    // assessDealWatchTarget); 6-7 (2) carry none (fail the deterministic
    // gate even though DeepSeek recommends WATCH); 8-11 (4) are analyzed but
    // DeepSeek returns IGNORE for them, below.
    buildScoutEvidenceMock.mockImplementation(async ({ candidates }: { candidates: Array<{ normalizedUrl: string }> }) =>
      candidates.map((candidate, index) => {
        const passesDeterministicGate = index < 6;

        return {
          pathname: new URL(candidate.normalizedUrl).pathname,
          evidence: {
            ...evidenceEntry().evidence,
            url: candidate.normalizedUrl,
            pathname: new URL(candidate.normalizedUrl).pathname,
            productLinkCount: passesDeterministicGate ? 5 : 0,
            structuredProductCount: passesDeterministicGate ? 3 : 0,
          },
        };
      })
    );

    const watchUrls = rows.slice(0, 8).map((row) => row.url);
    const ignoreUrls = rows.slice(8, 12).map((row) => row.url);

    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [
        ...watchUrls.map((url) => ({ url, verdict: "WATCH" as const, confidence: 90, reason: "looks like a deal hub" })),
        ...ignoreUrls.map((url) => ({ url, verdict: "IGNORE" as const, confidence: 80, reason: "not a deal hub" })),
      ],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 500, outputTokens: 300, latencyMs: 1500 },
    });
    upsertVerifiedWatchTargetsMock.mockResolvedValue({ status: "ok", result: { created: 4, promoted: 2, unchanged: 0 } });

    const result = await runRetailerScout("source-1");

    // One DeepSeek call for the entire batch.
    expect(scoutMock).toHaveBeenCalledTimes(1);

    // Bounded evidence fetches — MAX_AI_SCOUT_EVIDENCE_FETCHES=12 out of 19
    // ranked candidates, never all 19.
    expect(buildScoutEvidenceMock).toHaveBeenCalledTimes(1);
    expect(buildScoutEvidenceMock.mock.calls[0][0].candidates).toHaveLength(12);

    // No per-WATCH existence SELECT loop / no registration re-fetch — ONE
    // bulk call carrying every qualified target, not one call per verdict.
    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledTimes(1);
    const [, registeredTargets] = upsertVerifiedWatchTargetsMock.mock.calls[0];
    expect(registeredTargets).toHaveLength(6);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.result.candidatesAnalyzed).toBe(12);
    // Lower-priority candidates 12-18 (7 of them) never got an evidence
    // fetch this run — deferred to a future Scan Now, not dropped.
    expect(result.result.candidatesDeferred).toBe(7);
    // 8 WATCH recommendations, 6 pass the deterministic gate, 2 rejected.
    expect(result.result.failedFinalQualification).toBe(2);
    // created + promoted from the single bulk call — successful work is
    // committed even though 7 candidates were deferred.
    expect(result.result.registered).toBe(6);
    expect(result.result.registrationFailed).toBe(0);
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
