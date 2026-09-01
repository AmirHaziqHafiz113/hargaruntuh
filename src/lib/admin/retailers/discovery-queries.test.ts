import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, getDiscoveredPagesMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  getDiscoveredPagesMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({ getDiscoveredPages: getDiscoveredPagesMock }));

import { getAdminDiscoveredPagesPage, getAdminDiscoverySource } from "./discovery-queries";

function mockSourceRow(row: Record<string, unknown> | null) {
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

describe("getAdminDiscoverySource", () => {
  it("returns not_found when the source does not exist", async () => {
    mockSourceRow(null);

    const result = await getAdminDiscoverySource("missing");

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns not_found for a source that is not web-crawl", async () => {
    mockSourceRow({ id: "s1", name: "Shopee MY", source_type: "api", configuration: {} });

    const result = await getAdminDiscoverySource("s1");

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns the parsed rootUrl for a valid web-crawl source", async () => {
    mockSourceRow({
      id: "s1",
      name: "Harvey Norman Malaysia",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.harveynorman.com.my/", hostname: "www.harveynorman.com.my" },
    });

    const result = await getAdminDiscoverySource("s1");

    expect(result).toEqual({
      status: "ok",
      source: { sourceId: "s1", name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" },
    });
  });

  it("returns a null rootUrl when configuration does not parse, without erroring", async () => {
    mockSourceRow({ id: "s1", name: "Broken Source", source_type: "web-crawl", configuration: {} });

    const result = await getAdminDiscoverySource("s1");

    expect(result).toEqual({ status: "ok", source: { sourceId: "s1", name: "Broken Source", rootUrl: null } });
  });
});

describe("getAdminDiscoveredPagesPage", () => {
  it("maps repository rows to the admin view model and computes pagination", async () => {
    getDiscoveredPagesMock.mockResolvedValue({
      status: "ok",
      total: 30,
      pages: [
        {
          id: "p1",
          url: "https://www.example.com/product/1",
          normalizedUrl: "https://www.example.com/product/1",
          pageType: "product",
          pageTypeConfidence: 0.8,
          pageTypeReason: "Matched path segment",
          discoveryStatus: "discovered",
          discoveryMethod: "sitemap",
          discoveredFrom: "https://www.example.com/sitemap.xml",
          robotsAllowed: true,
          firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
          lastDiscoveredAt: "2026-01-02T00:00:00.000Z",
          lastCheckedAt: null,
          nextCheckAt: null,
          watchLastChangedAt: null,
        },
      ],
    });

    const result = await getAdminDiscoveredPagesPage("s1", 1, 25);

    expect(getDiscoveredPagesMock).toHaveBeenCalledWith({ dataSourceId: "s1", page: 1, pageSize: 25 });
    expect(result).toEqual({
      status: "ok",
      pages: [
        {
          id: "p1",
          url: "https://www.example.com/product/1",
          pageType: "product",
          confidence: 0.8,
          discoveryMethod: "sitemap",
          discoveryStatus: "discovered",
          robotsAllowed: true,
          lastDiscoveredAt: "2026-01-02T00:00:00.000Z",
          lastCheckedAt: null,
          lastChangedAt: null,
        },
      ],
      page: 1,
      pageSize: 25,
      total: 30,
      totalPages: 2,
    });
  });

  it("clamps an out-of-range page to the last valid page", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", total: 10, pages: [] });

    const result = await getAdminDiscoveredPagesPage("s1", 99, 25);

    expect(result.status === "ok" && result.page).toBe(1);
  });

  it("propagates a repository error", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "error" });

    const result = await getAdminDiscoveredPagesPage("s1", 1, 25);

    expect(result).toEqual({ status: "error" });
  });
});
