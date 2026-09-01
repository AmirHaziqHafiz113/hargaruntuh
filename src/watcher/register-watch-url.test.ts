import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, upsertManualWatchUrlMock, safeFetchTextMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  upsertManualWatchUrlMock: vi.fn(),
  safeFetchTextMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({
  upsertManualWatchUrl: upsertManualWatchUrlMock,
}));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", async () => {
  const actual = await vi.importActual<typeof import("@/ingestion/adapters/web-crawl/discovery/fetch")>(
    "@/ingestion/adapters/web-crawl/discovery/fetch"
  );

  return { ...actual, safeFetchText: safeFetchTextMock };
});

import { registerWatchUrl } from "./register-watch-url";

const ACTIVE_WEB_CRAWL_SOURCE = {
  id: "source-1",
  source_type: "web-crawl",
  is_active: true,
  configuration: { version: 1, rootUrl: "https://www.example.com", hostname: "www.example.com" },
};

const STATIC_HUB_HTML = `<!doctype html><html><body>
<a href="/product/widget-1">Widget 1</a>
<a href="/product/widget-2">Widget 2</a>
<a href="/product/widget-3">Widget 3</a>
</body></html>`;

const NOT_WATCHABLE_HTML = `<!doctype html><html><body><h1>Terms and Conditions</h1><p>Cashback campaign terms apply.</p></body></html>`;

function mockDataSourcesQuery(row: unknown) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn().mockResolvedValue({ data: row, error: null }),
  };

  return builder;
}

function mockSourceLookup(row: unknown) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") return mockDataSourcesQuery(row);

    throw new Error(`unexpected table ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockSourceLookup(ACTIVE_WEB_CRAWL_SOURCE);
});

describe("registerWatchUrl — happy path (task item 2/3)", () => {
  it("verifies with one fetch and registers a new watchable page", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/hot-deals/",
      contentType: "text/html",
      text: STATIC_HUB_HTML,
    });
    upsertManualWatchUrlMock.mockResolvedValue({ status: "ok", result: { id: "page-1", created: true, promoted: false } });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(safeFetchTextMock).toHaveBeenCalledTimes(1);
    expect(upsertManualWatchUrlMock).toHaveBeenCalledWith({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });
    expect(result).toEqual({ status: "registered", pageId: "page-1", created: true, promoted: false });
  });

  it("reports promotion when the repository says an existing non-sale row was promoted", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/hot-deals/",
      contentType: "text/html",
      text: STATIC_HUB_HTML,
    });
    upsertManualWatchUrlMock.mockResolvedValue({ status: "ok", result: { id: "page-1", created: false, promoted: true } });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "registered", pageId: "page-1", created: false, promoted: true });
  });
});

describe("registerWatchUrl — verification rejects before ever writing (task item 2)", () => {
  it("rejects a page that is not watchable and never calls the repository", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/promotions/cashback-terms/",
      contentType: "text/html",
      text: NOT_WATCHABLE_HTML,
    });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/promotions/cashback-terms/" });

    expect(result.status).toBe("not_watchable");
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });

  it("returns fetch_failed and never calls the repository when the single fetch fails", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "fetch_failed", reason: "timeout", httpStatus: undefined });
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("registerWatchUrl — URL safety and scope (task item 1)", () => {
  it("rejects a cross-domain URL without ever fetching it", async () => {
    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://another-domain.example/deals" });

    expect(result.status).toBe("out_of_scope");
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects a private-IP literal URL without ever fetching it", async () => {
    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://127.0.0.1/hot-deals/" });

    expect(result.status).toBe("invalid_url");
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("rejects a URL carrying embedded credentials without ever fetching it", async () => {
    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://user:pass@www.example.com/hot-deals/" });

    expect(result.status).toBe("invalid_url");
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });
});

describe("registerWatchUrl — source eligibility (task item 1)", () => {
  it("returns source_not_found for an unknown source id", async () => {
    mockSourceLookup(null);

    const result = await registerWatchUrl({ dataSourceId: "missing", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "source_not_found" });
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });

  it("returns unsupported_source_type for a non-web-crawl source", async () => {
    mockSourceLookup({ ...ACTIVE_WEB_CRAWL_SOURCE, source_type: "feed" });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "unsupported_source_type" });
  });

  it("returns source_inactive for an inactive source", async () => {
    mockSourceLookup({ ...ACTIVE_WEB_CRAWL_SOURCE, is_active: false });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "source_inactive" });
  });

  it("returns invalid_configuration when the source's configuration cannot be parsed", async () => {
    mockSourceLookup({ ...ACTIVE_WEB_CRAWL_SOURCE, configuration: {} });

    const result = await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    expect(result).toEqual({ status: "invalid_configuration" });
  });
});

describe("registerWatchUrl — never touches ingestion tables (task item 10)", () => {
  it("only ever reads data_sources directly; discovered_pages writes go through the repository, never products/merchants/listings/price_history", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.example.com/hot-deals/",
      contentType: "text/html",
      text: STATIC_HUB_HTML,
    });
    upsertManualWatchUrlMock.mockResolvedValue({ status: "ok", result: { id: "page-1", created: true, promoted: false } });

    await registerWatchUrl({ dataSourceId: "source-1", rawUrl: "https://www.example.com/hot-deals/" });

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("data_sources");
    }
  });
});
