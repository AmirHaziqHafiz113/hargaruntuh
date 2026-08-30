import { beforeEach, describe, expect, it, vi } from "vitest";

const { getActiveSocialProviderCredentialMock, updateSocialProviderCredentialTokensMock, decryptTokenMock, encryptTokenMock, refreshXAccessTokenMock } =
  vi.hoisted(() => ({
    getActiveSocialProviderCredentialMock: vi.fn(),
    updateSocialProviderCredentialTokensMock: vi.fn(),
    decryptTokenMock: vi.fn(),
    encryptTokenMock: vi.fn(),
    refreshXAccessTokenMock: vi.fn(),
  }));

vi.mock("@/social/publishing/credentials/repository", () => ({
  getActiveSocialProviderCredential: getActiveSocialProviderCredentialMock,
  updateSocialProviderCredentialTokens: updateSocialProviderCredentialTokensMock,
}));

vi.mock("@/security/crypto/token-cipher", () => ({
  decryptToken: decryptTokenMock,
  encryptToken: encryptTokenMock,
}));

vi.mock("./oauth/token-exchange", () => ({
  refreshXAccessToken: refreshXAccessTokenMock,
}));

import { DurableXAccessTokenProvider, EnvXAccessTokenProvider, type XAccessTokenProvider } from "./token-provider";

describe("EnvXAccessTokenProvider", () => {
  it("returns null when X_ACCESS_TOKEN is unset", async () => {
    const provider = new EnvXAccessTokenProvider({});

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns null for a blank/whitespace-only token", async () => {
    const provider = new EnvXAccessTokenProvider({ X_ACCESS_TOKEN: "   " });

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns the trimmed token when present", async () => {
    const provider = new EnvXAccessTokenProvider({ X_ACCESS_TOKEN: "  my-token  " });

    await expect(provider.getAccessToken()).resolves.toBe("my-token");
  });

  it("defaults to real process.env, which has no token configured in this codebase", async () => {
    const provider = new EnvXAccessTokenProvider();

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });
});

const NOW = new Date("2026-08-30T12:00:00.000Z");

function credential(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: "cred-1",
    provider: "x",
    encryptedAccessToken: "v1:iv:access-ciphertext",
    encryptedRefreshToken: "v1:iv:refresh-ciphertext",
    accessTokenExpiresAt: "2026-08-30T18:00:00.000Z",
    grantedScopes: "tweet.read tweet.write users.read offline.access",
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

function fakeEnvFallback(token: string | null): XAccessTokenProvider {
  return { getAccessToken: vi.fn().mockResolvedValue(token) };
}

beforeEach(() => {
  vi.clearAllMocks();
  decryptTokenMock.mockImplementation(async (ciphertext: string) =>
    ciphertext.includes("access") ? "decrypted-access-token" : ciphertext.includes("refresh") ? "decrypted-refresh-token" : null
  );
  encryptTokenMock.mockImplementation(async (plaintext: string) => `v1:iv:${plaintext}`);
});

describe("DurableXAccessTokenProvider — no durable credential falls back to env", () => {
  it("uses the env fallback when no credential row exists", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(null);
    const envFallback = fakeEnvFallback("legacy-token");

    const provider = new DurableXAccessTokenProvider(envFallback, () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBe("legacy-token");
    expect(envFallback.getAccessToken).toHaveBeenCalledTimes(1);
  });
});

describe("DurableXAccessTokenProvider — durable credential takes priority over env", () => {
  it("never consults the env fallback when a durable credential exists and decrypts fine", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential());
    const envFallback = fakeEnvFallback("legacy-token-should-not-be-used");

    const provider = new DurableXAccessTokenProvider(envFallback, () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBe("decrypted-access-token");
    expect(envFallback.getAccessToken).not.toHaveBeenCalled();
  });
});

describe("DurableXAccessTokenProvider — credential exists but cannot be decrypted", () => {
  it("returns null WITHOUT falling back to the legacy env token", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential());
    decryptTokenMock.mockResolvedValue(null);
    const envFallback = fakeEnvFallback("legacy-token-should-not-be-used");
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const provider = new DurableXAccessTokenProvider(envFallback, () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBeNull();
    expect(envFallback.getAccessToken).not.toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });
});

describe("DurableXAccessTokenProvider — valid token not refreshed", () => {
  it("returns the current token without calling refreshXAccessToken when well before expiry", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T18:00:00.000Z" }));

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBe("decrypted-access-token");
    expect(refreshXAccessTokenMock).not.toHaveBeenCalled();
  });
});

describe("DurableXAccessTokenProvider — near-expiry token refreshed", () => {
  it("calls refreshXAccessToken when within the refresh buffer", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T12:03:00.000Z" }));
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
      expiresInSeconds: 7200,
      scope: "tweet.read tweet.write",
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("updated");

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(refreshXAccessTokenMock).toHaveBeenCalledWith("decrypted-refresh-token");
    expect(token).toBe("new-access-token");
  });
});

