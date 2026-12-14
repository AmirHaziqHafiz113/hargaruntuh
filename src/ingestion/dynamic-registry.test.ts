import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, checkWebCrawlMonitoringReadinessMock, createWebCrawlAdapterMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  checkWebCrawlMonitoringReadinessMock: vi.fn(),
  createWebCrawlAdapterMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./adapters/web-crawl/monitoring-readiness", () => ({
  checkWebCrawlMonitoringReadiness: checkWebCrawlMonitoringReadinessMock,
}));
vi.mock("./adapters/web-crawl/adapter", () => ({ createWebCrawlAdapter: createWebCrawlAdapterMock }));

import { LOCAL_FIXTURE_SOURCE_SLUG } from "./adapters/local-fixture-adapter";
import { SHOPEE_MY_SOURCE_SLUG } from "./adapters/shopee-my";
import { getDynamicSchedulingCapability, resolveAdapterForSource } from "./dynamic-registry";

function mockMarketplace(row: { slug: string; name: string } | null) {
  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: row, error: null }),
      }),
    }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("resolveAdapterForSource — existing static sources unchanged", () => {
  it("resolves local-fixture exactly as the static registry already does (development-only, runnable)", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await resolveAdapterForSource({
      id: "s1",
      slug: LOCAL_FIXTURE_SOURCE_SLUG,
      sourceType: "fixture",
      configuration: {},
      marketplaceId: null,
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.dealEvaluationAllowed).toBe(true);
    expect(fromSpy).not.toHaveBeenCalled();
    expect(checkWebCrawlMonitoringReadinessMock).not.toHaveBeenCalled();
  });

  it("blocks local-fixture in production, exactly as the static registry already does", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const result = await resolveAdapterForSource({
      id: "s1",
      slug: LOCAL_FIXTURE_SOURCE_SLUG,
      sourceType: "fixture",
      configuration: {},
      marketplaceId: null,
    });

    expect(result).toEqual({ ok: false, reason: "development_only" });
  });

  it("blocks shopee-my as not_configured, exactly as the static registry already does", async () => {
    const result = await resolveAdapterForSource({
      id: "s2",
      slug: SHOPEE_MY_SOURCE_SLUG,
      sourceType: "api",
      configuration: {},
      marketplaceId: null,
    });

    expect(result).toEqual({ ok: false, reason: "not_configured" });
  });
});

describe("resolveAdapterForSource — dynamic web-crawl resolution", () => {
  it("resolves a web-crawl source with no static entry to the generic adapter, with deal evaluation allowed (Phase 5 — automatic ACTIVATION is a separate, per-listing decision in src/deals/source-policy.ts)", async () => {
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });
    mockMarketplace({ slug: "example-retailer", name: "Example Retailer" });
    createWebCrawlAdapterMock.mockReturnValue({ sourceSlug: "example-retailer-site", load: vi.fn(), normalize: vi.fn() });

    const result = await resolveAdapterForSource({
      id: "s3",
      slug: "example-retailer-site",
      sourceType: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
      marketplaceId: "m1",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.dealEvaluationAllowed).toBe(true);

    result.createAdapter();
    expect(createWebCrawlAdapterMock).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceSlug: "example-retailer-site",
        target: expect.objectContaining({ marketplaceSlug: "example-retailer", merchantName: "Example Retailer" }),
      })
    );
  });

  it("blocks an invalid web-crawl configuration", async () => {
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({ status: "invalid_configuration" });

    const result = await resolveAdapterForSource({
      id: "s4",
      slug: "broken-retailer-site",
      sourceType: "web-crawl",
      configuration: { version: 1 },
      marketplaceId: "m1",
    });

    expect(result).toEqual({ ok: false, reason: "invalid_configuration" });
  });

  it("blocks a web-crawl source with no discovered product pages yet", async () => {
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "no_products_discovered",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });

    const result = await resolveAdapterForSource({
      id: "s5",
      slug: "fresh-retailer-site",
      sourceType: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
      marketplaceId: "m1",
    });

    expect(result).toEqual({ ok: false, reason: "no_products_discovered" });
  });

  it("blocks a web-crawl source with no marketplace_id", async () => {
    checkWebCrawlMonitoringReadinessMock.mockResolvedValue({
      status: "ready",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
    });

    const result = await resolveAdapterForSource({
      id: "s6",
      slug: "orphan-retailer-site",
      sourceType: "web-crawl",
      configuration: {},
      marketplaceId: null,
    });

    expect(result).toEqual({ ok: false, reason: "marketplace_missing" });
  });

  it("reports not_registered for an unregistered, non-web-crawl source type", async () => {
    const result = await resolveAdapterForSource({
      id: "s7",
      slug: "some-random-slug",
      sourceType: "manual",
      configuration: {},
      marketplaceId: null,
    });

    expect(result).toEqual({ ok: false, reason: "not_registered" });
  });
});

describe("getDynamicSchedulingCapability", () => {
  it("reports a web-crawl source as schedulable, even though it has no static registry entry", () => {
    expect(getDynamicSchedulingCapability({ slug: "example-retailer-site", sourceType: "web-crawl" })).toEqual({
      schedulable: true,
    });
  });

  it("falls back to the static registry's own answer for a non-web-crawl slug", () => {
    expect(getDynamicSchedulingCapability({ slug: LOCAL_FIXTURE_SOURCE_SLUG, sourceType: "fixture" })).toEqual({
      schedulable: false,
      reason: "scheduling_not_allowed",
    });
  });
});

describe("resolveAdapterForSource — shopee-my skips the generic post-import deal sweep", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("shopee-my resolves with dealEvaluationAllowed=false (its deals come only from the Shopee-specific verification)", async () => {
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");
    vi.stubEnv("NODE_ENV", "production");

    const result = await resolveAdapterForSource({ id: "s2", slug: SHOPEE_MY_SOURCE_SLUG, sourceType: "api", configuration: {}, marketplaceId: null });

    expect(result).toMatchObject({ ok: true, dealEvaluationAllowed: false, chunked: false });
  });

  it("other registered sources keep dealEvaluationAllowed=true", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await resolveAdapterForSource({ id: "s1", slug: LOCAL_FIXTURE_SOURCE_SLUG, sourceType: "fixture", configuration: {}, marketplaceId: null });

    expect(result.ok && result.dealEvaluationAllowed).toBe(true);
  });
});
