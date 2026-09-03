import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  findListingForAiVerification,
  findListingIdByProductUrl,
  loadDueWebsiteDealCandidates,
  patchDealReason,
  refreshDealFacts,
  rejectDealAsNotWorthPublishing,
  saveListingAiVerification,
} from "./website-repository";
import type { AiVerificationState } from "./ai-verification-state";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("findListingIdByProductUrl", () => {
  it("returns the listing id when found", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: "listing-1" }, error: null }) }) }) });

    await expect(findListingIdByProductUrl("https://x.com/p/1")).resolves.toBe("listing-1");
  });

  it("returns null when not found", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) });

    await expect(findListingIdByProductUrl("https://x.com/p/missing")).resolves.toBeNull();
  });

  it("degrades to null on a query error, never throws", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) });

    await expect(findListingIdByProductUrl("https://x.com/p/1")).resolves.toBeNull();
  });
});

const VALID_STATE: AiVerificationState = {
  version: 1,
  fingerprint: "v1:abc",
  verdict: "UNCERTAIN",
  confidence: 40,
  reason: "insufficient evidence",
  verifiedAt: "2026-09-03T00:00:00.000Z",
  nextEligibleAt: "2026-09-03T12:00:00.000Z",
  provider: "deepseek",
  model: "deepseek-v4-flash",
};

describe("findListingForAiVerification", () => {
  it("returns the id and a parsed prior AI verification state", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: "listing-1", ai_verification: VALID_STATE }, error: null }) }) }),
    });

    await expect(findListingForAiVerification("https://x.com/p/1")).resolves.toEqual({ id: "listing-1", aiVerification: VALID_STATE });
  });

  it("treats the column default '{}' as no prior AI verification, never a crash", async () => {
    fromSpy.mockReturnValue({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { id: "listing-1", ai_verification: {} }, error: null }) }) }),
    });

    await expect(findListingForAiVerification("https://x.com/p/1")).resolves.toEqual({ id: "listing-1", aiVerification: null });
  });

  it("returns null when the listing does not exist yet", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) });

    await expect(findListingForAiVerification("https://x.com/p/missing")).resolves.toBeNull();
  });

  it("degrades to null on a query error, never throws", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) });

    await expect(findListingForAiVerification("https://x.com/p/1")).resolves.toBeNull();
  });
});

describe("saveListingAiVerification", () => {
  it("writes the state verbatim to the listing's ai_verification column", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });

    fromSpy.mockReturnValue({ update: updateSpy });

    await saveListingAiVerification("listing-1", VALID_STATE);

    expect(updateSpy).toHaveBeenCalledWith({ ai_verification: VALID_STATE });
  });

  it("never throws on a query error", async () => {
    fromSpy.mockReturnValue({ update: () => ({ eq: () => Promise.resolve({ error: { message: "boom" } }) }) });

    await expect(saveListingAiVerification("listing-1", VALID_STATE)).resolves.toBeUndefined();
  });
});

describe("rejectDealAsNotWorthPublishing", () => {
  it("updates status to rejected, scoped to management_source=automated, MERGING the reason patch onto the existing reason", async () => {
    const eqCalls: Array<[string, unknown]> = [];
    const updateSpy = vi.fn().mockReturnValue({
      eq: (col: string, val: unknown) => {
        eqCalls.push([col, val]);

        return { eq: (col2: string, val2: unknown) => {
          eqCalls.push([col2, val2]);

          return Promise.resolve({ error: null });
        } };
      },
    });

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { reason: { evidenceType: "OBSERVED_DROP" } }, error: null }) }) }),
          update: updateSpy,
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await rejectDealAsNotWorthPublishing(
      { id: "deal-1", status: "candidate", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" },
      { aiJudge: { verdict: "IGNORE", score: 10, reason: "trivial saving" } }
    );

    const payload = updateSpy.mock.calls[0][0];

    expect(payload.status).toBe("rejected");
    expect(payload.reason).toEqual({ evidenceType: "OBSERVED_DROP", aiJudge: { verdict: "IGNORE", score: 10, reason: "trivial saving" } });
    expect(eqCalls).toContainEqual(["id", "deal-1"]);
    expect(eqCalls).toContainEqual(["management_source", "automated"]);
  });

  it("refuses to touch a manually-managed deal", async () => {
    fromSpy.mockReturnValue({ update: vi.fn() });

    await rejectDealAsNotWorthPublishing(
      { id: "deal-1", status: "candidate", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "manual" },
      { aiJudge: { verdict: "IGNORE", score: 10, reason: "x" } }
    );

    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("never throws when the select fails", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) });

    await expect(
      rejectDealAsNotWorthPublishing(
        { id: "deal-1", status: "candidate", startsAt: "2026-01-01T00:00:00.000Z", managementSource: "automated" },
        { aiJudge: { verdict: "IGNORE", score: 10, reason: "x" } }
      )
    ).resolves.toBeUndefined();
  });
});

