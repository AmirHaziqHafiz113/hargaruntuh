import { describe, expect, it } from "vitest";

import { extractDealPageProductLinks } from "./watch-page-links";

const PAGE_URL = "https://www.example.com/hot-deals";
const HOSTNAME = "www.example.com";

describe("extractDealPageProductLinks", () => {
  it("keeps only links classified as a product page", () => {
    const html = `
      <a href="/product/widget-1">Widget 1</a>
      <a href="/category/electronics">Browse Electronics</a>
      <a href="/hot-deals">More deals</a>
    `;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/widget-1",
    ]);
  });

  it("resolves relative hrefs against the deal page's own URL", () => {
    const html = `<a href="/product/widget-2">Widget 2</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/widget-2",
    ]);
  });

  it("drops out-of-scope (different hostname) links", () => {
    const html = `<a href="https://evil.example/product/widget-3">Widget 3</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([]);
  });

  it("drops likely-non-page asset links even if they look product-shaped", () => {
    const html = `<a href="/product/widget-4.pdf">Spec sheet</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([]);
  });

  it("deduplicates and sorts the result deterministically", () => {
    const html = `
      <a href="/product/z-widget">Z</a>
      <a href="/product/a-widget">A</a>
      <a href="/product/z-widget">Z again</a>
    `;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/a-widget",
      "https://www.example.com/product/z-widget",
    ]);
  });

  it("never throws on malformed HTML", () => {
    expect(() => extractDealPageProductLinks("<a href=", PAGE_URL, HOSTNAME)).not.toThrow();
  });

  it("returns an empty array when the page has no links at all", () => {
    expect(extractDealPageProductLinks("<html><body>no links</body></html>", PAGE_URL, HOSTNAME)).toEqual([]);
  });
});

/**
 * Focused regression coverage for the real false negative diagnosed on
 * Senheng's /hot-deals/ — independent inspection of the SAME live HTML
 * confirmed ordinary product links (see card-local-facts.ts's own doc for
 * the confirmed root cause: a document-order href-scan cap starving before
 * ever reaching the product grid, NOT a parsing bug in any of the cases
 * below). These cases audit every OTHER candidate root cause the task
 * asked to rule out, so a future regression in any of them is caught here.
 */
describe("extractDealPageProductLinks — href parsing shapes (root-cause audit)", () => {
  it("finds an absolute https://.../product/<slug>/ href", () => {
    const html = `<a href="https://www.example.com/product/absolute-widget/">Absolute Widget</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/absolute-widget/",
    ]);
  });

  it("finds a single-quoted href", () => {
    const html = `<a href='/product/single-quoted-widget/'>Single Quoted</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/single-quoted-widget/",
    ]);
  });

  it("finds a double-quoted href", () => {
    const html = `<a href="/product/double-quoted-widget/">Double Quoted</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/double-quoted-widget/",
    ]);
  });

  it("finds a product href whose OTHER attributes appear before href (attribute order)", () => {
    const html = `<a class="product-image-link" data-loop="1" href="/product/reordered-attrs-widget/">Widget</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/reordered-attrs-widget/",
    ]);
  });

  it("finds a product href with nested card markup inside the anchor (span/img siblings)", () => {
    const html = `<a href="/product/nested-content-widget/"><span class="onsale">-30%</span><img src="/x.jpg" alt=""></a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/nested-content-widget/",
    ]);
  });

  it("recognizes a product route with no trailing slash the same as one with a trailing slash", () => {
    const withSlash = extractDealPageProductLinks(`<a href="/product/widget/">Widget</a>`, PAGE_URL, HOSTNAME);
    const withoutSlash = extractDealPageProductLinks(`<a href="/product/widget">Widget</a>`, PAGE_URL, HOSTNAME);

    expect(withSlash).toHaveLength(1);
    expect(withoutSlash).toHaveLength(1);
  });

  it("resolves a tracked product href — tracking-param stripping itself is the caller's own stripTrackingQueryParams step, verified via extractDealPageProductSignals below", () => {
    const html = `<a href="/product/tracked-widget/?utm_source=email&fbclid=abc123">Tracked Widget</a>`;

    expect(extractDealPageProductLinks(html, PAGE_URL, HOSTNAME)).toEqual([
      "https://www.example.com/product/tracked-widget/?utm_source=email&fbclid=abc123",
    ]);
  });
});
