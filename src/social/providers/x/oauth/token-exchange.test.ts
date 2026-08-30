import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exchangeXAuthorizationCode, refreshXAccessToken } from "./token-exchange";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  vi.stubEnv("X_CLIENT_ID", "test-client-id");
  vi.stubEnv("X_CLIENT_SECRET", "test-client-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("exchangeXAuthorizationCode — not configured", () => {
  it("returns not_configured without calling fetch when X_CLIENT_ID/SECRET are unset", async () => {
    vi.unstubAllEnvs();
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toEqual({ ok: false, kind: "not_configured", safeErrorSummary: "X OAuth app is not configured." });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("exchangeXAuthorizationCode — success", () => {
  it("returns the access token, refresh token, expiry, and scope", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { access_token: "atk-1", refresh_token: "rtk-1", expires_in: 7200, scope: "tweet.read tweet.write" })
    );

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toEqual({
      ok: true,
      accessToken: "atk-1",
      refreshToken: "rtk-1",
      expiresInSeconds: 7200,
      scope: "tweet.read tweet.write",
    });
  });

  it("treats a missing refresh_token as null (offline.access not granted)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { access_token: "atk-1", expires_in: 7200 }));

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: true, refreshToken: null });
  });

  it("sends the correct grant_type, code, redirect_uri, and code_verifier as a form-urlencoded body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { access_token: "atk-1", expires_in: 7200 }));

    await exchangeXAuthorizationCode("my-code", "my-verifier");

    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe("https://api.x.com/2/oauth2/token");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");

    const params = new URLSearchParams(init?.body as string);

    expect(params.get("grant_type")).toBe("authorization_code");
    expect(params.get("code")).toBe("my-code");
    expect(params.get("redirect_uri")).toBe("https://cheapskit.com/api/auth/x/callback");
    expect(params.get("code_verifier")).toBe("my-verifier");
    expect(params.get("client_id")).toBeNull();
  });

  it("authenticates via HTTP Basic auth (base64 client_id:client_secret), never the client_secret in the body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { access_token: "atk-1", expires_in: 7200 }));

    await exchangeXAuthorizationCode("code-1", "verifier-1");

    const [, init] = fetchSpy.mock.calls[0];
    const authHeader = (init?.headers as Record<string, string>).Authorization;

    expect(authHeader).toBe(`Basic ${btoa("test-client-id:test-client-secret")}`);
    expect(init?.body as string).not.toContain("test-client-secret");
  });
});

describe("refreshXAccessToken — request shape", () => {
  it("sends grant_type=refresh_token and the refresh token, without client_id in the body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { access_token: "atk-2", expires_in: 7200 }));

    await refreshXAccessToken("my-refresh-token");

    const [, init] = fetchSpy.mock.calls[0];
    const params = new URLSearchParams(init?.body as string);

    expect(params.get("grant_type")).toBe("refresh_token");
    expect(params.get("refresh_token")).toBe("my-refresh-token");
    expect(params.get("client_id")).toBeNull();
  });

  it("returns a replacement refresh_token when X includes one", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { access_token: "atk-new", refresh_token: "rtk-new", expires_in: 7200 })
    );

    const result = await refreshXAccessToken("old-refresh-token");

    expect(result).toMatchObject({ ok: true, accessToken: "atk-new", refreshToken: "rtk-new" });
  });

  it("returns refreshToken: null when X does not include a replacement (caller must keep the old one)", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { access_token: "atk-new", expires_in: 7200 }));

    const result = await refreshXAccessToken("old-refresh-token");

    expect(result).toMatchObject({ ok: true, refreshToken: null });
  });
});

describe("token exchange — malformed response", () => {
  it("treats a 2xx response missing access_token as malformed_response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { expires_in: 7200 }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "malformed_response" });
  });

  it("treats a non-JSON 2xx response as malformed_response without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>", { status: 200 }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "malformed_response" });
  });
});

describe("token exchange — HTTP error classification", () => {
  it("classifies error=invalid_grant as invalid_grant", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, { error: "invalid_grant" }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "invalid_grant" });
  });

  it("classifies a generic 400 as invalid_grant", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, null));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "invalid_grant" });
  });

  it("classifies a 401 as invalid_client", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { error: "invalid_client" }));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "invalid_client" });
  });

  it("classifies a 429 as rate_limited", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(429, null));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "rate_limited" });
  });

  it("classifies a 500 as server_error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(500, null));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "server_error" });
  });
});

describe("token exchange — network failure and timeout", () => {
  it("classifies a network failure", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "network_error" });
  });

  it("classifies a timeout (AbortError)", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await exchangeXAuthorizationCode("code-1", "verifier-1");

    expect(result).toMatchObject({ ok: false, kind: "timeout" });
  });
});

describe("token exchange — secrets never logged", () => {
  it("never logs the client secret, code, code_verifier, access_token, or refresh_token", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { error: "invalid_client" }));
    await exchangeXAuthorizationCode("secret-code-value", "secret-verifier-value");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { access_token: "secret-access-token", refresh_token: "secret-refresh-token", expires_in: 7200 })
    );
    await refreshXAccessToken("secret-old-refresh-token");

    const allLoggedText = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().map(String).join(" ");

    expect(allLoggedText).not.toContain("test-client-secret");
    expect(allLoggedText).not.toContain("secret-code-value");
    expect(allLoggedText).not.toContain("secret-verifier-value");
    expect(allLoggedText).not.toContain("secret-access-token");
    expect(allLoggedText).not.toContain("secret-refresh-token");
    expect(allLoggedText).not.toContain("secret-old-refresh-token");

    consoleErrorSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });
});
