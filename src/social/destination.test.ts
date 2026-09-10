import { describe, expect, it } from "vitest";

import { buildSocialDestinationUrl } from "./destination";

describe("buildSocialDestinationUrl", () => {
  it("builds a canonical cheapskit.com product URL", () => {
    expect(buildSocialDestinationUrl("samsung-27-gaming-monitor")).toBe(
      "https://cheapskit.com/products/samsung-27-gaming-monitor"
    );
  });

  it("never produces a www or workers.dev origin", () => {
    const url = buildSocialDestinationUrl("some-slug");

    expect(url.startsWith("https://cheapskit.com/")).toBe(true);
    expect(url).not.toContain("www.");
    expect(url).not.toContain("workers.dev");
  });
});

describe("buildSocialDestinationUrl — attribution (P: social campaign links must carry src/campaign)", () => {
  it("P: includes src and campaign as query params when both are given", () => {
    const url = buildSocialDestinationUrl("some-slug", { src: "x", campaign: "campaign-123" });

    expect(url).toBe("https://cheapskit.com/products/some-slug?src=x&campaign=campaign-123");
  });

  it("includes only src when campaign is absent", () => {
    const url = buildSocialDestinationUrl("some-slug", { src: "threads" });

    expect(url).toBe("https://cheapskit.com/products/some-slug?src=threads");
  });

  it("produces the exact same plain URL as before when no attribution is given — existing callers are unaffected", () => {
    expect(buildSocialDestinationUrl("some-slug", {})).toBe(buildSocialDestinationUrl("some-slug"));
  });
});
