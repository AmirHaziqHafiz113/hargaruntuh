import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireAdminMock,
  revalidatePathMock,
  refreshMock,
  updateRetailerMock,
  setRetailerActiveMock,
  disableWatchTargetMock,
  reactivateWatchTargetMock,
} = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  refreshMock: vi.fn(),
  updateRetailerMock: vi.fn(),
  setRetailerActiveMock: vi.fn(),
  disableWatchTargetMock: vi.fn(),
  reactivateWatchTargetMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock, refresh: refreshMock }));
vi.mock("@/operations/retailers/update", () => ({
  updateRetailer: updateRetailerMock,
  setRetailerActive: setRetailerActiveMock,
}));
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

describe("updateRetailerAction", () => {
  it("reports success and revalidates + refreshes on update", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 0 });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ name: "New Name" }));

    expect(result).toEqual({ status: "ok", message: "Retailer updated." });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("mentions demoted watch targets in the success message", async () => {
    updateRetailerMock.mockResolvedValue({ status: "ok", demotedWatchTargets: 2 });

    const result = await updateRetailerAction(VALID_UUID, IDLE_UPDATE_RETAILER_STATE, formData({ rootUrl: "https://x.com/my/" }));

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.message).toContain("2 watch targets");
    }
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

describe("deactivate/reactivate", () => {
  it("deactivateRetailerAction reports a clear message and refreshes", async () => {
    setRetailerActiveMock.mockResolvedValue({ status: "ok" });

    const result = await deactivateRetailerAction(VALID_UUID, IDLE_SET_RETAILER_ACTIVE_STATE, new FormData());

    expect(result).toEqual({ status: "ok", message: "Retailer deactivated." });
    expect(setRetailerActiveMock).toHaveBeenCalledWith(VALID_UUID, false);
    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("reactivateRetailerAction reports a clear message", async () => {
    setRetailerActiveMock.mockResolvedValue({ status: "ok" });

    const result = await reactivateRetailerAction(VALID_UUID, IDLE_SET_RETAILER_ACTIVE_STATE, new FormData());

    expect(result).toEqual({ status: "ok", message: "Retailer reactivated." });
    expect(setRetailerActiveMock).toHaveBeenCalledWith(VALID_UUID, true);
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
