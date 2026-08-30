import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchAuthenticatedXUser } from "./account-lookup";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("fetchAuthenticatedXUser — success", () => {
  it("returns the id, username, and name", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, { data: { id: "1234567890", username: "cheapskit_my", name: "Cheapskit" } })
    );

    const result = await fetchAuthenticatedXUser("token-1");

    expect(result).toEqual({ ok: true, user: { id: "1234567890", username: "cheapskit_my", name: "Cheapskit" } });
  });

  it("calls GET /2/users/me with a Bearer authorization header", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(200, { data: { id: "1", username: "u", name: "n" } }));

    await fetchAuthenticatedXUser("my-token");

    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe("https://api.x.com/2/users/me");
    expect(init?.method).toBe("GET");
    expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer my-token");
  });
});

describe("fetchAuthenticatedXUser — failure paths never throw", () => {
  it("returns ok:false on a non-2xx status", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, null));

    await expect(fetchAuthenticatedXUser("token-1")).resolves.toEqual({ ok: false });
  });

  it("returns ok:false on a malformed 2xx body", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { unexpected: "shape" }));

    await expect(fetchAuthenticatedXUser("token-1")).resolves.toEqual({ ok: false });
  });

  it("returns ok:false on a network failure", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(fetchAuthenticatedXUser("token-1")).resolves.toEqual({ ok: false });
  });

  it("returns ok:false on a timeout", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    await expect(fetchAuthenticatedXUser("token-1")).resolves.toEqual({ ok: false });
  });
});

describe("fetchAuthenticatedXUser — token never logged", () => {
  it("never passes the access token to console.error/console.log", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, null));
    await fetchAuthenticatedXUser("super-secret-token-value");

    const allLoggedText = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().map(String).join(" ");

    expect(allLoggedText).not.toContain("super-secret-token-value");

    consoleErrorSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });
});
