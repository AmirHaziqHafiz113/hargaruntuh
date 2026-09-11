import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchTextMock } = vi.hoisted(() => ({ safeFetchTextMock: vi.fn() }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", () => ({
  safeFetchText: safeFetchTextMock,
  createSingleFetchBudget: (maxRedirects: number) => ({ remaining: maxRedirects + 1 }),
}));

import {
  JSON_LD_PRICE_SPECIFICATION_ONLY_HTML,
  JSON_LD_PRICE_SPECIFICATION_OUT_OF_STOCK_HTML,
  MULTIPLE_UNRELATED_PRICES_HTML,
  OLD_PRICE_DEL_HTML,
} from "@/ingestion/adapters/web-crawl/test-fixtures";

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

describe("inspectCandidateProductPage — production currentPrice=null diagnosis: the REAL confirmed page shape (production-diagnosis follow-up)", () => {
  it("extracts a real, ingestible currentPrice+referencePrice from the CONFIRMED production JSON-LD priceSpecification-only shape — the exact fix for currentPrice=null", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: JSON_LD_PRICE_SPECIFICATION_ONLY_HTML, url: URL });

    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");

    expect(candidate).not.toBeNull();
    expect(candidate?.currentPrice).toBe(3199);
    expect(candidate?.referencePrice).toBe(4999);
    expect(candidate?.listing).not.toBeNull();
    expect(candidate?.priceSignals?.jsonLdProductFound).toBe(true);
    expect(candidate?.priceSignals?.jsonLdOfferFound).toBe(true);
    expect(candidate?.priceSignals?.offerPriceFound).toBe(true);
  });

  it("still extracts a price for the same shape when out of stock — availability gating happens at the deal filter, not extraction (Part 17 fixture G groundwork)", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: JSON_LD_PRICE_SPECIFICATION_OUT_OF_STOCK_HTML, url: URL });

    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");

    expect(candidate).not.toBeNull();
    expect(candidate?.availability).toBe("out_of_stock");
    expect(candidate?.currentPrice).toBe(129);
  });
});

describe("inspectCandidateProductPage — product-detail CPU-runaway follow-up: production-shape regression (Haier 20kg washer, task item 7)", () => {
  // Same confirmed production shape as JSON_LD_PRICE_SPECIFICATION_ONLY_HTML,
  // Haier's own numbers, PLUS realistic "S-Coin cashback" campaign noise
  // (extra scripts/banners a sitewide promo adds to every product page, not
  // just hub pages) — the exact production regression this follow-up fixes.
  const HAIER_WASHER_WITH_CAMPAIGN_NOISE_HTML = `<!doctype html><html><head>
<title>Haier 20kg Top Load Washer Inverter</title>
<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Product",
      "name": "Haier 20kg Top Load Washer Inverter",
      "sku": "HAIER-WTL20-INV",
      "offers": [
        {
          "@type": "Offer",
          "priceSpecification": [
            { "@type": "UnitPriceSpecification", "price": "2199.00", "priceCurrency": "MYR" },
            { "@type": "UnitPriceSpecification", "price": "2999.00", "priceCurrency": "MYR", "priceType": "https://schema.org/ListPrice" }
          ],
          "availability": "https://schema.org/InStock"
        }
      ]
    }
  ]
}
</script>
${Array.from({ length: 20 }, (_, i) => `<script>window.__campaign${i} = { banner: "S-Coin cashback up to 70%", tier: ${i} };</script>`).join("\n")}
</head><body>
<div class="s-coin-banner">Unwrap 100% S-Coin cashback joy this season!</div>
${Array.from({ length: 300 }, (_, i) => `<a href="/promo/related-${i}/">Related deal ${i} — up to 70% S-Coin cashback</a>`).join("\n")}
</body></html>`;

  it("completes detail extraction quickly and correctly for the exact production shape — currentPrice=2199, referencePrice=2999, correct evidence tiers, no runaway CPU-style synchronous loop", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HAIER_WASHER_WITH_CAMPAIGN_NOISE_HTML, url: URL });

    const startedAt = Date.now();
    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.senheng.com.my/season-of-giving-up-70-s-coin-cashback/");
    const durationMs = Date.now() - startedAt;

    // Generous CI-safe bound — a real regression here would take orders of
    // magnitude longer (seconds to minutes), not milliseconds.
    expect(durationMs).toBeLessThan(2000);

    expect(candidate).not.toBeNull();
    expect(candidate?.currentPrice).toBe(2199);
    expect(candidate?.referencePrice).toBe(2999);
    expect(candidate?.currentPriceEvidence).toBe("SCHEMA_ORG_PRICE_SPECIFICATION");
    expect(candidate?.referencePriceEvidence).toBe("SCHEMA_ORG_LIST_PRICE");
    expect(candidate?.availability).toBe("in_stock");
    expect(candidate?.listing).not.toBeNull();
  });

  it("reports fetchMs/extractMs via the optional timing hook without changing the returned candidate", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: true, text: HAIER_WASHER_WITH_CAMPAIGN_NOISE_HTML, url: URL });
    const onTiming = vi.fn();

    const candidate = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals", onTiming);

    expect(candidate?.currentPrice).toBe(2199);
    expect(onTiming).toHaveBeenCalledTimes(1);
    const timings = onTiming.mock.calls[0][0];

    expect(typeof timings.fetchMs).toBe("number");
    expect(typeof timings.extractMs).toBe("number");
    expect(timings.fetchMs).toBeGreaterThanOrEqual(0);
    expect(timings.extractMs).toBeGreaterThanOrEqual(0);
  });
});

