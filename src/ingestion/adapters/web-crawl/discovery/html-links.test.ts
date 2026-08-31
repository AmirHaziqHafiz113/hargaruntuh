import { describe, expect, it } from "vitest";

import { extractHrefs } from "./html-links";

describe("extractHrefs", () => {
  it("extracts double-quoted hrefs", () => {
    const html = `<a href="/product/1">One</a> <a href="/product/2">Two</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/product/1", "/product/2"]);
  });

  it("extracts single-quoted hrefs", () => {
    const html = `<a href='/category/shoes'>Shoes</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/category/shoes"]);
  });

  it("extracts unquoted hrefs", () => {
    const html = `<a href=/sale/summer class="btn">Sale</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/sale/summer"]);
  });

  it("ignores anchors with no href attribute", () => {
    const html = `<a class="btn">No link</a> <a href="/ok">Ok</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/ok"]);
  });

  it("respects other attributes appearing before href", () => {
    const html = `<a class="nav-link" data-id="5" href="/category/x">X</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/category/x"]);
  });

  it("caps the number of links returned", () => {
    const html = Array.from({ length: 20 }, (_, i) => `<a href="/p/${i}">${i}</a>`).join("");

    expect(extractHrefs(html, 5)).toHaveLength(5);
  });

  it("decodes &amp; in href values", () => {
    const html = `<a href="/search?a=1&amp;b=2">Search</a>`;

    expect(extractHrefs(html, 10)).toEqual(["/search?a=1&b=2"]);
  });

  it("returns an empty array for HTML with no anchors", () => {
    expect(extractHrefs("<html><body>no links here</body></html>", 10)).toEqual([]);
  });

  it("never throws on malformed HTML", () => {
    expect(() => extractHrefs("<a href=", 10)).not.toThrow();
    expect(() => extractHrefs("not html at all", 10)).not.toThrow();
  });
});
