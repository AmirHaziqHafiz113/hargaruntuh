import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, revokeSocialProviderCredentialMock, revalidatePathMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  revokeSocialProviderCredentialMock: vi.fn(),
  revalidatePathMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/social/publishing/credentials/repository", () => ({
  revokeSocialProviderCredential: revokeSocialProviderCredentialMock,
}));
vi.mock("next/cache", () => ({ revalidatePath: revalidatePathMock }));

import { disconnectXAction } from "./x-connection-actions";
import { IDLE_SOCIAL_ACTION_STATE } from "./types";

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
});

describe("disconnectXAction — requires admin", () => {
  it("calls requireAdmin() before revoking anything", async () => {
    revokeSocialProviderCredentialMock.mockResolvedValue("ok");

    await disconnectXAction(IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });
});

describe("disconnectXAction — success", () => {
  it("revokes the 'x' credential and returns ok", async () => {
    revokeSocialProviderCredentialMock.mockResolvedValue("ok");

    const result = await disconnectXAction(IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(revokeSocialProviderCredentialMock).toHaveBeenCalledWith("x");
    expect(result).toEqual({ status: "ok" });
  });

  it("revalidates /admin/social on success", async () => {
    revokeSocialProviderCredentialMock.mockResolvedValue("ok");

    await disconnectXAction(IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(revalidatePathMock).toHaveBeenCalledWith("/admin/social");
  });
});

describe("disconnectXAction — failure", () => {
  it("returns an error state and does not revalidate when the revoke fails", async () => {
    revokeSocialProviderCredentialMock.mockResolvedValue("error");

    const result = await disconnectXAction(IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});
