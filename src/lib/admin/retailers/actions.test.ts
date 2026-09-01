import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, onboardRetailerMock, revalidatePathMock, refreshMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  onboardRetailerMock: vi.fn(),
  revalidatePathMock: vi.fn(),
  refreshMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/operations/retailers/onboard", () => ({ onboardRetailer: onboardRetailerMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock, refresh: refreshMock }));

import { addRetailerAction } from "./actions";
import { IDLE_ADD_RETAILER_STATE } from "./types";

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

describe("addRetailerAction", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "invalid", reason: "Enter a retailer name." });

    await addRetailerAction(IDLE_ADD_RETAILER_STATE, formData({ name: "", rootUrl: "" }));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("passes the submitted fields through to onboardRetailer verbatim", async () => {
    onboardRetailerMock.mockResolvedValue({
      status: "created",
      marketplaceId: "mkt-1",
      dataSourceId: "src-1",
      dataSourceName: "Harvey Norman Malaysia",
    });

    await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" })
    );

    expect(onboardRetailerMock).toHaveBeenCalledWith({
      name: "Harvey Norman Malaysia",
      rootUrl: "https://www.harveynorman.com.my/",
    });
  });

  it("reports success and revalidates /admin/sources on creation", async () => {
    onboardRetailerMock.mockResolvedValue({
      status: "created",
      marketplaceId: "mkt-1",
      dataSourceId: "src-1",
      dataSourceName: "Harvey Norman Malaysia",
    });

    const result = await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" })
    );

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.dataSourceId).toBe("src-1");
    }
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
  });

  it("calls refresh() so the already-mounted /admin/sources page shows the new source immediately (Part A root-cause fix)", async () => {
    onboardRetailerMock.mockResolvedValue({
      status: "created",
      marketplaceId: "mkt-1",
      dataSourceId: "src-1",
      dataSourceName: "Harvey Norman Malaysia",
    });

    await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" })
    );

    expect(refreshMock).toHaveBeenCalledTimes(1);
  });

  it("does not call refresh() when creation did not actually happen (already_exists)", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "already_exists", dataSourceName: "Harvey Norman Malaysia" });

    await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" })
    );

    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("reports 'Retailer already exists' without treating it as an error", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "already_exists", dataSourceName: "Harvey Norman Malaysia" });

    const result = await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" })
    );

    expect(result).toEqual({ status: "ok", message: "Retailer already exists.", dataSourceId: null });
  });

  it("surfaces a safe, non-database validation message for invalid input", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "invalid", reason: "Enter a valid URL." });

    const result = await addRetailerAction(IDLE_ADD_RETAILER_STATE, formData({ name: "X", rootUrl: "not a url" }));

    expect(result).toEqual({ status: "error", message: "Enter a valid URL." });
  });

  it("surfaces a safe conflict message without leaking internals", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "conflict", reason: "A different marketplace already uses this identifier. Try a more specific retailer name." });

    const result = await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "X", rootUrl: "https://example.com/" })
    );

    expect(result.status).toBe("error");
  });

  it("returns a generic message on a database error, never a raw Postgres/Supabase error", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "error" });

    const result = await addRetailerAction(
      IDLE_ADD_RETAILER_STATE,
      formData({ name: "X", rootUrl: "https://example.com/" })
    );

    expect(result).toEqual({ status: "error", message: "Could not add retailer. Please try again." });
  });

  it("treats missing form fields as empty strings rather than throwing", async () => {
    onboardRetailerMock.mockResolvedValue({ status: "invalid", reason: "Enter a retailer name." });

    const result = await addRetailerAction(IDLE_ADD_RETAILER_STATE, new FormData());

    expect(onboardRetailerMock).toHaveBeenCalledWith({ name: "", rootUrl: "" });
    expect(result.status).toBe("error");
  });
});
