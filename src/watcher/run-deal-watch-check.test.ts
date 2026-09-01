import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadWatchTargetsMock, processOneWatchTargetMock } = vi.hoisted(() => ({
  loadWatchTargetsMock: vi.fn(),
  processOneWatchTargetMock: vi.fn(),
}));

vi.mock("./watch-page-repository", () => ({ loadWatchTargets: loadWatchTargetsMock }));
vi.mock("./process-watch-target", () => ({ processOneWatchTarget: processOneWatchTargetMock }));

import { runDealWatchCheck } from "./run-deal-watch-check";
import type { DealVerifier } from "@/ai/deal-verifier/types";
import type { DealWatchRetailerContext } from "./types";

const CONTEXT: DealWatchRetailerContext = {
  dataSourceId: "source-1",
  sourceSlug: "senheng-my",
  hostname: "www.example.com",
  marketplaceSlug: "senheng",
  merchantName: "Senheng",
  externalMerchantId: "senheng",
  retailerName: "Senheng",
};

const TARGET = { discoveredPageId: "page-1", url: "https://www.example.com/hot-deals", normalizedUrl: "https://www.example.com/hot-deals" };

function emptyAiCounters() {
  return { aiVerifierCalls: 0, aiVerifierVerified: 0, aiVerifierUncertain: 0, aiVerifierInvalid: 0, aiVerifierUnavailable: 0, dealCandidatesCreated: 0 };
}

function targetResult(overrides: Record<string, unknown> = {}) {
  return {
    checkResult: { status: "unchanged" as const, watchUrl: TARGET.normalizedUrl, productsSeen: 1 },
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    periodicRechecks: 0,
    ...emptyAiCounters(),
    ...overrides,
  };
}

const FAKE_VERIFIER = { verify: vi.fn() } as unknown as DealVerifier;

beforeEach(() => {
  vi.clearAllMocks();
  processOneWatchTargetMock.mockResolvedValue(targetResult());
});

describe("runDealWatchCheck — loops every watch target for the source", () => {
  it("calls processOneWatchTarget once per target, with the supplied (or default) verifier", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET, { ...TARGET, discoveredPageId: "page-2", normalizedUrl: "https://www.example.com/clearance" }]);

    const summary = await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(2);
    expect(processOneWatchTargetMock).toHaveBeenCalledWith(CONTEXT, TARGET, FAKE_VERIFIER);
    expect(summary.watchPagesChecked).toBe(2);
  });

  it("defaults to a real DeepSeek verifier when none is supplied — never throws just from being constructed", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);

    await expect(runDealWatchCheck(CONTEXT)).resolves.toBeDefined();
    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(1);
  });
});

describe("runDealWatchCheck — per-status tallies", () => {
  it("counts changed/baseline/not_watchable correctly", async () => {
    loadWatchTargetsMock.mockResolvedValue([
      { ...TARGET, discoveredPageId: "p1" },
      { ...TARGET, discoveredPageId: "p2" },
      { ...TARGET, discoveredPageId: "p3" },
    ]);
    processOneWatchTargetMock
      .mockResolvedValueOnce(targetResult({ checkResult: { status: "changed", watchUrl: TARGET.normalizedUrl, productsSeen: 1, newUrls: [], priceChangedUrls: [], discountChangedUrls: [], removedUrls: [] } }))
      .mockResolvedValueOnce(targetResult({ checkResult: { status: "baseline", watchUrl: TARGET.normalizedUrl, productsSeen: 5 } }))
      .mockResolvedValueOnce(targetResult({ checkResult: { status: "not_watchable", watchUrl: TARGET.normalizedUrl, reason: "informational page" } }));

    const summary = await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    expect(summary).toMatchObject({ watchPagesChecked: 3, watchPagesChanged: 1, watchPagesBaselined: 1, watchPagesNotWatchable: 1 });
  });
});

describe("runDealWatchCheck — aggregates AI-verifier/candidate counters across every watch page (Step 1 Part 32)", () => {
  it("sums dealCandidatesCreated and every aiVerifier* counter across targets", async () => {
    loadWatchTargetsMock.mockResolvedValue([
      { ...TARGET, discoveredPageId: "p1" },
      { ...TARGET, discoveredPageId: "p2" },
    ]);
    processOneWatchTargetMock
      .mockResolvedValueOnce(
        targetResult({ candidatesInspected: 2, candidatesFilteredOut: 1, aiVerifierCalls: 1, aiVerifierVerified: 1, dealCandidatesCreated: 1 })
      )
      .mockResolvedValueOnce(targetResult({ candidatesInspected: 1, aiVerifierCalls: 1, aiVerifierUncertain: 1 }));

    const summary = await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    expect(summary.candidatesInspected).toBe(3);
    expect(summary.candidatesFilteredOut).toBe(1);
    expect(summary.aiVerifierCalls).toBe(2);
    expect(summary.aiVerifierVerified).toBe(1);
    expect(summary.aiVerifierUncertain).toBe(1);
    expect(summary.dealCandidatesCreated).toBe(1);
  });

  it("never calls fetch itself — every network call is delegated to processOneWatchTarget (mocked here)", async () => {
    loadWatchTargetsMock.mockResolvedValue([TARGET]);

    const fetchSpy = vi.spyOn(globalThis, "fetch");

    await runDealWatchCheck(CONTEXT, { verifier: FAKE_VERIFIER });

    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("runDealWatchCheck — never writes to deals/listings/price_history itself (structural)", () => {
  it("this module's own source has no repository import — every write is delegated to processOneWatchTarget/createVerifiedWebsiteDealCandidate", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./run-deal-watch-check.ts", import.meta.url), "utf8");

    expect(source).not.toMatch(/deals\/repository|deals\/website-repository|supabaseAdmin/);
  });
});