describe("refreshDealFacts", () => {
  it("updates only the numeric price/score columns, never status or reason", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });

    fromSpy.mockReturnValue({ update: updateSpy });

    await refreshDealFacts("deal-1", { currentPrice: 599, referencePrice: 899, savingsAmount: 300, discountPercent: 33, score: 82 });

    const payload = updateSpy.mock.calls[0][0];

    expect(payload).toEqual(
      expect.objectContaining({
        current_price: 599,
        reference_price: 899,
        savings_amount: 300,
        discount_percent: 33,
        score: 82,
      })
    );
    expect(payload).not.toHaveProperty("status");
    expect(payload).not.toHaveProperty("reason");
  });

  it("never throws on a query error", async () => {
    fromSpy.mockReturnValue({ update: () => ({ eq: () => Promise.resolve({ error: { message: "boom" } }) }) });

    await expect(
      refreshDealFacts("deal-1", { currentPrice: 599, referencePrice: 899, savingsAmount: 300, discountPercent: 33, score: 82 })
    ).resolves.toBeUndefined();
  });

  it("omits the score column entirely when score is not supplied — Part 21 active-deal revalidation never resets an already-judged score", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });

    fromSpy.mockReturnValue({ update: updateSpy });

    await refreshDealFacts("deal-1", { currentPrice: 3199, referencePrice: 4999, savingsAmount: 1800, discountPercent: 36 });

    const payload = updateSpy.mock.calls[0][0];

    expect(payload).not.toHaveProperty("score");
    expect(payload).toEqual(expect.objectContaining({ current_price: 3199, reference_price: 4999 }));
  });
});

describe("patchDealReason", () => {
  it("merges the patch into the existing reason without touching status", async () => {
    const updateSpy = vi.fn().mockReturnValue({ eq: () => Promise.resolve({ error: null }) });

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { reason: { algorithmVersion: "v1" } }, error: null }) }) }),
          update: updateSpy,
        };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await patchDealReason("deal-1", { aiVerifier: { verdict: "VERIFIED", confidence: 95 } });

    const payload = updateSpy.mock.calls[0][0];

    expect(payload.reason).toEqual({ algorithmVersion: "v1", aiVerifier: { verdict: "VERIFIED", confidence: 95 } });
    expect(payload).not.toHaveProperty("status");
  });

  it("never throws when the select fails", async () => {
    fromSpy.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) });

    await expect(patchDealReason("deal-1", { x: 1 })).resolves.toBeUndefined();
  });
});

describe("loadDueWebsiteDealCandidates", () => {
  it("filters to web-crawl-sourced listings only", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                lte: () => ({
                  order: () => ({
                    limit: () =>
                      Promise.resolve({
                        data: [
                          { id: "deal-web", detected_at: "2026-01-01T00:00:00.000Z", listing: { marketplace_id: "mkt-web" } },
                          { id: "deal-trusted", detected_at: "2026-01-01T00:00:01.000Z", listing: { marketplace_id: "mkt-trusted" } },
                        ],
                        error: null,
                      }),
                  }),
                }),
              }),
            }),
          }),
        };
      }

      if (table === "data_sources") {
        return { select: () => ({ eq: () => Promise.resolve({ data: [{ marketplace_id: "mkt-web" }], error: null }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await loadDueWebsiteDealCandidates(60, 3);

    expect(result).toEqual([{ dealId: "deal-web" }]);
  });

  it("degrades to an empty array on a query error, never throws", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") {
        return { select: () => ({ eq: () => ({ eq: () => ({ lte: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) }) }) }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    await expect(loadDueWebsiteDealCandidates(60, 3)).resolves.toEqual([]);
  });

  it("returns an empty array for a non-positive limit without querying", async () => {
    await expect(loadDueWebsiteDealCandidates(60, 0)).resolves.toEqual([]);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
