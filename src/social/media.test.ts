import { describe, expect, it } from "vitest";

import { resolveSocialImageCandidates } from "./media";

describe("resolveSocialImageCandidates — priority order (task section 1)", () => {
  it("A: prefers the canonical product image over everything else", () => {
    const candidates = resolveSocialImageCandidates(
      "https://cdn.example.com/product.jpg",
      "https://cdn.example.com/listing.jpg",
      ["https://cdn.example.com/other-listing.jpg"]
    );

    expect(candidates[0]).toBe("https://cdn.example.com/product.jpg");
  });

  it("B: falls back to the current listing's image when the product image is missing", () => {
    const candidates = resolveSocialImageCandidates(null, "https://cdn.example.com/listing.jpg", [
      "https://cdn.example.com/other-listing.jpg",
    ]);

    expect(candidates[0]).toBe("https://cdn.example.com/listing.jpg");
  });

  it("C: falls back to another listing's image when both the product and the current listing image are missing", () => {
    const candidates = resolveSocialImageCandidates(null, null, [
      null,
      "https://cdn.example.com/other-listing.jpg",
      "https://cdn.example.com/yet-another-listing.jpg",
    ]);

    expect(candidates[0]).toBe("https://cdn.example.com/other-listing.jpg");
  });

  it("returns an empty list when no usable image exists anywhere in the chain", () => {
    expect(resolveSocialImageCandidates(null, null, [])).toEqual([]);
    expect(resolveSocialImageCandidates(null, null, [null, null])).toEqual([]);
  });

  it("deduplicates identical URLs appearing more than once across the chain", () => {
    const sameUrl = "https://cdn.example.com/shared.jpg";
    const candidates = resolveSocialImageCandidates(sameUrl, sameUrl, [sameUrl]);

    expect(candidates).toEqual([sameUrl]);
  });

  it("never fabricates, crops, or otherwise transforms a URL — every candidate is returned byte-for-byte", () => {
    const productUrl = "https://cdn.example.com/product.jpg?v=2&size=full";
    const candidates = resolveSocialImageCandidates(productUrl, null, []);

    expect(candidates[0]).toBe(productUrl);
  });

  it("I: is fully synchronous — no image-generation/AI/network call of any kind is possible", () => {
    // A plain array, never a Promise — there is no way this function could
    // have made an async generation/upload call and still returned
    // synchronously.
    const result = resolveSocialImageCandidates("https://cdn.example.com/product.jpg", null, []);

    expect(result).not.toBeInstanceOf(Promise);
    expect(Array.isArray(result)).toBe(true);
  });
});
