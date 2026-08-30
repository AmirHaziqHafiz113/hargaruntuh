import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  getActiveSocialProviderCredential,
  revokeSocialProviderCredential,
  updateSocialProviderCredentialTokens,
  upsertSocialProviderCredential,
} from "./repository";

const NOW = new Date("2026-08-30T12:00:00.000Z");

const ROW = {
  id: "cred-1",
  provider: "x",
  encrypted_access_token: "v1:iv:ciphertext-access",
  encrypted_refresh_token: "v1:iv:ciphertext-refresh",
  access_token_expires_at: "2026-08-30T14:00:00.000Z",
  granted_scopes: "tweet.read tweet.write users.read offline.access",
  provider_account_id: null,
  provider_account_name: null,
  connected_at: "2026-08-30T10:00:00.000Z",
  refreshed_at: null,
  revoked_at: null,
  created_at: "2026-08-30T10:00:00.000Z",
  updated_at: "2026-08-30T10:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getActiveSocialProviderCredential — found", () => {
  it("maps a row to the application shape and never includes plaintext under a suspicious key", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({
        eq: () => ({
          is: () => ({
            maybeSingle: () => Promise.resolve({ data: ROW, error: null }),
          }),
        }),
      }),
    }));

    const result = await getActiveSocialProviderCredential("x");

    expect(result).toEqual({
      id: "cred-1",
      provider: "x",
      encryptedAccessToken: "v1:iv:ciphertext-access",
      encryptedRefreshToken: "v1:iv:ciphertext-refresh",
      accessTokenExpiresAt: "2026-08-30T14:00:00.000Z",
      grantedScopes: "tweet.read tweet.write users.read offline.access",
      providerAccountId: null,
      providerAccountName: null,
      connectedAt: "2026-08-30T10:00:00.000Z",
      refreshedAt: null,
      revokedAt: null,
      createdAt: "2026-08-30T10:00:00.000Z",
      updatedAt: "2026-08-30T10:00:00.000Z",
    });
  });

  it("filters on revoked_at is null — never returns a revoked credential", async () => {
    const isSpy = vi.fn(() => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }));

    fromSpy.mockImplementation(() => ({
      select: () => ({
        eq: () => ({ is: isSpy }),
      }),
    }));

    await getActiveSocialProviderCredential("x");

    expect(isSpy).toHaveBeenCalledWith("revoked_at", null);
  });
});

describe("getActiveSocialProviderCredential — not found / error", () => {
  it("returns null when no row matches", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({ eq: () => ({ is: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }) }),
    }));

    await expect(getActiveSocialProviderCredential("x")).resolves.toBeNull();
  });

  it("returns null (never throws) on a DB error", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({
        eq: () => ({ is: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) }),
      }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(getActiveSocialProviderCredential("x")).resolves.toBeNull();

    consoleErrorSpy.mockRestore();
  });

  it("returns null (never throws) when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(getActiveSocialProviderCredential("x")).resolves.toBeNull();

    consoleErrorSpy.mockRestore();
  });
});

