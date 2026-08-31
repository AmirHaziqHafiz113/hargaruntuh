import { describe, expect, it } from "vitest";

import { checkWebCrawlSourceReadiness } from "./configuration";

describe("checkWebCrawlSourceReadiness", () => {
  it("reports not_web_crawl for a different source type", () => {
    expect(checkWebCrawlSourceReadiness("api", { version: 1, rootUrl: "https://x", hostname: "x" })).toEqual({
      ready: false,
      reason: "not_web_crawl",
    });
  });

  it("reports invalid_configuration for a malformed configuration", () => {
    expect(checkWebCrawlSourceReadiness("web-crawl", { version: 1 })).toEqual({
      ready: false,
      reason: "invalid_configuration",
    });
  });

  it("reports ready with the parsed configuration for a valid web-crawl source", () => {
    const configuration = { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" };

    expect(checkWebCrawlSourceReadiness("web-crawl", configuration)).toEqual({ ready: true, configuration });
  });
});