describe("inspectCandidateProductPage — product-detail CPU-runaway follow-up: malformed/large detail page (task item 8)", () => {
  it("a noisy/malformed detail page (many scripts, many unclosed anchors, repeated price-like text) completes in bounded time with no runaway regex — extracts whatever it safely can, never throws", async () => {
    const manyUnclosedAnchors = Array.from({ length: 6000 }, (_, i) => `<a href="/promo/banner-${i}"><img src="/b${i}.jpg">`).join("");
    const manyScripts = Array.from({ length: 200 }, (_, i) => `<script>var x${i} = "RM ${i}.00 RM ${i + 1}.00";</script>`).join("\n");
    const repeatedPriceLikeText = Array.from({ length: 500 }, () => "RM 199.00 RM 299.00 ").join("");

    const html = `<!doctype html><html><head>
<title>Noisy Product Page</title>
<script type="application/ld+json">
{ "@type": "Product", "name": "Noisy Product Page", "sku": "NOISY-1", "offers": { "@type": "Offer", "price": "199.00", "priceCurrency": "MYR", "availability": "https://schema.org/InStock" } }
</script>
${manyScripts}
</head><body>
<p>${repeatedPriceLikeText}</p>
${manyUnclosedAnchors}
</body></html>`;

    safeFetchTextMock.mockResolvedValue({ ok: true, text: html, url: URL });

    const startedAt = Date.now();
    const result = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");
    const durationMs = Date.now() - startedAt;

    expect(durationMs).toBeLessThan(2000);
    // Structured JSON-LD data is still safely extracted despite the noise —
    // bounded processing never means losing a genuine, well-formed signal.
    expect(result).not.toBeNull();
    expect(result?.currentPrice).toBe(199);
  });

  it("an oversized detail page (over MAX_PRODUCT_DETAIL_HTML_CHARS) is never extracted at all — returns null safely, retryable, never a false candidate, never a false expiry", async () => {
    const { MAX_PRODUCT_DETAIL_HTML_CHARS } = await import("./config");

    safeFetchTextMock.mockResolvedValue({ ok: true, text: "x".repeat(MAX_PRODUCT_DETAIL_HTML_CHARS + 1), url: URL });
    const onTiming = vi.fn();

    const result = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals", onTiming);

    expect(result).toBeNull();
    expect(onTiming).toHaveBeenCalledWith(expect.objectContaining({ extractMs: 0 }));
  });

  it("a detail page exactly AT the bound is still processed normally", async () => {
    const { MAX_PRODUCT_DETAIL_HTML_CHARS } = await import("./config");
    const html = `<!doctype html><html><head><title>Padded</title>
<script type="application/ld+json">{ "@type": "Product", "name": "Padded", "sku": "PAD-1", "offers": { "price": "50.00", "priceCurrency": "MYR" } }</script>
</head><body>${"x".repeat(Math.max(0, MAX_PRODUCT_DETAIL_HTML_CHARS - 400))}</body></html>`;
    const padded = html.length <= MAX_PRODUCT_DETAIL_HTML_CHARS ? html : html.slice(0, MAX_PRODUCT_DETAIL_HTML_CHARS);

    safeFetchTextMock.mockResolvedValue({ ok: true, text: padded, url: URL });

    const result = await inspectCandidateProductPage(URL, CONTEXT, "https://www.example.com/hot-deals");

    expect(result).not.toBeNull();
  });
});
