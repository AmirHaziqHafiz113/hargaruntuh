import { describe, expect, it, vi } from "vitest";

const { safeFetchTextMock } = vi.hoisted(() => ({ safeFetchTextMock: vi.fn() }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", async () => {
  const actual = await vi.importActual<typeof import("@/ingestion/adapters/web-crawl/discovery/fetch")>(
    "@/ingestion/adapters/web-crawl/discovery/fetch"
  );

  return { ...actual, safeFetchText: safeFetchTextMock };
});

import type { DiscoveredPageRow } from "@/ingestion/adapters/web-crawl/discovery/repository";

import { buildScoutEvidence } from "./build-evidence";
import { MAX_SAMPLE_DISCOUNTS, MAX_SAMPLE_PRODUCT_TITLES } from "./config";

const HOSTNAME = "www.example.com";

function row(url: string): DiscoveredPageRow {
  return {
    id: url,
    normalizedUrl: url,
    url,
    pageType: "sale",
    pageTypeConfidence: 0.7,
    pageTypeReason: null,
    discoveryStatus: "discovered",
    discoveryMethod: "root",
    discoveredFrom: null,
    robotsAllowed: true,
    firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastCheckedAt: null,
    nextCheckAt: null,
    watchLastChangedAt: null,
  } as DiscoveredPageRow;
}

function html(productTitles: number, discounts: number) {
  const products = Array.from(
    { length: productTitles },
    (_, i) => `<a href="/product/item-${i}">Item ${i} <span>-${10 + i}%</span></a>`
  ).join("\n");

  void discounts;

  return `<!doctype html><html><head><title>Hot Deals Page</title></head><body>${products}</body></html>`;
}

describe("buildScoutEvidence — bounded, no raw HTML (Part E)", () => {
  it("caps sample titles/discounts and never includes a raw HTML field", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/hot-deals/",
      contentType: "text/html",
      text: html(8, 8),
    });

    const entries = await buildScoutEvidence({ candidates: [row("https://www.example.com/hot-deals/")], hostname: HOSTNAME });

    expect(entries).toHaveLength(1);
    const evidence = entries[0].evidence;

    expect(evidence.sampleProductTitles.length).toBeLessThanOrEqual(MAX_SAMPLE_PRODUCT_TITLES);
    expect(evidence.sampleDiscounts.length).toBeLessThanOrEqual(MAX_SAMPLE_DISCOUNTS);
    expect(evidence.pageTitle).toBe("Hot Deals Page");
    expect(Object.keys(evidence)).not.toContain("html");
    expect(JSON.stringify(evidence)).not.toContain("<html>");
  });

  it("derives productLinkCount/structuredProductCount/productSignalCount from the page", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/hot-deals/",
      contentType: "text/html",
      text: `<!doctype html><html><body>
        <a href="/product/a">A</a>
        <a href="/product/b">B</a>
        <a href="/product/c">C</a>
      </body></html>`,
    });

    const entries = await buildScoutEvidence({ candidates: [row("https://www.example.com/hot-deals/")], hostname: HOSTNAME });

    expect(entries[0].evidence.productLinkCount).toBe(3);
    expect(entries[0].evidence.productSignalCount).toBe(3);
  });
});

describe("buildScoutEvidence — a fetch failure drops that candidate only", () => {
  it("skips a candidate whose fetch fails, without throwing", async () => {
    safeFetchTextMock.mockResolvedValueOnce({ ok: false, reason: "timeout" }).mockResolvedValueOnce({
      ok: true,
      url: "https://www.example.com/clearance/",
      contentType: "text/html",
      text: html(2, 2),
    });

    const entries = await buildScoutEvidence({
      candidates: [row("https://www.example.com/hot-deals/"), row("https://www.example.com/clearance/")],
      hostname: HOSTNAME,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].evidence.url).toBe("https://www.example.com/clearance/");
  });
});