describe("upsertSocialProviderCredential — only encrypted values are ever persisted", () => {
  it("writes exactly the encrypted/plaintext-metadata fields, resetting revoked_at/refreshed_at and stamping connected_at", async () => {
    const upsertSpy = vi.fn<(payload: Record<string, unknown>, options: Record<string, unknown>) => Promise<{ error: null }>>(
      () => Promise.resolve({ error: null })
    );

    fromSpy.mockImplementation(() => ({ upsert: upsertSpy }));

    const outcome = await upsertSocialProviderCredential({
      provider: "x",
      encryptedAccessToken: "v1:iv:ciphertext-access",
      encryptedRefreshToken: "v1:iv:ciphertext-refresh",
      accessTokenExpiresAt: "2026-08-30T14:00:00.000Z",
      grantedScopes: "tweet.read tweet.write users.read offline.access",
      providerAccountId: null,
      providerAccountName: null,
      now: NOW,
    });

    expect(outcome).toBe("ok");
    expect(upsertSpy).toHaveBeenCalledWith(
      {
        provider: "x",
        encrypted_access_token: "v1:iv:ciphertext-access",
        encrypted_refresh_token: "v1:iv:ciphertext-refresh",
        access_token_expires_at: "2026-08-30T14:00:00.000Z",
        granted_scopes: "tweet.read tweet.write users.read offline.access",
        provider_account_id: null,
        provider_account_name: null,
        connected_at: NOW.toISOString(),
        refreshed_at: null,
        revoked_at: null,
        updated_at: NOW.toISOString(),
      },
      { onConflict: "provider" }
    );

    const [payload] = upsertSpy.mock.calls[0];

    expect(JSON.stringify(payload)).not.toContain("plaintext");
  });

  it("returns 'error' (never throws) on a DB error", async () => {
    fromSpy.mockImplementation(() => ({ upsert: () => Promise.resolve({ error: { message: "db down" } }) }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await upsertSocialProviderCredential({
      provider: "x",
      encryptedAccessToken: "v1:iv:x",
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
      grantedScopes: null,
      providerAccountId: null,
      providerAccountName: null,
      now: NOW,
    });

    expect(outcome).toBe("error");

    consoleErrorSpy.mockRestore();
  });
});

describe("updateSocialProviderCredentialTokens — refresh persistence", () => {
  it("returns 'updated' and guards on provider AND the expected updated_at", async () => {
    const eqCalls: Array<[string, unknown]> = [];

    fromSpy.mockImplementation(() => ({
      update: () => {
        const builder = {
          eq: (column: string, value: unknown) => {
            eqCalls.push([column, value]);

            return builder;
          },
          select: () => Promise.resolve({ data: [{ id: "cred-1" }], error: null }),
        };

        return builder;
      },
    }));

    const outcome = await updateSocialProviderCredentialTokens({
      provider: "x",
      encryptedAccessToken: "v1:iv:new-access",
      encryptedRefreshToken: "v1:iv:new-refresh",
      accessTokenExpiresAt: "2026-08-30T16:00:00.000Z",
      expectedUpdatedAt: "2026-08-30T10:00:00.000Z",
      now: NOW,
    });

    expect(outcome).toBe("updated");
    expect(eqCalls).toContainEqual(["provider", "x"]);
    expect(eqCalls).toContainEqual(["updated_at", "2026-08-30T10:00:00.000Z"]);
  });

  it("writes refreshed_at and updated_at as the current time", async () => {
    const updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();

    fromSpy.mockImplementation(() => ({
      update: (payload: Record<string, unknown>) => {
        updateSpy(payload);

        return { eq: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [{ id: "cred-1" }], error: null }) }) }) };
      },
    }));

    await updateSocialProviderCredentialTokens({
      provider: "x",
      encryptedAccessToken: "v1:iv:new-access",
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
      expectedUpdatedAt: "2026-08-30T10:00:00.000Z",
      now: NOW,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ refreshed_at: NOW.toISOString(), updated_at: NOW.toISOString() })
    );
  });

  it("returns 'lost' when the guard matches zero rows (a concurrent refresh already won)", async () => {
    fromSpy.mockImplementation(() => ({
      update: () => ({ eq: () => ({ eq: () => ({ select: () => Promise.resolve({ data: [], error: null }) }) }) }),
    }));

    const outcome = await updateSocialProviderCredentialTokens({
      provider: "x",
      encryptedAccessToken: "v1:iv:new-access",
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
      expectedUpdatedAt: "2026-08-30T10:00:00.000Z",
      now: NOW,
    });

    expect(outcome).toBe("lost");
  });

  it("returns 'error' (never throws) on a DB error", async () => {
    fromSpy.mockImplementation(() => ({
      update: () => ({ eq: () => ({ eq: () => ({ select: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) }) }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await updateSocialProviderCredentialTokens({
      provider: "x",
      encryptedAccessToken: "v1:iv:new-access",
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
      expectedUpdatedAt: "2026-08-30T10:00:00.000Z",
      now: NOW,
    });

    expect(outcome).toBe("error");

    consoleErrorSpy.mockRestore();
  });
});

describe("revokeSocialProviderCredential — disconnect", () => {
  it("nulls out both encrypted token columns and stamps revoked_at", async () => {
    const updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();
    const eqCalls: Array<[string, unknown]> = [];

    fromSpy.mockImplementation(() => ({
      update: (payload: Record<string, unknown>) => {
        updateSpy(payload);

        return {
          eq: (column: string, value: unknown) => {
            eqCalls.push([column, value]);

            return Promise.resolve({ error: null });
          },
        };
      },
    }));

    const outcome = await revokeSocialProviderCredential("x", NOW);

    expect(outcome).toBe("ok");
    expect(updateSpy).toHaveBeenCalledWith({
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      revoked_at: NOW.toISOString(),
      updated_at: NOW.toISOString(),
    });
    expect(eqCalls).toContainEqual(["provider", "x"]);
  });

  it("returns 'error' (never throws) on a DB error", async () => {
    fromSpy.mockImplementation(() => ({
      update: () => ({ eq: () => Promise.resolve({ error: { message: "db down" } }) }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(revokeSocialProviderCredential("x", NOW)).resolves.toBe("error");

    consoleErrorSpy.mockRestore();
  });

  it("returns 'error' (never throws) when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(revokeSocialProviderCredential("x", NOW)).resolves.toBe("error");

    consoleErrorSpy.mockRestore();
  });
});
