import { describe, expect, it } from "vitest";

import { confirmProductExtraction } from "./confirm";
import { extractProductFromHtml } from "./extract";
import {
  JSON_LD_MISSING_PRICE_HTML,
  JSON_LD_NO_SKU_HTML,
  JSON_LD_PRODUCT_HTML,
  MICRODATA_ONLY_HTML,
  NO_EVIDENCE_HTML,
  OG_ONLY_HTML,
  PURE_MALFORMED_JSON_LD_HTML,
} from "./test-fixtures";

const CONTEXT = { hostname: "www.example.com", externalMerchantId: "merchant-1" };

describe("confirmProductExtraction", () => {
  it("confirms a JSON-LD Product with a valid Offer price and a SKU", () => {
    const extraction = extractProductFromHtml(JSON_LD_PRODUCT_HTML, "https://www.example.com/product/wireless-mouse", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    expect(confirmation.confirmed).toBe(true);
  });

  it("confirms a JSON-LD Product with a valid Offer price even with no SKU (identity falls back to canonical URL)", () => {
    const extraction = extractProductFromHtml(JSON_LD_NO_SKU_HTML, "https://www.example.com/product/desk-lamp", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    expect(confirmation.confirmed).toBe(true);
  });

  it("does NOT confirm a page whose facts came only from OpenGraph/product meta tags", () => {
    const extraction = extractProductFromHtml(OG_ONLY_HTML, "https://www.example.com/product/speaker", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    expect(confirmation.confirmed).toBe(false);
  });

  it("does NOT confirm a page whose facts came only from the microdata/heuristic fallback", () => {
    const extraction = extractProductFromHtml(MICRODATA_ONLY_HTML, "https://www.example.com/product/widget", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    expect(confirmation.confirmed).toBe(false);
  });

  it("does NOT confirm a page with no valid current price (not ingestible yet)", () => {
    const extraction = extractProductFromHtml(JSON_LD_MISSING_PRICE_HTML, "https://www.example.com/product/notebook", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    expect(extraction.ok).toBe(false);
    expect(confirmation.confirmed).toBe(false);
  });

  it("does NOT confirm, and never throws, when structured data is malformed and no fallback evidence exists", () => {
    const extraction = extractProductFromHtml(PURE_MALFORMED_JSON_LD_HTML, "https://www.example.com/some-page", CONTEXT);

    expect(() => confirmProductExtraction(extraction)).not.toThrow();
    expect(confirmProductExtraction(extraction).confirmed).toBe(false);
  });

  it("does NOT confirm a page with no product evidence at all — a safe failure, never a throw", () => {
    const extraction = extractProductFromHtml(NO_EVIDENCE_HTML, "https://www.example.com/about-us", CONTEXT);

    expect(() => confirmProductExtraction(extraction)).not.toThrow();
    expect(confirmProductExtraction(extraction).confirmed).toBe(false);
  });

  it("an article-shaped page (no JSON-LD Product) that merely mentions a price in text is never confirmed", () => {
    const articleHtml = `<!doctype html><html><head><title>Best TVs of 2026</title></head><body>
      <p>The Samsung QA65 retails for RM 3,499.00 and the LG C3 for RM 4,299.00 — both great choices.</p>
    </body></html>`;

    const extraction = extractProductFromHtml(articleHtml, "https://www.example.com/best-tv-size-for-every-living-room/", CONTEXT);
    const confirmation = confirmProductExtraction(extraction);

    // No JSON-LD, no OG price meta, no microdata price — extraction itself
    // finds no reliable price evidence in free body text (by design, see
    // extract.ts's own doc: it never scans arbitrary body text for prices).
    expect(extraction.ok).toBe(false);
    expect(confirmation.confirmed).toBe(false);
  });
});
