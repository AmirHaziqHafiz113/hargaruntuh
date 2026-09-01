import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, inspectWatchPageMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  inspectWatchPageMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/watcher/inspect-watch-page", () => ({ inspectWatchPage: inspectWatchPageMock }));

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

  it("passes the trimmed url through and wraps the diagnostic result as-is", async () => {
    const diagnosticResult = { status: "ok", requestedUrl: "https://www.senheng.com.my/hot-deals/" };
    inspectWatchPageMock.mockResolvedValue(diagnosticResult);

    const result = await inspectWatchPageAction(IDLE_WATCH_PAGE_DIAGNOSTIC_STATE, formDataWithUrl("  https://www.senheng.com.my/hot-deals/  "));

    expect(inspectWatchPageMock).toHaveBeenCalledWith("https://www.senheng.com.my/hot-deals/");
    expect(result).toEqual({ status: "ok", result: diagnosticResult });
  });
});
