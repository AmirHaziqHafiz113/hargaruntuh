import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, inspectWatchPageMock, listWebCrawlSourcesForHostnameMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  inspectWatchPageMock: vi.fn(),
  listWebCrawlSourcesForHostnameMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/watcher/inspect-watch-page", () => ({ inspectWatchPage: inspectWatchPageMock }));
vi.mock("@/lib/admin/retailers/discovery-queries", () => ({
  listWebCrawlSourcesForHostname: listWebCrawlSourcesForHostnameMock,
}));

import { inspectWatchPageAction } from "./diagnostic-actions";
import { IDLE_WATCH_PAGE_DIAGNOSTIC_STATE } from "./diagnostic-types";

function formDataWithUrl(url: string): FormData {
  const data = new FormData();

  data.set("url", url);

  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("inspectWatchPageAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    inspectWatchPageMock.mockResolvedValue({ status: "fetch_failed", requestedUrl: "https://x.test", reason: "timeout" });

    await inspectWatchPageAction(IDLE_WATCH_PAGE_DIAGNOSTIC_STATE, formDataWithUrl("https://x.test"));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects an empty url without calling inspectWatchPage", async () => {
    const result = await inspectWatchPageAction(IDLE_WATCH_PAGE_DIAGNOSTIC_STATE, formDataWithUrl("   "));

    expect(result).toEqual({ status: "error", message: "Enter a valid page URL to inspect." });
    expect(inspectWatchPageMock).not.toHaveBeenCalled();
  });

  it("passes the trimmed url through and wraps the diagnostic result as-is, with no watch-target sources for a non-watchable result", async () => {
    const diagnosticResult = {
      status: "ok",
      requestedUrl: "https://www.senheng.com.my/hot-deals/",
      finalUrl: "https://www.senheng.com.my/hot-deals/",
      qualification: { watchable: false, reason: "No meaningful product-collection evidence" },
    };
    inspectWatchPageMock.mockResolvedValue(diagnosticResult);

    const result = await inspectWatchPageAction(IDLE_WATCH_PAGE_DIAGNOSTIC_STATE, formDataWithUrl("  https://www.senheng.com.my/hot-deals/  "));

    expect(inspectWatchPageMock).toHaveBeenCalledWith("https://www.senheng.com.my/hot-deals/");
    expect(result).toEqual({ status: "ok", result: diagnosticResult, watchTargetSources: [] });
    expect(listWebCrawlSourcesForHostnameMock).not.toHaveBeenCalled();
  });

  it("looks up hostname-matching web-crawl sources ONLY when the diagnostic result is Watchable (task item 7)", async () => {
    const diagnosticResult = {
      status: "ok",
      requestedUrl: "https://www.senheng.com.my/hot-deals/",
      finalUrl: "https://www.senheng.com.my/hot-deals/",
      qualification: { watchable: true, reason: "3 product-classified links found" },
    };
    inspectWatchPageMock.mockResolvedValue(diagnosticResult);
    listWebCrawlSourcesForHostnameMock.mockResolvedValue([{ sourceId: "source-1", name: "Senheng" }]);

    const result = await inspectWatchPageAction(IDLE_WATCH_PAGE_DIAGNOSTIC_STATE, formDataWithUrl("https://www.senheng.com.my/hot-deals/"));

    expect(listWebCrawlSourcesForHostnameMock).toHaveBeenCalledWith("www.senheng.com.my");
    expect(result).toEqual({
      status: "ok",
      result: diagnosticResult,
      watchTargetSources: [{ sourceId: "source-1", name: "Senheng" }],
    });
  });
});
