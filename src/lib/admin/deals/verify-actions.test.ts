import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, verifyWebsiteDealCandidateMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  verifyWebsiteDealCandidateMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/deals", () => ({ verifyWebsiteDealCandidate: verifyWebsiteDealCandidateMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { verifyDealAction } from "./verify-actions";
import { IDLE_VERIFY_DEAL_ACTION_STATE } from "./types";

const DEAL_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("verifyDealAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({ status: "not_eligible", reason: "not_found" });

    await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed id without calling the verification service", async () => {
    const result = await verifyDealAction("not-a-uuid", IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(verifyWebsiteDealCandidateMock).not.toHaveBeenCalled();
  });

  it("reports a safe not_eligible message for an ineligible deal (e.g. a trusted-marketplace candidate) without leaking internals", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({ status: "not_eligible", reason: "not_website_source" });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result).toEqual({
      status: "not_eligible",
      message: "Verification only applies to Website (web-crawl) deals.",
    });
  });

  it("maps an activated result to the client state and revalidates admin/public surfaces", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "activated",
        reason: "AI judged STRONG_DEAL (score 91) — activated",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 599,
          productConfirmed: true,
          identityMatched: true,
          judgeVerdict: "STRONG_DEAL",
          judgeScore: 91,
        },
        promoted: true,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result).toEqual({
      status: "result",
      outcome: "activated",
      reason: "AI judged STRONG_DEAL (score 91) — activated",
      previousObservedPrice: 899,
      candidatePrice: 599,
      refetchedPrice: 599,
      productConfirmed: true,
      identityMatched: true,
      judgeVerdict: "STRONG_DEAL",
      judgeScore: 91,
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/deals");
  });

  it("maps a watch result (AI judged WATCH) without treating it as an error", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "watch",
        reason: "AI judged WATCH: modest saving",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 599,
          productConfirmed: true,
          identityMatched: true,
          judgeVerdict: "WATCH",
          judgeScore: 40,
        },
        promoted: false,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("result");
    if (result.status !== "result") return;
    expect(result.outcome).toBe("watch");
  });

  it("maps a rejected result (AI judged IGNORE) without treating it as an error", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "rejected",
        reason: "AI judged not worth publishing: trivial saving",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 599,
          productConfirmed: true,
          identityMatched: true,
          judgeVerdict: "IGNORE",
          judgeScore: 5,
        },
        promoted: false,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("result");
    if (result.status !== "result") return;
    expect(result.outcome).toBe("rejected");
  });

  it("maps an expired result (price recovered) without treating it as an error", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "expired",
        reason: "Price recovered — no longer qualifies",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 899,
          productConfirmed: true,
          identityMatched: true,
          judgeVerdict: null,
          judgeScore: null,
        },
        promoted: false,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("result");
    if (result.status !== "result") return;
    expect(result.outcome).toBe("expired");
  });

  it("maps a failed result (e.g. identity mismatch) without treating it as an error", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "failed",
        reason: "Product identity mismatch",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: 599,
          productConfirmed: true,
          identityMatched: false,
          judgeVerdict: null,
          judgeScore: null,
        },
        promoted: false,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("result");
    if (result.status !== "result") return;
    expect(result.outcome).toBe("failed");
  });

  it("maps an inconclusive result and still revalidates nothing sensitive is leaked", async () => {
    verifyWebsiteDealCandidateMock.mockResolvedValue({
      status: "ok",
      result: {
        outcome: "inconclusive",
        reason: "Re-fetch failed: timeout",
        facts: {
          previousObservedPrice: 899,
          candidatePrice: 599,
          refetchedPrice: null,
          productConfirmed: null,
          identityMatched: null,
          judgeVerdict: null,
          judgeScore: null,
        },
        promoted: false,
      },
    });

    const result = await verifyDealAction(DEAL_ID, IDLE_VERIFY_DEAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("result");
    if (result.status !== "result") return;
    expect(result.outcome).toBe("inconclusive");
    expect(result.reason).not.toMatch(/<|stack|Error:/i);
  });
});
