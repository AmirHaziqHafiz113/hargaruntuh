import { beforeEach, describe, expect, it, vi } from "vitest";

const { getActiveSocialProviderCredentialMock } = vi.hoisted(() => ({
  getActiveSocialProviderCredentialMock: vi.fn(),
}));

vi.mock("@/social/publishing/credentials/repository", () => ({
  getActiveSocialProviderCredential: getActiveSocialProviderCredentialMock,
}));

import { getXConnectionSummary } from "./connection-status";

const NOW = new Date("2026-08-30T12:00:00.000Z");

function credential(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "cred-1",
    provider: "x",
    encryptedAccessToken: "v1:iv:ciphertext",
    encryptedRefreshToken: null,
    accessTokenExpiresAt: null,
    grantedScopes: null,
    providerAccountId: null,
    providerAccountName: null,
    connectedAt: "2026-08-30T10:00:00.000Z",
    refreshedAt: null,
    revokedAt: null,
    createdAt: "2026-08-30T10:00:00.000Z",
    updatedAt: "2026-08-30T10:00:00.000Z",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getXConnectionSummary — not connected", () => {
  it("reports connected:false when no active credential exists", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(null);

    await expect(getXConnectionSummary(NOW)).resolves.toEqual({
      connected: false,
      accountUsername: null,
      connectedAt: null,
      tokenStatus: "unknown",
    });
  });
});

describe("getXConnectionSummary — connected, includes account/connectedAt", () => {
  it("surfaces the account username and connectedAt from the credential", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(
      credential({ providerAccountName: "cheapskit_my", accessTokenExpiresAt: "2026-08-30T14:00:00.000Z" })
    );

    const summary = await getXConnectionSummary(NOW);

    expect(summary.connected).toBe(true);
    expect(summary.accountUsername).toBe("cheapskit_my");
    expect(summary.connectedAt).toBe("2026-08-30T10:00:00.000Z");
  });

  it("never exposes any token value on the summary object", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential());

    const summary = await getXConnectionSummary(NOW);

    expect(JSON.stringify(summary)).not.toContain("ciphertext");
  });
});

describe("getXConnectionSummary — token status classification", () => {
  it("reports 'valid' when well before expiry", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T18:00:00.000Z" }));

    await expect(getXConnectionSummary(NOW)).resolves.toMatchObject({ tokenStatus: "valid" });
  });

  it("reports 'refresh_needed' within the refresh buffer", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T12:03:00.000Z" }));

    await expect(getXConnectionSummary(NOW)).resolves.toMatchObject({ tokenStatus: "refresh_needed" });
  });

  it("reports 'expired' once past the expiry timestamp", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z" }));

    await expect(getXConnectionSummary(NOW)).resolves.toMatchObject({ tokenStatus: "expired" });
  });

  it("reports 'unknown' when accessTokenExpiresAt is null", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: null }));

    await expect(getXConnectionSummary(NOW)).resolves.toMatchObject({ tokenStatus: "unknown" });
  });

  it("reports 'unknown' for an unparseable timestamp rather than throwing", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "not-a-date" }));

    await expect(getXConnectionSummary(NOW)).resolves.toMatchObject({ tokenStatus: "unknown" });
  });
});
