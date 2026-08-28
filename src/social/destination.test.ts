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
