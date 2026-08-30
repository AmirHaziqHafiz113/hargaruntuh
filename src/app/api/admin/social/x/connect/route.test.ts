import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireAdminMock,
  cookiesMock,
  isXAppConfiguredMock,
  getXClientIdMock,
  isSocialTokenEncryptionConfiguredMock,
  generateStateMock,
  generateCodeVerifierMock,
  deriveCodeChallengeS256Mock,
  encodeXOAuthTransactionMock,
  buildXAuthorizeUrlMock,
  cookieSetSpy,
} = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  cookiesMock: vi.fn(),
  isXAppConfiguredMock: vi.fn(),
  getXClientIdMock: vi.fn(),
  isSocialTokenEncryptionConfiguredMock: vi.fn(),
  generateStateMock: vi.fn(),
  generateCodeVerifierMock: vi.fn(),
  deriveCodeChallengeS256Mock: vi.fn(),
  encodeXOAuthTransactionMock: vi.fn(),
  buildXAuthorizeUrlMock: vi.fn(),
  cookieSetSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("next/headers", () => ({ cookies: cookiesMock }));
vi.mock("@/security/crypto/config", () => ({ isSocialTokenEncryptionConfigured: isSocialTokenEncryptionConfiguredMock }));
vi.mock("@/social/providers/x/oauth/config", () => ({
  isXAppConfigured: isXAppConfiguredMock,
  getXClientId: getXClientIdMock,
}));
vi.mock("@/social/providers/x/oauth/pkce", () => ({
  generateState: generateStateMock,
  generateCodeVerifier: generateCodeVerifierMock,
  deriveCodeChallengeS256: deriveCodeChallengeS256Mock,
}));
vi.mock("@/social/providers/x/oauth/authorize-url", () => ({ buildXAuthorizeUrl: buildXAuthorizeUrlMock }));
vi.mock("@/social/providers/x/oauth/transaction", async () => {
  const actual = await vi.importActual<typeof import("@/social/providers/x/oauth/transaction")>(
    "@/social/providers/x/oauth/transaction"
  );

  return {
    ...actual,
    encodeXOAuthTransaction: encodeXOAuthTransactionMock,
  };
});

import { GET } from "./route";

function makeRequest(): NextRequest {
  return new NextRequest("https://cheapskit.com/api/admin/social/x/connect");
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  isXAppConfiguredMock.mockReturnValue(true);
  isSocialTokenEncryptionConfiguredMock.mockReturnValue(true);
  getXClientIdMock.mockReturnValue("client-1");
  generateStateMock.mockReturnValue("generated-state");
  generateCodeVerifierMock.mockReturnValue("generated-verifier");
  deriveCodeChallengeS256Mock.mockResolvedValue("generated-challenge");
  encodeXOAuthTransactionMock.mockResolvedValue("encrypted-transaction-value");
  buildXAuthorizeUrlMock.mockReturnValue("https://x.com/i/oauth2/authorize?mock=1");
  cookiesMock.mockResolvedValue({ set: cookieSetSpy, get: vi.fn(), delete: vi.fn() });
});

describe("GET /api/admin/social/x/connect — requires admin", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    await GET(makeRequest());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });
});

describe("GET /api/admin/social/x/connect — not configured", () => {
  it("redirects to ?x=not_configured without setting a cookie when the X app is not configured", async () => {
    isXAppConfiguredMock.mockReturnValue(false);

    const response = await GET(makeRequest());

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=not_configured");
    expect(cookieSetSpy).not.toHaveBeenCalled();
  });

  it("redirects to ?x=not_configured when token encryption is not configured", async () => {
    isSocialTokenEncryptionConfiguredMock.mockReturnValue(false);

    const response = await GET(makeRequest());

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=not_configured");
  });
});

describe("GET /api/admin/social/x/connect — happy path", () => {
  it("generates state/verifier/challenge, encodes and sets the transaction cookie, and redirects to X", async () => {
    const response = await GET(makeRequest());

    expect(generateStateMock).toHaveBeenCalledTimes(1);
    expect(generateCodeVerifierMock).toHaveBeenCalledTimes(1);
    expect(deriveCodeChallengeS256Mock).toHaveBeenCalledWith("generated-verifier");
    expect(encodeXOAuthTransactionMock).toHaveBeenCalledWith({ state: "generated-state", codeVerifier: "generated-verifier" });
    expect(cookieSetSpy).toHaveBeenCalledTimes(1);
    expect(buildXAuthorizeUrlMock).toHaveBeenCalledWith({
      clientId: "client-1",
      state: "generated-state",
      codeChallenge: "generated-challenge",
    });
    expect(response.headers.get("location")).toBe("https://x.com/i/oauth2/authorize?mock=1");
  });

  it("sets the transaction cookie httpOnly, sameSite=lax, and scoped to the callback path", async () => {
    await GET(makeRequest());

    const [cookieName, cookieValue, cookieOptions] = cookieSetSpy.mock.calls[0];

    expect(cookieName).toBe("x_oauth_txn");
    expect(cookieValue).toBe("encrypted-transaction-value");
    expect(cookieOptions).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/api/auth/x/callback" });
  });
});

describe("GET /api/admin/social/x/connect — transaction encoding failure", () => {
  it("redirects to ?x=error without setting a cookie when encoding fails", async () => {
    encodeXOAuthTransactionMock.mockResolvedValue(null);

    const response = await GET(makeRequest());

    expect(response.headers.get("location")).toBe("https://cheapskit.com/admin/social?x=error");
    expect(cookieSetSpy).not.toHaveBeenCalled();
  });
});