describe("DurableXAccessTokenProvider — expired token refreshed", () => {
  it("calls refreshXAccessToken when already past expiry", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z" }));
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "new-access-token",
      refreshToken: "new-refresh-token",
      expiresInSeconds: 7200,
      scope: null,
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("updated");

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(refreshXAccessTokenMock).toHaveBeenCalledTimes(1);
    expect(token).toBe("new-access-token");
  });
});

describe("DurableXAccessTokenProvider — replacement refresh token persisted", () => {
  it("persists the NEW refresh token when X returns one", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z" }));
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "new-access-token",
      refreshToken: "brand-new-refresh-token",
      expiresInSeconds: 7200,
      scope: null,
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("updated");

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    await provider.getAccessToken();

    expect(updateSocialProviderCredentialTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedRefreshToken: "v1:iv:brand-new-refresh-token" })
    );
  });

  it("keeps the EXISTING encrypted refresh token when X's refresh response omits one", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(
      credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z", encryptedRefreshToken: "v1:iv:refresh-ciphertext-original" })
    );
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "new-access-token",
      refreshToken: null,
      expiresInSeconds: 7200,
      scope: null,
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("updated");

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    await provider.getAccessToken();

    expect(updateSocialProviderCredentialTokensMock).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedRefreshToken: "v1:iv:refresh-ciphertext-original" })
    );
  });
});

describe("DurableXAccessTokenProvider — failed refresh does not destroy the existing credential", () => {
  it("never calls updateSocialProviderCredentialTokens when the refresh call itself fails", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T12:03:00.000Z" }));
    refreshXAccessTokenMock.mockResolvedValue({ ok: false, kind: "invalid_grant", safeErrorSummary: "bad grant" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(updateSocialProviderCredentialTokensMock).not.toHaveBeenCalled();
    // Not yet actually expired (only near expiry) -- still returns the current, still-technically-valid token.
    expect(token).toBe("decrypted-access-token");

    consoleErrorSpy.mockRestore();
  });

  it("returns null when the refresh fails AND the token is already actually expired", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z" }));
    refreshXAccessTokenMock.mockResolvedValue({ ok: false, kind: "invalid_grant", safeErrorSummary: "bad grant" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(updateSocialProviderCredentialTokensMock).not.toHaveBeenCalled();
    expect(token).toBeNull();

    consoleErrorSpy.mockRestore();
  });
});

describe("DurableXAccessTokenProvider — concurrent refresh handling", () => {
  it("re-reads and uses the winner's token when the persistence update reports 'lost'", async () => {
    getActiveSocialProviderCredentialMock
      .mockResolvedValueOnce(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z", updatedAt: "2026-08-30T10:00:00.000Z" }))
      .mockResolvedValueOnce(credential({ encryptedAccessToken: "v1:iv:access-ciphertext-from-winner" }));
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "our-own-refreshed-token",
      refreshToken: "our-own-refresh-token",
      expiresInSeconds: 7200,
      scope: null,
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("lost");
    decryptTokenMock.mockImplementation(async (ciphertext: string) =>
      ciphertext.includes("winner") ? "winner-decrypted-token" : "decrypted-access-token"
    );

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(getActiveSocialProviderCredentialMock).toHaveBeenCalledTimes(2);
    expect(token).toBe("winner-decrypted-token");
  });

  it("returns null if the concurrent winner's credential can no longer be found", async () => {
    getActiveSocialProviderCredentialMock
      .mockResolvedValueOnce(credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z" }))
      .mockResolvedValueOnce(null);
    refreshXAccessTokenMock.mockResolvedValue({
      ok: true,
      accessToken: "our-own-refreshed-token",
      refreshToken: "our-own-refresh-token",
      expiresInSeconds: 7200,
      scope: null,
    });
    updateSocialProviderCredentialTokensMock.mockResolvedValue("lost");

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBeNull();
  });
});

describe("DurableXAccessTokenProvider — no refresh token available", () => {
  it("returns the current (still-valid) token without attempting a refresh call when there is no refresh token", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(
      credential({ accessTokenExpiresAt: "2026-08-30T12:03:00.000Z", encryptedRefreshToken: null })
    );

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(refreshXAccessTokenMock).not.toHaveBeenCalled();
    expect(token).toBe("decrypted-access-token");
  });

  it("returns null when there is no refresh token AND the current token is already expired", async () => {
    getActiveSocialProviderCredentialMock.mockResolvedValue(
      credential({ accessTokenExpiresAt: "2026-08-30T11:00:00.000Z", encryptedRefreshToken: null })
    );

    const provider = new DurableXAccessTokenProvider(fakeEnvFallback(null), () => NOW);
    const token = await provider.getAccessToken();

    expect(token).toBeNull();
  });
});
