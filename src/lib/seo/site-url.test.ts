import { describe, expect, it } from "vitest";

import { absoluteUrl, SITE_URL } from "./site-url";

describe("SITE_URL", () => {
  it("is the fixed production origin — no workers.dev, no www", () => {
    expect(SITE_URL).toBe("https://cheapskit.com");
  });
});

describe("absoluteUrl", () => {
  it("builds an absolute URL for a root path", () => {
    expect(absoluteUrl("/")).toBe("https://cheapskit.com/");
  });

  it("builds an absolute URL for a nested path", () => {
    expect(absoluteUrl("/products/some-slug")).toBe("https://cheapskit.com/products/some-slug");
  });

  it("preserves a query string", () => {
    expect(absoluteUrl("/search?q=earbuds")).toBe("https://cheapskit.com/search?q=earbuds");
  });

  it("throws for a path without a leading slash — programmer error, not user input", () => {
    expect(() => absoluteUrl("products/some-slug")).toThrow(/leading slash/);
  });
});
