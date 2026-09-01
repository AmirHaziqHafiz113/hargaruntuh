import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, registerWatchUrlMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  registerWatchUrlMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/watcher/register-watch-url", () => ({ registerWatchUrl: registerWatchUrlMock }));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { addWatchUrlAction, addWatchUrlFromDiagnosticAction } from "./watch-url-actions";
import { IDLE_ADD_WATCH_URL_STATE } from "./watch-url-types";

const SOURCE_ID = "11111111-1111-1111-1111-111111111111";
const URL = "https://www.example.com/hot-deals/";

function formDataWith(fields: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    formData.set(key, value);
  }

  return formData;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("addWatchUrlAction — requireAdmin (task item 8)", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "source_not_found" });

    await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("propagates a requireAdmin rejection without calling registerWatchUrl", async () => {
    requireAdminMock.mockRejectedValue(new Error("not an admin"));

    await expect(addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }))).rejects.toThrow(
      "not an admin"
    );
    expect(registerWatchUrlMock).not.toHaveBeenCalled();
  });
});

describe("addWatchUrlAction — validation and outcome mapping", () => {
  it("rejects a malformed source id without ever calling registerWatchUrl", async () => {
    const result = await addWatchUrlAction("not-a-uuid", IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result).toEqual({ status: "error", message: "Source not found." });
    expect(registerWatchUrlMock).not.toHaveBeenCalled();
  });

  it("rejects an empty url without ever calling registerWatchUrl", async () => {
    const result = await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: "" }));

    expect(result).toEqual({ status: "error", message: "Enter a valid page URL to add." });
    expect(registerWatchUrlMock).not.toHaveBeenCalled();
  });

  it("maps a registered outcome to ok, and revalidates both admin paths", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "registered", pageId: "page-1", created: true, promoted: false });

    const result = await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result).toEqual({ status: "ok", created: true, promoted: false });
    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/sources");
    expect(revalidatePathMock).toHaveBeenCalledWith(`/admin/sources/${SOURCE_ID}/discovery`);
  });

  it("maps not_watchable to a specific, safe error message and does not revalidate", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "not_watchable", reason: "No meaningful product-collection evidence" });

    const result = await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result).toEqual({
      status: "error",
      message: "This page isn't a watchable deal hub: No meaningful product-collection evidence",
    });
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  it("maps out_of_scope to a safe error message", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "out_of_scope", reason: "another-domain.example is not part of this source's website" });

    const result = await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result.status).toBe("error");
  });

  it("maps source_inactive to a safe error message", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "source_inactive" });

    const result = await addWatchUrlAction(SOURCE_ID, IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result).toEqual({ status: "error", message: "This source is inactive." });
  });
});

describe("addWatchUrlFromDiagnosticAction — sourceId comes from formData, not a bound argument (task item 7)", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "source_not_found" });

    await addWatchUrlFromDiagnosticAction(IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL, sourceId: SOURCE_ID }));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });

  it("registers using the sourceId submitted in the form", async () => {
    registerWatchUrlMock.mockResolvedValue({ status: "registered", pageId: "page-1", created: true, promoted: false });

    const result = await addWatchUrlFromDiagnosticAction(IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL, sourceId: SOURCE_ID }));

    expect(registerWatchUrlMock).toHaveBeenCalledWith({ dataSourceId: SOURCE_ID, rawUrl: URL });
    expect(result).toEqual({ status: "ok", created: true, promoted: false });
  });

  it("rejects a missing sourceId without ever calling registerWatchUrl", async () => {
    const result = await addWatchUrlFromDiagnosticAction(IDLE_ADD_WATCH_URL_STATE, formDataWith({ url: URL }));

    expect(result).toEqual({ status: "error", message: "Source not found." });
    expect(registerWatchUrlMock).not.toHaveBeenCalled();
  });
});
