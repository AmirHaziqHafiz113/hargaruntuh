import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadDueWebsiteDealCandidatesMock, verifyWebsiteDealCandidateMock } = vi.hoisted(() => ({
  loadDueWebsiteDealCandidatesMock: vi.fn(),
  verifyWebsiteDealCandidateMock: vi.fn(),
}));

vi.mock("@/deals/website-repository", () => ({ loadDueWebsiteDealCandidates: loadDueWebsiteDealCandidatesMock }));
vi.mock("@/deals/verify-website-candidate", () => ({ verifyWebsiteDealCandidate: verifyWebsiteDealCandidateMock }));

import { runDueWebsiteDealVerifications } from "./run-due-website-deal-verifications";
import { MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK } from "./config";
import { WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS } from "@/deals/config";

function okResult(outcome: string, judgeVerdict: string | null = null, judgeScore: number | null = null) {
  return {
    status: "ok" as const,
    result: {
      outcome,
      reason: `reason for ${outcome}`,
      facts: {
        previousObservedPrice: 899,
        candidatePrice: 599,
        refetchedPrice: 599,
        productConfirmed: true,
        identityMatched: true,
        judgeVerdict,
        judgeScore,
      },
      promoted: outcome === "activated",
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runDueWebsiteDealVerifications — loads due candidates", () => {
  it("passes the configured min age and per-tick cap to loadDueWebsiteDealCandidates", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([]);

    await runDueWebsiteDealVerifications();

    expect(loadDueWebsiteDealCandidatesMock).toHaveBeenCalledWith(WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS, MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK);
  });

  it("calls verifyWebsiteDealCandidate once per due candidate, never writing anything itself", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }, { dealId: "deal-2" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValue(okResult("watch", "WATCH", 40));

    const result = await runDueWebsiteDealVerifications();

    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledTimes(2);
    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledWith("deal-1");
    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledWith("deal-2");
    expect(result.status).toBe("ok");
    expect(result.summary.checked).toBe(2);
    expect(result.summary.watch).toBe(2);
  });
});

describe("runDueWebsiteDealVerifications — per-outcome and AI judge tallies (Part 32)", () => {
  it("tallies activated/watch/rejected correctly, deriving dealsActivated from outcome and counting each AI judge verdict", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-activated" }, { dealId: "d-watch" }, { dealId: "d-rejected" }]);
    verifyWebsiteDealCandidateMock
      .mockResolvedValueOnce(okResult("activated", "STRONG_DEAL", 91))
      .mockResolvedValueOnce(okResult("watch", "WATCH", 40))
      .mockResolvedValueOnce(okResult("rejected", "IGNORE", 5));

    const result = await runDueWebsiteDealVerifications();

    expect(result.status).toBe("ok");
    expect(result.summary.checked).toBe(3);
    expect(result.summary.dealsActivated).toBe(1);
    expect(result.summary.watch).toBe(1);
    expect(result.summary.rejected).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(3);
    expect(result.summary.aiJudgeStrong).toBe(1);
    expect(result.summary.aiJudgeWatch).toBe(1);
    expect(result.summary.aiJudgeIgnore).toBe(1);
  });

  it("tallies expired/failed/inconclusive correctly, none of which ever reach the AI judge", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-expired" }, { dealId: "d-failed" }, { dealId: "d-inconclusive" }]);
    verifyWebsiteDealCandidateMock
      .mockResolvedValueOnce(okResult("expired"))
      .mockResolvedValueOnce(okResult("failed"))
      .mockResolvedValueOnce(okResult("inconclusive"));

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.checked).toBe(3);
    expect(result.summary.dealsExpired).toBe(1);
    expect(result.summary.failed).toBe(1);
    expect(result.summary.inconclusive).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(0);
  });

  it("tallies a not_eligible eligibility rejection separately, never as an AI judge call", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValue({ status: "not_eligible", reason: "listing_inactive" });

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.notEligible).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(0);
  });

  it("catches a thrown error from verifyWebsiteDealCandidate and tallies it as 'errors' — never stops the loop", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }, { dealId: "deal-2" }]);
    verifyWebsiteDealCandidateMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(okResult("watch", "WATCH", 40));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.errors).toBe(1);
    expect(result.summary.watch).toBe(1);
    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledTimes(2);

    consoleErrorSpy.mockRestore();
  });
});

describe("runDueWebsiteDealVerifications — bounded, sequential loop", () => {
  it("never verifies more than MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK candidates in one tick", async () => {
    const extraCandidates = Array.from({ length: MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK + 5 }, (_, index) => ({ dealId: `deal-${index}` }));

    loadDueWebsiteDealCandidatesMock.mockResolvedValue(extraCandidates);
    verifyWebsiteDealCandidateMock.mockResolvedValue(okResult("watch", "WATCH", 40));

    await runDueWebsiteDealVerifications();

    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledTimes(MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK);
  });
});
