import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadDueWebsiteDealCandidatesMock, verifyWebsiteDealCandidateMock } = vi.hoisted(() => ({
  loadDueWebsiteDealCandidatesMock: vi.fn(),
  verifyWebsiteDealCandidateMock: vi.fn(),
}));

vi.mock("@/deals/website-repository", () => ({ loadDueWebsiteDealCandidates: loadDueWebsiteDealCandidatesMock }));
vi.mock("@/deals/verify-website-candidate", () => ({ verifyWebsiteDealCandidate: verifyWebsiteDealCandidateMock }));

import { runDueWebsiteDealVerifications } from "./run-due-website-deal-verifications";
import { MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK } from "./config";
import {
  createScheduledInvocationBudget,
  MONITORING_AND_SOCIAL_RESERVED_FLOOR,
  RECOVERY_RESERVED_FLOOR,
  WEBSITE_DEAL_VERIFICATION_RESERVED_COST,
} from "./scheduled-invocation-budget";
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
  // resetAllMocks (not clearAllMocks): also drains any queued
  // .mockResolvedValueOnce()/.mockRejectedValueOnce() values a PRIOR test
  // left unconsumed — e.g. when a due-candidate array is longer than
  // MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK, the pass's own cap stops the
  // loop before every queued value is used. clearAllMocks only resets call
  // history, not that queue, which previously let a leftover value bleed
  // into the next test.
  vi.resetAllMocks();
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
  it("tallies activated/watch correctly, deriving dealsActivated from outcome and counting each AI judge verdict", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-activated" }, { dealId: "d-watch" }]);
    verifyWebsiteDealCandidateMock
      .mockResolvedValueOnce(okResult("activated", "STRONG_DEAL", 91))
      .mockResolvedValueOnce(okResult("watch", "WATCH", 40));

    const result = await runDueWebsiteDealVerifications();

    expect(result.status).toBe("ok");
    expect(result.summary.checked).toBe(2);
    expect(result.summary.dealsActivated).toBe(1);
    expect(result.summary.watch).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(2);
    expect(result.summary.aiJudgeStrong).toBe(1);
    expect(result.summary.aiJudgeWatch).toBe(1);
  });

  it("tallies rejected correctly, counting its AI judge IGNORE verdict", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-rejected" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValueOnce(okResult("rejected", "IGNORE", 5));

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.checked).toBe(1);
    expect(result.summary.rejected).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(1);
    expect(result.summary.aiJudgeIgnore).toBe(1);
  });

  it("tallies expired/failed correctly, neither of which ever reaches the AI judge", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-expired" }, { dealId: "d-failed" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValueOnce(okResult("expired")).mockResolvedValueOnce(okResult("failed"));

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.checked).toBe(2);
    expect(result.summary.dealsExpired).toBe(1);
    expect(result.summary.failed).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(0);
  });

  it("tallies inconclusive correctly, never reaching the AI judge", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "d-inconclusive" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValueOnce(okResult("inconclusive"));

    const result = await runDueWebsiteDealVerifications();

    expect(result.summary.checked).toBe(1);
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

describe("runDueWebsiteDealVerifications — participates in the shared ScheduledInvocationBudget (subrequest-exhaustion hardening, whole-invocation follow-up)", () => {
  it("verifies zero candidates when the shared budget cannot afford even one — left due for the next tick, never marked failed/expired", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }]);
    const scheduledBudget = createScheduledInvocationBudget(WEBSITE_DEAL_VERIFICATION_RESERVED_COST - 1);

    const result = await runDueWebsiteDealVerifications(scheduledBudget);

    expect(verifyWebsiteDealCandidateMock).not.toHaveBeenCalled();
    expect(result.summary.checked).toBe(0);
    expect(scheduledBudget.used).toBe(0);
  });

  it("verifies only as many due candidates as the shared budget affords, even under the local MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK cap", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }, { dealId: "deal-2" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValue(okResult("watch", "WATCH", 40));
    // Room for exactly ONE candidate's reservation, never two — even though
    // the local cap (2) would otherwise allow both.
    const scheduledBudget = createScheduledInvocationBudget(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);

    const result = await runDueWebsiteDealVerifications(scheduledBudget);

    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledTimes(1);
    expect(result.summary.checked).toBe(1);
    expect(scheduledBudget.used).toBe(WEBSITE_DEAL_VERIFICATION_RESERVED_COST);
    expect(scheduledBudget.remaining).toBe(0);
  });

  it("starvation-arithmetic follow-up (Section 11): a fresh next-tick invocation, with both floors already reserved exactly as cloudflare-scheduled-handler.ts does, still admits one due candidate's independent re-verification and DealJudge — proving 'watcher reaches Verifier this tick, candidate reaches Judge next tick' throughput is never blocked", async () => {
    loadDueWebsiteDealCandidatesMock.mockResolvedValue([{ dealId: "deal-1" }]);
    verifyWebsiteDealCandidateMock.mockResolvedValue(okResult("activated", "STRONG_DEAL", 91));

    const scheduledBudget = createScheduledInvocationBudget();

    scheduledBudget.reserve(RECOVERY_RESERVED_FLOOR);
    scheduledBudget.reserve(MONITORING_AND_SOCIAL_RESERVED_FLOOR);

    const result = await runDueWebsiteDealVerifications(scheduledBudget);

    expect(verifyWebsiteDealCandidateMock).toHaveBeenCalledWith("deal-1");
    expect(result.summary.checked).toBe(1);
    expect(result.summary.dealsActivated).toBe(1);
    expect(result.summary.aiJudgeCalls).toBe(1);
    expect(result.summary.aiJudgeStrong).toBe(1);
  });
});
