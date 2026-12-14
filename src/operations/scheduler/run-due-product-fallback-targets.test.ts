import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  loadDueProductFallbackTargetsMock,
  inspectFilterVerifyAndCreateMock,
  createDeepSeekDealVerifierMock,
  loadKnownListingPricesMock,
} = vi.hoisted(() => ({
  loadDueProductFallbackTargetsMock: vi.fn(),
  inspectFilterVerifyAndCreateMock: vi.fn(),
  createDeepSeekDealVerifierMock: vi.fn(),
  loadKnownListingPricesMock: vi.fn(),
}));

vi.mock("@/watcher/due-product-fallback-targets", () => ({ loadDueProductFallbackTargets: loadDueProductFallbackTargetsMock }));
vi.mock("@/watcher/process-watch-target", () => ({ inspectFilterVerifyAndCreate: inspectFilterVerifyAndCreateMock }));
vi.mock("@/ai/deal-verifier/deepseek-verifier", () => ({ createDeepSeekDealVerifier: createDeepSeekDealVerifierMock }));
vi.mock("@/watcher/known-listing-prices", () => ({ loadKnownListingPrices: loadKnownListingPricesMock }));

import { MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK } from "@/watcher/config";

import { runDueProductFallbackTargets } from "./run-due-product-fallback-targets";

function dueTarget(id: string) {
  return {
    context: {
      dataSourceId: `source-${id}`,
      sourceSlug: `retailer-${id}`,
      hostname: `www.example-${id}.com`,
      marketplaceSlug: `retailer-${id}`,
      merchantName: `Retailer ${id}`,
      externalMerchantId: `retailer-${id}`,
      retailerName: `Retailer ${id}`,
    },
    target: { discoveredPageId: `page-${id}`, url: `https://www.example-${id}.com/product/${id}`, normalizedUrl: `https://www.example-${id}.com/product/${id}` },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  createDeepSeekDealVerifierMock.mockReturnValue({ verify: vi.fn() });
  loadKnownListingPricesMock.mockResolvedValue(new Map());
  inspectFilterVerifyAndCreateMock.mockImplementation(async (_url, _selection, _context, _watchUrl, _verifier, _prevPrice, result) => {
    result.candidatesInspected += 1;
  });
});

describe("runDueProductFallbackTargets — generic Website Retailer discovery, Tier 3 (task Part A)", () => {
  it("F: bounded to MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK via the due query's own limit param", async () => {
    loadDueProductFallbackTargetsMock.mockResolvedValue([]);

    await runDueProductFallbackTargets(new Date());

    expect(loadDueProductFallbackTargetsMock).toHaveBeenCalledWith(expect.any(Date), MAX_PRODUCT_FALLBACK_TARGETS_PER_TICK);
  });

  it("I: reuses the EXACT existing product-detail/filter/verify pipeline (inspectFilterVerifyAndCreate) — never a duplicated chain", async () => {
    loadDueProductFallbackTargetsMock.mockResolvedValue([dueTarget("1")]);

    await runDueProductFallbackTargets(new Date());

    expect(inspectFilterVerifyAndCreateMock).toHaveBeenCalledTimes(1);
    expect(inspectFilterVerifyAndCreateMock).toHaveBeenCalledWith(
      "https://www.example-1.com/product/1",
      "delta",
      dueTarget("1").context,
      "https://www.example-1.com/product/1",
      expect.anything(),
      null,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
  });

  it("processes every due target returned, up to however many the due query itself returned this tick", async () => {
    loadDueProductFallbackTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2"), dueTarget("3")]);

    const result = await runDueProductFallbackTargets(new Date());

    expect(inspectFilterVerifyAndCreateMock).toHaveBeenCalledTimes(3);
    expect(result).toEqual({ status: "ok", summary: expect.objectContaining({ checked: 3 }) });
  });

  it("one target throwing unexpectedly never stops the loop over the remaining due targets", async () => {
    loadDueProductFallbackTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2")]);
    inspectFilterVerifyAndCreateMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(undefined);

    const result = await runDueProductFallbackTargets(new Date());

    expect(inspectFilterVerifyAndCreateMock).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.summary.checked).toBe(2);
    }
  });

  it("returns an empty, ok summary when nothing is due", async () => {
    loadDueProductFallbackTargetsMock.mockResolvedValue([]);

    const result = await runDueProductFallbackTargets(new Date());

    expect(result).toEqual({
      status: "ok",
      summary: { checked: 0, candidatesInspected: 0, candidatesFilteredOut: 0, dealCandidatesCreated: 0, dealsExpired: 0, deferredForHeadroom: 0, results: [] },
    });
  });
});
