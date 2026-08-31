import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, collectProductPreviewMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  collectProductPreviewMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion/adapters/web-crawl", () => ({
  collectProductPreview: collectProductPreviewMock,
  checkWebCrawlSourceReadiness: (sourceType: string, configuration: unknown) => {
    if (sourceType !== "web-crawl") {
      return { ready: false, reason: "not_web_crawl" };
    }

    const config = configuration as { version?: unknown; rootUrl?: unknown; hostname?: unknown } | null;

    if (
      config === null ||
      typeof config !== "object" ||
      config.version !== 1 ||
      typeof config.rootUrl !== "string" ||
      typeof config.hostname !== "string"
    ) {
      return { ready: false, reason: "invalid_configuration" };
    }

    return { ready: true, configuration: config };
  },
  MAX_PRODUCT_PREVIEW_LIMIT: 10,
}));

import { runProductPreview } from "./preview-runner";

function mockTables(sourceRow: Record<string, unknown> | null, marketplaceRow: Record<string, unknown> | null) {
  fromSpy.mockImplementation((table: string) => {
    const row = table === "data_sources" ? sourceRow : table === "marketplaces" ? marketplaceRow : null;

    return {
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve({ data: row, error: null }),
        }),
      }),
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("runProductPreview", () => {
  it("returns not_found for a missing source", async () => {
    mockTables(null, null);

    expect(await runProductPreview("missing")).toEqual({ status: "not_found" });
    expect(collectProductPreviewMock).not.toHaveBeenCalled();
  });

  it("returns not_web_crawl for a source of a different type", async () => {
    mockTables({ id: "s1", name: "Shopee", source_type: "api", configuration: {}, marketplace_id: "m1" }, null);

    expect(await runProductPreview("s1")).toEqual({ status: "not_web_crawl" });
  });

  it("returns invalid_configuration when configuration does not parse", async () => {
    mockTables({ id: "s1", name: "X", source_type: "web-crawl", configuration: { version: 1 }, marketplace_id: "m1" }, null);

    expect(await runProductPreview("s1")).toEqual({ status: "invalid_configuration" });
  });

  it("returns marketplace_missing when the source has no marketplace_id", async () => {
    mockTables(
      {
        id: "s1",
        name: "X",
        source_type: "web-crawl",
        configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
        marketplace_id: null,
      },
      null
    );

    expect(await runProductPreview("s1")).toEqual({ status: "marketplace_missing" });
  });

  it("returns marketplace_missing when the referenced marketplace row cannot be found", async () => {
    mockTables(
      {
        id: "s1",
        name: "X",
        source_type: "web-crawl",
        configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
        marketplace_id: "m1",
      },
      null
    );

    expect(await runProductPreview("s1")).toEqual({ status: "marketplace_missing" });
  });

  it("calls collectProductPreview with the resolved target on a valid ready source", async () => {
    mockTables(
      {
        id: "s1",
        name: "Example Retailer Site",
        source_type: "web-crawl",
        configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
        marketplace_id: "m1",
      },
      { slug: "example-retailer", name: "Example Retailer" }
    );
    collectProductPreviewMock.mockResolvedValue({ items: [], totalEligiblePages: 0 });

    const result = await runProductPreview("s1");

    expect(collectProductPreviewMock).toHaveBeenCalledWith(
      {
        dataSourceId: "s1",
        hostname: "www.example.com",
        marketplaceSlug: "example-retailer",
        merchantName: "Example Retailer",
        externalMerchantId: "example-retailer",
      },
      10
    );
    expect(result).toEqual({ status: "ok", result: { items: [], totalEligiblePages: 0 } });
  });
});
