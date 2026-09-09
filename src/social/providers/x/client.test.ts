import { afterEach, describe, expect, it, vi } from "vitest";

import { createXPost, uploadXMedia } from "./client";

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

describe("createXPost — with a media id (Social Publishing Queue)", () => {
  it("C: includes media.media_ids: [mediaId] in the JSON body when a media id is supplied", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { data: { id: "1" } }));

    await createXPost("my caption text", TOKEN, "media-123");

    const [, init] = fetchSpy.mock.calls[0];

    expect(JSON.parse(init?.body as string)).toEqual({ text: "my caption text", media: { media_ids: ["media-123"] } });
  });

  it("omitting the media id (or passing null explicitly) keeps the original text-only body shape unchanged", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { data: { id: "1" } }));

    await createXPost("my caption text", TOKEN, null);

    const [, init] = fetchSpy.mock.calls[0];

    expect(JSON.parse(init?.body as string)).toEqual({ text: "my caption text" });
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

describe("uploadXMedia — successful upload", () => {
  it("B: returns ok:true with the returned media id", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { data: { id: "media-abc" } }));

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toEqual({ ok: true, id: "media-abc" });
  });

  it("sends the correct URL, method, Authorization header, and a multipart/form-data body — never a manually-set Content-Type header (fetch derives the boundary itself)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { data: { id: "media-abc" } }));

    await uploadXMedia(new ArrayBuffer(8), "image/png", TOKEN);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe("https://api.x.com/2/media/upload");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);
    expect((init?.headers as Record<string, string> | undefined)?.["Content-Type"]).toBeUndefined();
    expect(init?.body).toBeInstanceOf(FormData);
  });
});

describe("uploadXMedia — malformed response", () => {
  it("treats a 2xx response with an unexpected shape as a retryable server_error, never a fabricated media id", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(201, { unexpected: "shape" }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.providerErrorCode).toBe("server_error");
      expect(result.retryable).toBe(true);
    }

    consoleErrorSpy.mockRestore();
  });
});

describe("uploadXMedia — HTTP error status classification (reuses mapXHttpErrorToPublishFailure)", () => {
  it("classifies 413/400-shaped rejections the same way createXPost does — invalid_content, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, { title: "Invalid Request" }));

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("classifies 429 as rate_limited, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(429, { title: "Too Many Requests" }));

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "rate_limited", retryable: true });
  });

  it("classifies 500 as server_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(500, { title: "Internal Error" }));

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "server_error", retryable: true });
  });
});

describe("uploadXMedia — network failure and timeout", () => {
  it("classifies a network failure as network_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "network_error", retryable: true });
  });

  it("classifies an AbortError (timeout) as timeout, retryable", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    expect(result).toMatchObject({ ok: false, providerErrorCode: "timeout", retryable: true });
  });
});

describe("uploadXMedia — token never logged", () => {
  it("never passes the token to console.error/console.log across any failure path", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { title: "Unauthorized", detail: TOKEN }));
    await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("boom"));
    await uploadXMedia(new ArrayBuffer(8), "image/jpeg", TOKEN);

    const allLoggedText = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().map(String).join(" ");

    expect(allLoggedText).not.toContain(TOKEN);

    consoleErrorSpy.mockRestore();
    consoleLogSpy.mockRestore();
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
