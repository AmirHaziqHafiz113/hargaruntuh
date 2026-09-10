import { describe, expect, it } from "vitest";

import { buildGoHref } from "./build-go-href";

describe("buildGoHref (P: social generated link includes campaign attribution)", () => {
  it("builds a plain placement-only href when no attribution is given", () => {
    expect(buildGoHref("listing-1", "product-page")).toBe("/go/listing-1?placement=product-page");
  });

  it("P: forwards src and campaign when both are present", () => {
    expect(buildGoHref("listing-1", "product-page", { src: "x", campaign: "campaign-123" })).toBe(
      "/go/listing-1?placement=product-page&src=x&campaign=campaign-123"
    );
  });

  it("forwards only src when campaign is absent", () => {
    expect(buildGoHref("listing-1", "product-page", { src: "threads" })).toBe("/go/listing-1?placement=product-page&src=threads");
  });

  it("omits src/campaign entirely when they are null or empty", () => {
    expect(buildGoHref("listing-1", "product-page", { src: null, campaign: "" })).toBe("/go/listing-1?placement=product-page");
  });
});
