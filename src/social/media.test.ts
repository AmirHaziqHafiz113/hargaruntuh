import { describe, expect, it } from "vitest";

import { resolveSocialImageUrl } from "./media";

describe("resolveSocialImageUrl — missing image handling", () => {
  it("prefers the listing's own image when present", () => {
    expect(resolveSocialImageUrl("https://example.com/listing.jpg", "https://example.com/product.jpg")).toBe(
      "https://example.com/listing.jpg"
    );
  });

  it("falls back to the product image when the listing has none", () => {
    expect(resolveSocialImageUrl(null, "https://example.com/product.jpg")).toBe("https://example.com/product.jpg");
  });

  it("returns null when neither image exists — a post is still valid without one", () => {
    expect(resolveSocialImageUrl(null, null)).toBeNull();
  });
});
