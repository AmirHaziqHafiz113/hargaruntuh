import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, createSocialCandidatesForDealMock, recordOperationalEventMock, isAutomaticSocialGenerationEnabledMock } =
  vi.hoisted(() => ({
    fromSpy: vi.fn(),
    createSocialCandidatesForDealMock: vi.fn(),
    recordOperationalEventMock: vi.fn(),
    isAutomaticSocialGenerationEnabledMock: vi.fn(),
  }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("../service", () => ({ createSocialCandidatesForDeal: createSocialCandidatesForDealMock }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));
vi.mock("./feature-flag", () => ({ isAutomaticSocialGenerationEnabled: isAutomaticSocialGenerationEnabledMock }));

import { autoQueueSocialCandidatesForActivatedDeals, type ActivatedDealForAutoSocial } from "./queue-service";

const T0 = new Date("2026-08-29T12:00:00.000Z");

const DEAL: ActivatedDealForAutoSocial = {
  dealId: "deal-1",
  score: 90,
  discountPercent: 30,
  savingsAmount: 100,
  currentPrice: 649,
  referencePrice: 899,
};

function mockRateLimitState(rows: Array<{ created_at: string }>) {
  fromSpy.mockImplementation((table: string) => {
    if (table !== "social_posts") {
      throw new Error(`unexpected table: ${table}`);
    }

    return {
      select: (columns: string) => {
        if (columns === "created_at") {
          return { eq: () => ({ gte: () => Promise.resolve({ data: rows, error: null }) }) };
        }

        // price-snapshot lookup
        return { eq: () => Promise.resolve({ data: [], error: null }) };
      },
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  isAutomaticSocialGenerationEnabledMock.mockReturnValue(true);
  createSocialCandidatesForDealMock.mockResolvedValue({
    status: "ok",
    created: [{ id: "post-1", platform: "x", status: "pending_review", contentVersion: 1, alreadyExisted: false }],
  });
  mockRateLimitState([]);
});

describe("autoQueueSocialCandidatesForActivatedDeals — disabled feature gate", () => {
  it("does nothing at all when the feature flag is disabled — no queries, no creation calls", async () => {
    isAutomaticSocialGenerationEnabledMock.mockReturnValue(false);

    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    expect(fromSpy).not.toHaveBeenCalled();
    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();
  });
});

describe("autoQueueSocialCandidatesForActivatedDeals — generation source", () => {
  it("always calls createSocialCandidatesForDeal with generationSource: 'automated'", async () => {
    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    expect(createSocialCandidatesForDealMock).toHaveBeenCalledWith(
      "deal-1",
      expect.objectContaining({ generationSource: "automated" })
    );
  });

  it("targets the configured default automated platforms (x, threads, tiktok)", async () => {
    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    const calledPlatforms = createSocialCandidatesForDealMock.mock.calls.map((call) => call[1].platforms[0]);

    expect(calledPlatforms.sort()).toEqual(["threads", "tiktok", "x"]);
  });
});

describe("autoQueueSocialCandidatesForActivatedDeals — policy filtering", () => {
  it("never calls createSocialCandidatesForDeal for a deal the policy rejects", async () => {
    const lowScoreDeal: ActivatedDealForAutoSocial = { ...DEAL, dealId: "deal-low", score: 1 };

    await autoQueueSocialCandidatesForActivatedDeals([lowScoreDeal], T0);

    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();
  });
});

describe("autoQueueSocialCandidatesForActivatedDeals — failure isolation and operational events", () => {
  it("records an operational event when createSocialCandidatesForDeal reports an error", async () => {
    createSocialCandidatesForDealMock.mockResolvedValue({ status: "error", message: "insert failed" });

    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "social_candidate_generation_failed" })
    );
  });

  it("does NOT record an operational event for a normal ineligible/not_found outcome (not a failure)", async () => {
    createSocialCandidatesForDealMock.mockResolvedValue({ status: "ineligible", reason: "not active anymore" });

    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    expect(recordOperationalEventMock).not.toHaveBeenCalled();
  });

  it("never throws even when createSocialCandidatesForDeal itself rejects", async () => {
    createSocialCandidatesForDealMock.mockRejectedValue(new Error("boom"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(autoQueueSocialCandidatesForActivatedDeals([DEAL], T0)).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("never throws when the rate-limit query itself fails, and skips the whole pass", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({ eq: () => ({ gte: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(autoQueueSocialCandidatesForActivatedDeals([DEAL], T0)).resolves.toBeUndefined();
    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });
});

describe("autoQueueSocialCandidatesForActivatedDeals — no network calls", () => {
  it("never invokes global fetch, directly or indirectly", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("fetch must not be called by the auto-social pipeline");
    });

    await autoQueueSocialCandidatesForActivatedDeals([DEAL], T0);

    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});

describe("autoQueueSocialCandidatesForActivatedDeals — empty input", () => {
  it("does nothing when no deals activated this pass", async () => {
    await autoQueueSocialCandidatesForActivatedDeals([], T0);

    expect(fromSpy).not.toHaveBeenCalled();
    expect(createSocialCandidatesForDealMock).not.toHaveBeenCalled();
  });
});
