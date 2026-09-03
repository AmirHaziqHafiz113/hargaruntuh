/**
 * Production-shape worst-case test for the shared RetailerScanBudget
 * (scan-budget.ts): proves scanRetailerForDeals() end-to-end never exceeds
 * MAX_RETAILER_SCAN_SUBREQUESTS even when discovery tries to spend its
 * former, uncapped 40-request allowance and Scout has a full 19-candidate
 * batch to work through. Exercises the REAL scan.ts + discovery-runner.ts +
 * run-retailer-scout.ts orchestration; only the lowest-level I/O
 * (discoverRetailerSite's own network calls, DeepSeek, evidence building,
 * bulk watch registration, and the data_sources lookup) is mocked — same
 * boundary normal-journey.test.ts already uses for this exact reason.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  fromSpy,
  discoverRetailerSiteMock,
  getDiscoveredPagesMock,
  upsertVerifiedWatchTargetsMock,
  isDeepSeekConfiguredMock,
  scoutMock,
  buildScoutEvidenceMock,
} = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  discoverRetailerSiteMock: vi.fn(),
  getDiscoveredPagesMock: vi.fn(),
  upsertVerifiedWatchTargetsMock: vi.fn(),
  isDeepSeekConfiguredMock: vi.fn(),
  scoutMock: vi.fn(),
  buildScoutEvidenceMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/discover", () => ({ discoverRetailerSite: discoverRetailerSiteMock }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({
  getDiscoveredPages: getDiscoveredPagesMock,
  upsertVerifiedWatchTargets: upsertVerifiedWatchTargetsMock,
}));
vi.mock("@/ai/deepseek/config", () => ({ isDeepSeekConfigured: isDeepSeekConfiguredMock }));
vi.mock("@/ai/retailer-scout/deepseek-scout", () => ({ createDeepSeekRetailerScout: () => ({ scout: scoutMock }) }));
vi.mock("@/ai/retailer-scout/build-evidence", () => ({ buildScoutEvidence: buildScoutEvidenceMock }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: vi.fn() }));

import { scanRetailerForDeals } from "./scan";
import { MAX_RETAILER_SCAN_SUBREQUESTS, RESERVED_FOR_SCOUT_AND_PERSISTENCE } from "./scan-budget";

const SOURCE_ROW = {
  id: "source-1",
  source_type: "web-crawl",
  configuration: { version: 1, rootUrl: "https://www.example.com", hostname: "www.example.com" },
};

function mockDataSourcesQuery() {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn().mockResolvedValue({ data: SOURCE_ROW, error: null }),
  };

  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") return mockDataSourcesQuery();

    throw new Error(`unexpected table ${table}`);
  });
  isDeepSeekConfiguredMock.mockReturnValue(true);
});

const TOTAL_CANDIDATES = 19;
const DISCOVERY_ROWS = Array.from({ length: TOTAL_CANDIDATES }, (_, index) => ({
  id: `page-${index}`,
  url: `https://www.example.com/deal-${index}/`,
  normalizedUrl: `https://www.example.com/deal-${index}/`,
  pageType: "sale" as const,
  pageTypeConfidence: 0.9,
  pageTypeReason: null,
  discoveryStatus: "discovered" as const,
  discoveryMethod: "root" as const,
  discoveredFrom: null,
  robotsAllowed: true,
  firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
  lastDiscoveredAt: "2026-01-01T00:00:00.000Z",
  lastCheckedAt: null,
  nextCheckAt: null,
  watchLastChangedAt: null,
}));

describe("scanRetailerForDeals — shared-budget worst case (subrequest-limit hardening): discovery wants 40, 19 Scout candidates, 8 WATCH, 6 qualify", () => {
  it("never exceeds MAX_RETAILER_SCAN_SUBREQUESTS across discovery + Scout + registration combined", async () => {
    // Discovery behaves as it always has (its own default ceiling is 40,
    // and it will happily spend everything it is GIVEN) — the real
    // hardening is scan.ts handing it only its reserved share up front.
    discoverRetailerSiteMock.mockImplementation(async (_target: unknown, limits?: { maxRequestsPerRun?: number }) => {
      const allowance = limits?.maxRequestsPerRun ?? 40;
      const wantsToUse = 40;
      const requestsUsed = Math.min(wantsToUse, allowance);

      return {
        pagesDiscovered: TOTAL_CANDIDATES,
        pagesInserted: TOTAL_CANDIDATES,
        pagesUpdated: 0,
        blockedByRobots: 0,
        productCandidates: 0,
        categoryCandidates: 0,
        saleCandidates: TOTAL_CANDIDATES,
        rootScopeUrlsSeen: TOTAL_CANDIDATES,
        rootScopeUrlsAccepted: TOTAL_CANDIDATES,
        rootScopeUrlsRejected: 0,
        requestsUsed,
        discoveryDeferred: requestsUsed >= allowance,
        errors: [],
      };
    });

    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: DISCOVERY_ROWS, total: DISCOVERY_ROWS.length });

    // Candidates 0-5 (6) carry real product-collection evidence (pass the
    // deterministic gate); 6-7 (2) carry none (fail it even though DeepSeek
    // recommends WATCH); 8-11 (4) are analyzed but DeepSeek returns IGNORE.
    buildScoutEvidenceMock.mockImplementation(async ({ candidates }: { candidates: Array<{ normalizedUrl: string }> }) =>
      candidates.map((candidate, index) => ({
        pathname: new URL(candidate.normalizedUrl).pathname,
        evidence: {
          url: candidate.normalizedUrl,
          pathname: new URL(candidate.normalizedUrl).pathname,
          pageTitle: "Deal",
          existingPageType: "sale" as const,
          productLinkCount: index < 6 ? 5 : 0,
          structuredProductCount: index < 6 ? 3 : 0,
          productSignalCount: index < 6 ? 5 : 0,
          sampleProductTitles: [],
          discountBadgeCount: 0,
          sampleDiscounts: [],
          anchorText: null,
          discoveryMethod: "root" as const,
        },
      }))
    );

    const watchUrls = DISCOVERY_ROWS.slice(0, 8).map((row) => row.url);
    const ignoreUrls = DISCOVERY_ROWS.slice(8, 12).map((row) => row.url);

    scoutMock.mockResolvedValue({
      status: "ok",
      verdicts: [
        ...watchUrls.map((url) => ({ url, verdict: "WATCH" as const, confidence: 90, reason: "looks like a deal hub" })),
        ...ignoreUrls.map((url) => ({ url, verdict: "IGNORE" as const, confidence: 80, reason: "not a deal hub" })),
      ],
      usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 500, outputTokens: 300, latencyMs: 1500 },
    });
    upsertVerifiedWatchTargetsMock.mockResolvedValue({ status: "ok", result: { created: 4, promoted: 2, unchanged: 0 } });

    const result = await scanRetailerForDeals("source-1");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    // Discovery was capped to its reserved share (40 - 15 = 25), even
    // though it "wanted" its full former 40-request ceiling.
    const discoveryAllowance = MAX_RETAILER_SCAN_SUBREQUESTS - RESERVED_FOR_SCOUT_AND_PERSISTENCE;
    expect(discoverRetailerSiteMock).toHaveBeenCalledTimes(1);
    const [, passedLimits] = discoverRetailerSiteMock.mock.calls[0];
    expect(passedLimits).toMatchObject({ maxRequestsPerRun: discoveryAllowance });
    expect(result.result.discovery.requestsUsed).toBe(discoveryAllowance);
    expect(result.result.discovery.discoveryDeferred).toBe(true);

    // Scout still gets called and DeepSeek still runs — reserved capacity
    // was honored even though discovery used its entire allowance.
    expect(buildScoutEvidenceMock).toHaveBeenCalledTimes(1);
    expect(buildScoutEvidenceMock.mock.calls[0][0].candidates).toHaveLength(12);
    expect(scoutMock).toHaveBeenCalledTimes(1);

    // Registration still has reserved capacity — ONE bulk call, never a
    // per-target loop (no N+1), and every qualifying target is distinct
    // (no duplicate watch targets).
    expect(upsertVerifiedWatchTargetsMock).toHaveBeenCalledTimes(1);
    const [, registeredTargets] = upsertVerifiedWatchTargetsMock.mock.calls[0] as [string, Array<{ normalizedUrl: string }>];
    expect(registeredTargets).toHaveLength(6);
    expect(new Set(registeredTargets.map((t) => t.normalizedUrl)).size).toBe(6);

    // Useful targets actually register, lower-priority work is deferred
    // rather than dropped, and the scan itself is still a success.
    expect(result.result.dealPagesRegistered).toBe(6);
    expect(result.result.candidatesDeferred).toBe(TOTAL_CANDIDATES - 12);
    expect(result.result.budgetLimited).toBe(true);

    // The headline number this whole test exists to prove: total
    // application-controlled subrequests across discovery + Scout +
    // registration never exceeds the shared ceiling.
    const totalSubrequests =
      result.result.discovery.requestsUsed + // discovery
      buildScoutEvidenceMock.mock.calls[0][0].candidates.length + // evidence fetches
      scoutMock.mock.calls.length + // DeepSeek
      2; // bulk existence read + bulk upsert

    expect(totalSubrequests).toBe(40);
    expect(totalSubrequests).toBeLessThanOrEqual(MAX_RETAILER_SCAN_SUBREQUESTS);
  });
});
