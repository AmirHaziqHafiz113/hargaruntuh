import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  cookiesMock,
  cookieGetSpy,
  cookieSetSpy,
  decodeXOAuthTransactionMock,
  exchangeXAuthorizationCodeMock,
  encryptTokenMock,
  upsertSocialProviderCredentialMock,
} = vi.hoisted(() => ({
  cookiesMock: vi.fn(),
  cookieGetSpy: vi.fn(),
  cookieSetSpy: vi.fn(),
  decodeXOAuthTransactionMock: vi.fn(),
  exchangeXAuthorizationCodeMock: vi.fn(),
  encryptTokenMock: vi.fn(),
  upsertSocialProviderCredentialMock: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: cookiesMock }));
vi.mock("@/security/crypto/token-cipher", () => ({ encryptToken: encryptTokenMock }));
vi.mock("@/social/publishing/credentials/repository", () => ({
  upsertSocialProviderCredential: upsertSocialProviderCredentialMock,
}));
vi.mock("@/social/providers/x/oauth/token-exchange", () => ({
  exchangeXAuthorizationCode: exchangeXAuthorizationCodeMock,
}));
vi.mock("@/social/providers/x/oauth/transaction", async () => {
  const actual = await vi.importActual<typeof import("@/social/providers/x/oauth/transaction")>(
    "@/social/providers/x/oauth/transaction"
  );

  return {
    ...actual,
    decodeXOAuthTransaction: decodeXOAuthTransactionMock,
  };
});

import { GET } from "./route";

function makeRequest(query: string): NextRequest {
  return new NextRequest(`https://cheapskit.com/api/auth/x/callback${query}`);
}

const VALID_TRANSACTION = { ok: true as const, state: "the-state", codeVerifier: "the-verifier" };

beforeEach(() => {
  vi.clearAllMocks();
  cookieGetSpy.mockReturnValue({ name: "x_oauth_txn", value: "cookie-value" });
  cookiesMock.mockResolvedValue({ get: cookieGetSpy, set: cookieSetSpy, delete: vi.fn() });
  decodeXOAuthTransactionMock.mockResolvedValue(VALID_TRANSACTION);
  exchangeXAuthorizationCodeMock.mockResolvedValue({
    ok: true,
    accessToken: "atk",
    refreshToken: "rtk",
    expiresInSeconds: 7200,
    scope: "tweet.read tweet.write",
  });
  encryptTokenMock.mockImplementation(async (plaintext: string) => `v1:iv:${plaintext}`);
  upsertSocialProviderCredentialMock.mockResolvedValue("ok");
});

