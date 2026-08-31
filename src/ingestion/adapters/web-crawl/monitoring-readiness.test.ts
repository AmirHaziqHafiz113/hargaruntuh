import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { checkWebCrawlMonitoringReadiness } from "./monitoring-readiness";

function mockCount(count: number | null, error: { message: string } | null = null) {
  const chain = {
    eq: () => chain,
    then: (resolve: (value: unknown) => void) => resolve({ count, error }),
  };

  fromSpy.mockImplementation(() => ({ select: () => chain }));
}

const VALID_CONFIG = { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("checkWebCrawlMonitoringReadiness", () => {
  it("is invalid_configuration for a non-web-crawl source, without ever querying discovered_pages", async () => {
    const result = await checkWebCrawlMonitoringReadiness("api", VALID_CONFIG, "source-1");

    expect(result).toEqual({ status: "invalid_configuration" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("is invalid_configuration for a malformed configuration, without ever querying discovered_pages", async () => {
    const result = await checkWebCrawlMonitoringReadiness("web-crawl", { version: 1 }, "source-1");

    expect(result).toEqual({ status: "invalid_configuration" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("is no_products_discovered when configuration is valid but no product pages exist yet", async () => {
    mockCount(0);

    const result = await checkWebCrawlMonitoringReadiness("web-crawl", VALID_CONFIG, "source-1");

    expect(result).toEqual({ status: "no_products_discovered", configuration: VALID_CONFIG });
  });

  it("is ready when configuration is valid and at least one product page has been discovered", async () => {
    mockCount(3);

    const result = await checkWebCrawlMonitoringReadiness("web-crawl", VALID_CONFIG, "source-1");

    expect(result).toEqual({ status: "ready", configuration: VALID_CONFIG });
  });

  it("never makes an external fetch — only a local discovered_pages count", async () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal("fetch", fetchSpy);
    mockCount(1);

    await checkWebCrawlMonitoringReadiness("web-crawl", VALID_CONFIG, "source-1");

    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("treats a query error as no_products_discovered — conservative, never falsely ready", async () => {
    mockCount(null, { message: "db down" });

    const result = await checkWebCrawlMonitoringReadiness("web-crawl", VALID_CONFIG, "source-1");

    expect(result.status).toBe("no_products_discovered");
  });
});
