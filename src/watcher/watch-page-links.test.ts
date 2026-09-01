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