describe("callback — provider denial", () => {
  it("redirects to ?x=denied and clears the transaction cookie, without exchanging anything", async () => {
    const response = await GET(makeRequest("?error=access_denied"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=denied");
    expect(cookieSetSpy).toHaveBeenCalledWith("x_oauth_txn", "", expect.objectContaining({ maxAge: 0 }));
    expect(exchangeXAuthorizationCodeMock).not.toHaveBeenCalled();
  });

  it("never forwards the provider's error_description to the redirect target", async () => {
    const response = await GET(makeRequest("?error=access_denied&error_description=user+said+no+in+detail"));

    expect(response.headers.get("location")).not.toContain("user");
    expect(response.headers.get("location")).not.toContain("detail");
  });
});

describe("callback — missing transaction cookie", () => {
  it("redirects to ?x=error and never calls the token exchange", async () => {
    decodeXOAuthTransactionMock.mockResolvedValue({ ok: false, reason: "missing" });

    const response = await GET(makeRequest("?code=abc&state=xyz"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(exchangeXAuthorizationCodeMock).not.toHaveBeenCalled();
  });
});

describe("callback — malformed/tampered transaction cookie", () => {
  it("redirects to ?x=error", async () => {
    decodeXOAuthTransactionMock.mockResolvedValue({ ok: false, reason: "malformed" });

    const response = await GET(makeRequest("?code=abc&state=xyz"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
  });
});

describe("callback — expired transaction", () => {
  it("redirects to ?x=expired", async () => {
    decodeXOAuthTransactionMock.mockResolvedValue({ ok: false, reason: "expired" });

    const response = await GET(makeRequest("?code=abc&state=xyz"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=expired");
  });
});

describe("callback — reused (replayed) transaction", () => {
  it("clears the cookie on the first request so a second identical request has nothing to decode", async () => {
    const firstResponse = await GET(makeRequest("?code=abc&state=the-state"));

    expect(firstResponse.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=connected");
    expect(cookieSetSpy).toHaveBeenCalledWith("x_oauth_txn", "", expect.objectContaining({ maxAge: 0 }));

    // Simulate the cookie actually being gone for the replayed request.
    decodeXOAuthTransactionMock.mockResolvedValue({ ok: false, reason: "missing" });
    cookieGetSpy.mockReturnValue(undefined);

    const secondResponse = await GET(makeRequest("?code=abc&state=the-state"));

    expect(secondResponse.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(exchangeXAuthorizationCodeMock).toHaveBeenCalledTimes(1);
  });
});

describe("callback — missing state or code", () => {
  it("redirects to ?x=error when state is missing", async () => {
    const response = await GET(makeRequest("?code=abc"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(exchangeXAuthorizationCodeMock).not.toHaveBeenCalled();
  });

  it("redirects to ?x=error when code is missing", async () => {
    const response = await GET(makeRequest("?state=the-state"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(exchangeXAuthorizationCodeMock).not.toHaveBeenCalled();
  });
});

describe("callback — mismatched state (CSRF protection)", () => {
  it("redirects to ?x=error and never exchanges the code", async () => {
    const response = await GET(makeRequest("?code=abc&state=a-different-state"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(exchangeXAuthorizationCodeMock).not.toHaveBeenCalled();
  });
});

describe("callback — malformed callback (no query params at all)", () => {
  it("redirects to ?x=error", async () => {
    const response = await GET(makeRequest(""));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
  });
});

describe("callback — successful code exchange", () => {
  it("exchanges the code using the transaction's codeVerifier, persists encrypted tokens, and redirects to ?x=connected", async () => {
    const response = await GET(makeRequest("?code=the-code&state=the-state"));

    expect(exchangeXAuthorizationCodeMock).toHaveBeenCalledWith("the-code", "the-verifier");
    expect(upsertSocialProviderCredentialMock).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "x",
        encryptedAccessToken: "v1:iv:atk",
        encryptedRefreshToken: "v1:iv:rtk",
        grantedScopes: "tweet.read tweet.write",
        providerAccountId: null,
        providerAccountName: null,
      })
    );
    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=connected");
  });

  it("computes accessTokenExpiresAt from expiresInSeconds", async () => {
    exchangeXAuthorizationCodeMock.mockResolvedValue({
      ok: true,
      accessToken: "atk",
      refreshToken: null,
      expiresInSeconds: 3600,
      scope: null,
    });

    await GET(makeRequest("?code=the-code&state=the-state"));

    const [call] = upsertSocialProviderCredentialMock.mock.calls[0];
    const expiresAt = new Date(call.accessTokenExpiresAt).getTime();
    const expectedApprox = Date.now() + 3600 * 1000;

    expect(Math.abs(expiresAt - expectedApprox)).toBeLessThan(5000);
  });

  it("stores encryptedRefreshToken: null when X did not return a refresh token", async () => {
    exchangeXAuthorizationCodeMock.mockResolvedValue({
      ok: true,
      accessToken: "atk",
      refreshToken: null,
      expiresInSeconds: 7200,
      scope: null,
    });

    await GET(makeRequest("?code=the-code&state=the-state"));

    expect(upsertSocialProviderCredentialMock).toHaveBeenCalledWith(
      expect.objectContaining({ encryptedRefreshToken: null })
    );
  });
});

describe("callback — token exchange failure", () => {
  it("redirects to ?x=error and never persists anything", async () => {
    exchangeXAuthorizationCodeMock.mockResolvedValue({ ok: false, kind: "invalid_grant", safeErrorSummary: "bad grant" });

    const response = await GET(makeRequest("?code=the-code&state=the-state"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(upsertSocialProviderCredentialMock).not.toHaveBeenCalled();
  });
});

describe("callback — encryption unavailable", () => {
  it("redirects to ?x=error and never persists anything when the access token cannot be encrypted", async () => {
    encryptTokenMock.mockResolvedValue(null);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET(makeRequest("?code=the-code&state=the-state"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(upsertSocialProviderCredentialMock).not.toHaveBeenCalled();

    consoleErrorSpy.mockRestore();
  });
});

describe("callback — DB persistence failure", () => {
  it("redirects to ?x=error when the upsert fails", async () => {
    upsertSocialProviderCredentialMock.mockResolvedValue("error");

    const response = await GET(makeRequest("?code=the-code&state=the-state"));

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
  });
});

describe("callback — transaction is cleared on every terminal outcome", () => {
  it("clears the cookie on a successful connect", async () => {
    await GET(makeRequest("?code=the-code&state=the-state"));

    expect(cookieSetSpy).toHaveBeenCalledWith("x_oauth_txn", "", expect.objectContaining({ maxAge: 0 }));
  });

  it("clears the cookie when the exchange fails", async () => {
    exchangeXAuthorizationCodeMock.mockResolvedValue({ ok: false, kind: "invalid_grant", safeErrorSummary: "bad" });

    await GET(makeRequest("?code=the-code&state=the-state"));

    expect(cookieSetSpy).toHaveBeenCalledWith("x_oauth_txn", "", expect.objectContaining({ maxAge: 0 }));
  });

  it("clears the cookie when state is mismatched", async () => {
    await GET(makeRequest("?code=the-code&state=wrong-state"));

    expect(cookieSetSpy).toHaveBeenCalledWith("x_oauth_txn", "", expect.objectContaining({ maxAge: 0 }));
  });
});
