import { describe, expect, it } from "vitest";

import { stripTrackingQueryParams } from "./url-normalize";

describe("stripTrackingQueryParams — tracking query differences normalized (task item 5/15)", () => {
  it("strips utm_* parameters", () => {
    expect(stripTrackingQueryParams("https://www.example.com/product/a?utm_source=email&utm_campaign=summer")).toBe(
      "https://www.example.com/product/a"
    );
  });

  it("strips fbclid/gclid/msclkid", () => {
    expect(stripTrackingQueryParams("https://www.example.com/product/a?fbclid=abc")).toBe("https://www.example.com/product/a");
    expect(stripTrackingQueryParams("https://www.example.com/product/a?gclid=abc")).toBe("https://www.example.com/product/a");
  });

  it("strips a cache-busting timestamp param", () => {
    expect(stripTrackingQueryParams("https://www.example.com/product/a?_t=1735689600")).toBe("https://www.example.com/product/a");
  });

  it("keeps genuine identity-bearing params", () => {
    expect(stripTrackingQueryParams("https://www.example.com/product/a?variant=blue")).toBe(
      "https://www.example.com/product/a?variant=blue"
    );
  });

  it("normalizes remaining-param ORDER so incidental ordering never causes a false difference", () => {
    const a = stripTrackingQueryParams("https://www.example.com/product/a?b=2&a=1");
    const b = stripTrackingQueryParams("https://www.example.com/product/a?a=1&b=2");

    expect(a).toBe(b);
  });

  it("two URLs differing only by tracking params normalize to the SAME value", () => {
    const first = stripTrackingQueryParams("https://www.example.com/product/a?utm_source=fb&_t=100");
    const second = stripTrackingQueryParams("https://www.example.com/product/a?utm_source=google&_t=200");

    expect(first).toBe(second);
  });

  it("leaves a URL with no query string untouched", () => {
    expect(stripTrackingQueryParams("https://www.example.com/product/a")).toBe("https://www.example.com/product/a");
  });

  it("never throws on a malformed URL", () => {
    expect(() => stripTrackingQueryParams("not a url")).not.toThrow();
  });
});
