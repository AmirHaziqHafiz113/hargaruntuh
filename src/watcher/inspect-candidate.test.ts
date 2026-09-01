import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchTextMock } = vi.hoisted(() => ({ safeFetchTextMock: vi.fn() }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({ safeFetchText: safeFetchTextMock }));

import { OLD_PRICE_DEL_HTML, MULTIPLE_UNRELATED_PRICES_HTML } from "@/ingestion/adapters/web-crawl/test-fixtures";

import { inspectCandidateProductPage } from "./inspect-candidate";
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

const URL = "https://www.example.com/product/blender";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("inspectCandidateProductPage — reuses the existing extraction pipeline (task item 4)", () => {
  it("returns a candidate with a trustworthy discount when the page has a genuine was-price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: OLD_PRICE_DEL_HTML, url: URL });

    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");

    expect(candidate).not.toBeNull();
    expect(candidate?.currentPrice).toBe(89);
    expect(candidate?.referencePrice).toBe(129);
    expect(candidate?.listing).not.toBeNull();
    expect(candidate?.provenanceWatchUrl).toBe("https://www.example.com/hot-deals");
  });

  it("does not treat installment/unrelated price noise as a reference price", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: MULTIPLE_UNRELATED_PRICES_HTML, url: URL });

    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");

    expect(candidate).not.toBeNull();
    expect(candidate?.referencePrice).toBeNull();
  });

  it("returns null (never throws) when the fetch fails", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    await expect(inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals")).resolves.toBeNull();
  });

  it("returns null when the page shows no meaningful product evidence at all", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: "<html><body>Just an article, not a product.</body></html>", url: URL });

    await expect(inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals")).resolves.toBeNull();
  });
});
