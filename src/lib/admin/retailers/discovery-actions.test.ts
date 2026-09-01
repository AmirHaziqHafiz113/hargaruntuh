import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, runRetailerDiscoveryMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  runRetailerDiscoveryMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/operations/retailers/discovery-runner", () => ({ runRetailerDiscovery: runRetailerDiscoveryMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { discoverSiteAction } from "./discovery-actions";
import { IDLE_DISCOVER_SITE_STATE } from "./discovery-types";

const SOURCE_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("discoverSiteAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "not_found" });

    await discoverSiteAction(SOURCE_ID, IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed id without ever calling the runner", async () => {
    const result = await discoverSiteAction("not-a-uuid", IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(runRetailerDiscoveryMock).not.toHaveBeenCalled();
  });

  it("maps a successful run to a safe count-only summary and revalidates", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({
      status: "ok",
      result: {
        pagesDiscovered: 12,
        pagesInserted: 10,
        pagesUpdated: 2,
        blockedByRobots: 1,
        productCandidates: 4,
        categoryCandidates: 3,
        saleCandidates: 1,
        rootScopeUrlsSeen: 12,
        rootScopeUrlsAccepted: 12,
        rootScopeUrlsRejected: 0,
        errors: [{ stage: "html", url: "https://x", message: "boom" }],
      },
    });

    const result = await discoverSiteAction(SOURCE_ID, IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(result).toEqual({
      status: "ok",
      summary: { pagesFound: 12, productCandidates: 4, categoryCandidates: 3, saleCandidates: 1, blocked: 1, errorCount: 1 },
    });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(revalidatePathMock).toHaveBeenCalledWith(`/admin/sources/${SOURCE_ID}/discovery`);
  });

  it("never leaks a raw discovery error message into the UI — only a fixed, safe copy per outcome", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "not_web_crawl" });

    const result = await discoverSiteAction(SOURCE_ID, IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "This source is not a website source." });
  });

  it("reports a safe message for an invalid configuration", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "invalid_configuration" });

    const result = await discoverSiteAction(SOURCE_ID, IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(result.status).toBe("error");
  });

  it("returns a generic message on an internal error", async () => {
    runRetailerDiscoveryMock.mockResolvedValue({ status: "error" });

    const result = await discoverSiteAction(SOURCE_ID, IDLE_DISCOVER_SITE_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Discovery failed. Please try again." });
  });
});
