import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireAdminMock,
  revalidatePathMock,
  refreshMock,
  updateRetailerMock,
  setRetailerActiveMock,
  disableWatchTargetMock,
  reactivateWatchTargetMock,
  scanRetailerForDealsMock,
} = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  refreshMock: vi.fn(),
  updateRetailerMock: vi.fn(),
  setRetailerActiveMock: vi.fn(),
  disableWatchTargetMock: vi.fn(),
  reactivateWatchTargetMock: vi.fn(),
  scanRetailerForDealsMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock, refresh: refreshMock }));
vi.mock("@/operations/retailers/update", () => ({
  updateRetailer: updateRetailerMock,
  setRetailerActive: setRetailerActiveMock,
}));
vi.mock("@/operations/retailers/scan", () => ({ scanRetailerForDeals: scanRetailerForDealsMock }));
vi.mock("@/watcher/watch-target-admin", () => ({
  disableWatchTarget: disableWatchTargetMock,
  reactivateWatchTarget: reactivateWatchTargetMock,
}));

import {
  deactivateRetailerAction,
  disableWatchTargetAction,
  reactivateRetailerAction,
  reactivateWatchTargetAction,
  updateRetailerAction,
} from "./manage-actions";
import { IDLE_SET_RETAILER_ACTIVE_STATE, IDLE_UPDATE_RETAILER_STATE, IDLE_WATCH_TARGET_ACTION_STATE } from "./manage-types";

const VALID_UUID = "11111111-1111-1111-1111-111111111111";

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    data.set(key, value);
  }

  return data;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("Authorization — every mutation requires admin (Part M)", () => {
  it("updateRetailerAction calls requireAdmin() before anything else", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 0 });

    await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ name: "New Name" }));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("deactivateRetailerAction calls requireAdmin()", async () => {
    setRetailerActiveMock.mockResolvedValue({ status: "ok" });

    await deactivateRetailerAction(VALID_UUID, IDLE_SET_RETAILER_ACTIVE_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("disableWatchTargetAction calls requireAdmin()", async () => {
    disableWatchTargetMock.mockResolvedValue({ status: "ok" });

    await disableWatchTargetAction(VALID_UUID, VALID_UUID, IDLE_WATCH_TARGET_ACTION_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });
});

describe("updateRetailerAction — name-only edit never rescans (Step 0 Part 9)", () => {
  it("reports success and revalidates + refreshes on a name-only update", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 0 });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ name: "New Name" }));

    expect(result).toEqual({ status: "ok", message: "Retailer updated." });
    expect(scanRetailerForDealsMock).not.toHaveBeenCalled();
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("surfaces a safe validation message, never a raw DB error", async () => {
    updateRetailerMock.mockResolvedValue({ status: "invalid", reason: "Enter a retailer name." });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ name: "" }));

    expect(result).toEqual({ status: "error", message: "Enter a retailer name." });
  });

  it("returns a generic message on a database error", async () => {
    updateRetailerMock.mockResolvedValue({ status: "error" });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({}));

    expect(result).toEqual({ status: "error", message: "Could not update this retailer. Please try again." });
  });

  it("rejects an invalid source id without calling the operation", async () => {
    const result = await updateRetailerAction("not-a-uuid", IDLE_UPDATE_RETAILER_STATE, formData({ name: "X" }));

    expect(result.status).toBe("error");
    expect(updateRetailerMock).not.toHaveBeenCalled();
  });
});

describe("updateRetailerAction — rootUrl change triggers an automatic rescan (Step 0 Part 9)", () => {
  it("mentions demoted watch targets AND rescans automatically, appending the rescan outcome", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 2 });
    scanRetailerForDealsMock.mockResolvedValue({
      status: "ok",
      result: { discovery: {}, candidatesAnalyzed: 10, dealPagesRegistered: 1, verdicts: [], aiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
    });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ rootUrl: "https://x.com/my/" }));

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.message).toContain("2 watch targets");
      expect(result.message).toContain("Rescanned");
      expect(result.message).toContain("1 deal page");
    }
    expect(scanRetailerForDealsMock).toHaveBeenCalledWith(VALID_UUID);
  });

  it("degrades gracefully when the rescan's AI half is unavailable — the update itself still succeeds", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 0 });
    scanRetailerForDealsMock.mockResolvedValue({ status: "ai_unavailable", reason: "timeout", discovery: {} });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ rootUrl: "https://x.com/my/" }));

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.message).toContain("Retailer updated");
      expect(result.message).toContain("Scan Now");
    }
  });
});

describe("deactivate/reactivate — restore triggers an automatic rescan (Step 0 Part 8)", () => {
  it("deactivateRetailerAction reports a clear message, refreshes, and never rescans", async () => {
    setRetailerActiveMock.mockResolvedValue({ status: "ok" });

    const result = await deactivateRetailerAction(VALID_UUID, IDLE_SET_RETAILER_ACTIVE_STATE, new FormData());

    expect(result).toEqual({ status: "ok", message: "Retailer deactivated." });
    expect(setRetailerActiveMock).toHaveBeenCalledWith(VALID_UUID, false);
    expect(scanRetailerForDealsMock).not.toHaveBeenCalled();
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("reactivateRetailerAction triggers scanRetailerForDeals so stale watcher state is reassessed", async () => {
    setRetailerActiveMock.mockResolvedValue({ status: "ok" });
    scanRetailerForDealsMock.mockResolvedValue({
      status: "ok",
      result: { discovery: {}, candidatesAnalyzed: 5, dealPagesRegistered: 2, verdicts: [], aiProvider: "deepseek", aiModel: "deepseek-v4-flash" },
    });

    const result = await reactivateRetailerAction(VALID_UUID, IDLE_SET_RETAILER_ACTIVE_STATE, new FormData());

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.message).toContain("Retailer reactivated");
      expect(result.message).toContain("Rescanned");
    }
    expect(setRetailerActiveMock).toHaveBeenCalledWith(VALID_UUID, true);
    expect(scanRetailerForDealsMock).toHaveBeenCalledWith(VALID_UUID);
  });
});

describe("watch-target actions", () => {
  it("disableWatchTargetAction reports 'Watch page disabled.'", async () => {
    disableWatchTargetMock.mockResolvedValue({ status: "ok" });

    const result = await disableWatchTargetAction(VALID_UUID, VALID_UUID, IDLE_WATCH_TARGET_ACTION_STATE, new FormData());

    expect(result).toEqual({ status: "ok", message: "Watch page disabled." });
    expect(disableWatchTargetMock).toHaveBeenCalledWith(VALID_UUID, VALID_UUID);
  });

  it("reactivateWatchTargetAction reports 'Watch page re-enabled.'", async () => {
    reactivateWatchTargetMock.mockResolvedValue({ status: "ok" });

    const result = await reactivateWatchTargetAction(VALID_UUID, VALID_UUID, IDLE_WATCH_TARGET_ACTION_STATE, new FormData());

    expect(result).toEqual({ status: "ok", message: "Watch page re-enabled." });
  });

  it("never reports success as failure and never leaks a raw error", async () => {
    disableWatchTargetMock.mockResolvedValue({ status: "error" });

    const result = await disableWatchTargetAction(VALID_UUID, VALID_UUID, IDLE_WATCH_TARGET_ACTION_STATE, new FormData());

    expect(result).toEqual({ status: "error", message: "Could not update this watch target. Please try again." });
  });
});
