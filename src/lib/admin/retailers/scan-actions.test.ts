import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, revalidatePathMock, refreshMock, scanRetailerForDealsMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  refreshMock: vi.fn(),
  scanRetailerForDealsMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock, refresh: refreshMock }));
vi.mock("@/operations/retailers/scan", () => ({ scanRetailerForDeals: scanRetailerForDealsMock }));

import { scanRetailerForDealsAction } from "./scan-actions";
import { IDLE_SCAN_RETAILER_STATE } from "./scan-types";

const VALID_UUID = "11111111-1111-1111-1111-111111111111";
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
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("scanRetailerForDealsAction — authorization (Part M)", () => {
  it("calls requireAdmin() before anything else", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "not_found" });

    await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an invalid source id without calling the orchestration", async () => {
    const result = await scanRetailerForDealsAction("not-a-uuid", IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(scanRetailerForDealsMock).not.toHaveBeenCalled();
  });
});

describe("scanRetailerForDealsAction — success", () => {
  it("maps a successful scan to a compact summary and revalidates + refreshes", async () => {
    scanRetailerForDealsMock.mockResolvedValue({
      status: "ok",
      result: {
        discovery: DISCOVERY_RESULT,
        candidatesAnalyzed: 18,
        candidatesDeferred: 0,
        dealPagesRegistered: 3,
        verdicts: [{ url: "https://x.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" }],
        aiProvider: "deepseek",
        aiModel: "deepseek-v4-flash",
      },
    });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result).toEqual({
      status: "ok",
      summary: {
        pagesDiscovered: 18,
        candidatesAnalyzed: 18,
        candidatesDeferred: 0,
        dealPagesRegistered: 3,
        verdicts: [{ url: "https://x.com/hot-deals/", verdict: "WATCH", confidence: 90, reason: "ok" }],
        aiProvider: "deepseek",
        aiModel: "deepseek-v4-flash",
      },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });
});

describe("scanRetailerForDealsAction — AI unavailable degrades gracefully (Part 2/25)", () => {
  it("not_configured produces a clear, retryable message and still revalidates (discovery DID run)", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "ai_unavailable", reason: "not_configured", discovery: DISCOVERY_RESULT });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result.status).toBe("ai_unavailable");
    if (result.status === "ai_unavailable") {
      expect(result.message).toContain("Scan Now");
      expect(result.pagesDiscovered).toBe(18);
    }
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("a transient reason (timeout/429) also degrades gracefully", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "ai_unavailable", reason: "timeout", discovery: DISCOVERY_RESULT });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result.status).toBe("ai_unavailable");
  });
});

describe("scanRetailerForDealsAction — source eligibility / generic failure never leaks raw errors", () => {
  it("not_found", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "not_found" });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Source not found." });
  });

  it("not_web_crawl", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "not_web_crawl" });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "This source is not a website source." });
  });

  it("generic error never exposes internals", async () => {
    scanRetailerForDealsMock.mockResolvedValue({ status: "error" });

    const result = await scanRetailerForDealsAction(VALID_UUID, IDLE_SCAN_RETAILER_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Scan failed. Please try again." });
  });
});
