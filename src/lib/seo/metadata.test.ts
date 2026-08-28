import { describe, expect, it } from "vitest";

import {
  buildOpenGraph,
  buildTwitter,
  canonicalAlternates,
  hasQueryParams,
  NOINDEX_FOLLOW,
  safeImageUrl,
} from "./metadata";

describe("safeImageUrl", () => {
  it("accepts an http(s) URL", () => {
    expect(safeImageUrl("https://cheapskit.com/img.jpg")).toBe("https://cheapskit.com/img.jpg");
    expect(safeImageUrl("http://example.com/img.jpg")).toBe("http://example.com/img.jpg");
  });

  it("rejects a non-http(s) protocol", () => {
    expect(safeImageUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeImageUrl("data:image/png;base64,AAAA")).toBeUndefined();
    expect(safeImageUrl("file:///etc/passwd")).toBeUndefined();
  });

  it("rejects a malformed URL", () => {
    expect(safeImageUrl("not-a-url")).toBeUndefined();
  });

  it("rejects null/undefined/blank", () => {
    expect(safeImageUrl(null)).toBeUndefined();
    expect(safeImageUrl(undefined)).toBeUndefined();
    expect(safeImageUrl("   ")).toBeUndefined();
  });
});

describe("canonicalAlternates", () => {
  it("builds an absolute canonical URL", () => {
    expect(canonicalAlternates("/deals")).toEqual({ canonical: "https://cheapskit.com/deals" });
  });
});

describe("NOINDEX_FOLLOW", () => {
  it("is index:false, follow:true — crawlable but not indexed", () => {
    expect(NOINDEX_FOLLOW).toEqual({ index: false, follow: true });
  });
});

describe("hasQueryParams", () => {
  it("false for an empty searchParams object", () => {
    expect(hasQueryParams({})).toBe(false);
  });

  it("true for any present key, known or not", () => {
    expect(hasQueryParams({ sort: "price-asc" })).toBe(true);
    expect(hasQueryParams({ page: "2" })).toBe(true);
    expect(hasQueryParams({ someUnknownParam: "x" })).toBe(true);
  });
});

describe("buildOpenGraph", () => {
  it("includes an image when it's a safe http(s) URL", () => {
    const og = buildOpenGraph({
      title: "Wireless Earbuds",
      description: "Track the price.",
      path: "/products/wireless-earbuds",
      imageUrl: "https://cdn.example.com/img.jpg",
    });

    expect(og.url).toBe("https://cheapskit.com/products/wireless-earbuds");
    expect(og.siteName).toBe("Cheapskit");
    expect(og.images).toEqual([{ url: "https://cdn.example.com/img.jpg" }]);
  });

  it("omits images when no safe image is given", () => {
    const og = buildOpenGraph({ title: "t", description: "d", path: "/deals", imageUrl: null });

    expect(og.images).toBeUndefined();
  });

  it("omits images for an unsafe image URL rather than emitting it anyway", () => {
    const og = buildOpenGraph({ title: "t", description: "d", path: "/deals", imageUrl: "javascript:alert(1)" });

    expect(og.images).toBeUndefined();
  });
});

describe("buildTwitter", () => {
  it("uses summary_large_image when a safe image is available", () => {
    const twitter = buildTwitter({ title: "t", description: "d", imageUrl: "https://cdn.example.com/a.jpg" });

    expect(twitter.card).toBe("summary_large_image");
    expect(twitter.images).toEqual(["https://cdn.example.com/a.jpg"]);
  });

  it("falls back to summary with no images when none is available", () => {
    const twitter = buildTwitter({ title: "t", description: "d", imageUrl: undefined });

    expect(twitter.card).toBe("summary");
    expect(twitter.images).toBeUndefined();
  });
});
