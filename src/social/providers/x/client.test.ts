import { afterEach, describe, expect, it, vi } from "vitest";

import { createXPost } from "./client";

const TOKEN = "super-secret-x-token-value";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createXPost — successful create post", () => {
  it("returns ok:true with the returned post id on 201", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(201, { data: { id: "1234567890", text: "hello", edit_history_post_ids: ["1234567890"] } }));

    const result = await createXPost("hello", TOKEN);

    expect(result).toEqual({ ok: true, id: "1234567890" });
    fetchSpy.mockRestore();
  });
});

describe("createXPost — request shape", () => {
  it("sends the correct URL, method, headers, and JSON body", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(201, { data: { id: "1" } }));

    await createXPost("my caption text", TOKEN);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe("https://api.x.com/2/tweets");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(JSON.parse(init?.body as string)).toEqual({ text: "my caption text" });
  });

  it("sends the token in the Authorization header as a Bearer token (server-only — this test only proves the header shape, not that it's unreachable from a client component)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { data: { id: "1" } }));

    await createXPost("text", TOKEN);

    const [, init] = fetchSpy.mock.calls[0];
    const headers = init?.headers as Record<string, string>;

    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });
});

describe("createXPost — malformed response", () => {
  it("treats a 2xx response with an unexpected shape as a retryable server_error, never a fabricated success", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { unexpected: "shape" }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await createXPost("text", TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.providerErrorCode).toBe("server_error");
      expect(result.retryable).toBe(true);
    }

    consoleErrorSpy.mockRestore();
    fetchSpy.mockRestore();
  });

  it("handles a non-JSON response body without throwing", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("<html>not json</html>", { status: 201 }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await createXPost("text", TOKEN);

    expect(result.ok).toBe(false);

    consoleErrorSpy.mockRestore();
    fetchSpy.mockRestore();
  });
});

describe("createXPost — HTTP error status classification", () => {
  it("classifies 400 as invalid_content, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, { title: "Invalid Request" }));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("classifies 401 as unauthorized, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { title: "Unauthorized" }));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "unauthorized", retryable: false });
  });

  it("classifies 403 as unauthorized, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(403, { title: "Forbidden" }));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "unauthorized", retryable: false });
  });

  it("classifies 429 as rate_limited, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(429, { title: "Too Many Requests" }));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "rate_limited", retryable: true });
  });

  it("classifies 500 as server_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(500, { title: "Internal Error" }));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "server_error", retryable: true });
  });
});

describe("createXPost — network failure and timeout", () => {
  it("classifies a network failure as network_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "network_error", retryable: true });
  });

  it("classifies an AbortError (timeout) as timeout, retryable", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await createXPost("text", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "timeout", retryable: true });
  });
});

describe("createXPost — token never logged", () => {
  it("never passes the token to console.error/console.log across any failure path", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { title: "Unauthorized", detail: TOKEN }));
    await createXPost("text", TOKEN);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { unexpected: "shape" }));
    await createXPost("text", TOKEN);

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("boom"));
    await createXPost("text", TOKEN);

    const allLoggedText = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().map(String).join(" ");

    expect(allLoggedText).not.toContain(TOKEN);

    consoleErrorSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });
});
