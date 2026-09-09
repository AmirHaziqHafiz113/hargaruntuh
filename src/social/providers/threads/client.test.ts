import { afterEach, describe, expect, it, vi } from "vitest";

import { createThreadsContainer, publishThreadsContainer, publishThreadsPost } from "./client";

const USER_ID = "17841400000000000";
const TOKEN = "super-secret-threads-token-value";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createThreadsContainer — successful container creation", () => {
  it("returns ok:true with the container id", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "container-1" }));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toEqual({ ok: true, id: "container-1" });
  });

  it("sends the correct URL, method, and form-encoded body including media_type=TEXT", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "container-1" }));

    await createThreadsContainer(USER_ID, TOKEN, "my caption");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe(`https://graph.threads.net/v1.0/${USER_ID}/threads`);
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");

    const params = new URLSearchParams(init?.body as string);
    expect(params.get("media_type")).toBe("TEXT");
    expect(params.get("text")).toBe("my caption");
    expect(params.get("access_token")).toBe(TOKEN);
  });
});

describe("createThreadsContainer — with an image URL (Social Publishing Queue, task section 5)", () => {
  it("H: sends media_type=IMAGE, image_url, AND text together when an image URL is supplied", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "container-1" }));

    await createThreadsContainer(USER_ID, TOKEN, "my caption", "https://cdn.example.com/product.jpg");

    const [, init] = fetchSpy.mock.calls[0];
    const params = new URLSearchParams(init?.body as string);

    expect(params.get("media_type")).toBe("IMAGE");
    expect(params.get("image_url")).toBe("https://cdn.example.com/product.jpg");
    expect(params.get("text")).toBe("my caption");
  });

  it("omitting the image URL (or passing null explicitly) keeps the original TEXT-only behaviour unchanged", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "container-1" }));

    await createThreadsContainer(USER_ID, TOKEN, "my caption", null);

    const params = new URLSearchParams(fetchSpy.mock.calls[0][1]?.body as string);

    expect(params.get("media_type")).toBe("TEXT");
    expect(params.has("image_url")).toBe(false);
  });
});

describe("publishThreadsContainer — successful publish", () => {
  it("returns ok:true with the published post id", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "published-1" }));

    const result = await publishThreadsContainer(USER_ID, TOKEN, "container-1");

    expect(result).toEqual({ ok: true, id: "published-1" });
  });

  it("sends creation_id and access_token as form-encoded body params to the threads_publish endpoint", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { id: "published-1" }));

    await publishThreadsContainer(USER_ID, TOKEN, "container-1");

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe(`https://graph.threads.net/v1.0/${USER_ID}/threads_publish`);

    const params = new URLSearchParams(init?.body as string);
    expect(params.get("creation_id")).toBe("container-1");
    expect(params.get("access_token")).toBe(TOKEN);
  });
});

describe("publishThreadsPost — full flow success", () => {
  it("calls container creation then publish, returning the published id", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { id: "container-1" }))
      .mockResolvedValueOnce(jsonResponse(200, { id: "published-1" }));

    const result = await publishThreadsPost(USER_ID, TOKEN, "hello");

    expect(result).toEqual({ ok: true, id: "published-1" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][0]).toContain("/threads");
    expect(fetchSpy.mock.calls[1][0]).toContain("/threads_publish");
  });
});

describe("publishThreadsPost — container creation failure", () => {
  it("never attempts to publish when container creation fails", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, { error: { message: "bad text", code: 100 } }));

    const result = await publishThreadsPost(USER_ID, TOKEN, "hello");

    expect(result.ok).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("publishThreadsPost — publish-after-container failure (partial failure)", () => {
  it("returns a failure PublishResult, never a false success, when the container succeeds but publishing fails", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { id: "container-1" }))
      .mockResolvedValueOnce(jsonResponse(500, { error: { message: "internal error", code: 1 } }));

    const result = await publishThreadsPost(USER_ID, TOKEN, "hello");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.providerErrorCode).toBe("server_error");
      expect(result.retryable).toBe(true);
    }
  });

  it("classifies a non-retryable publish-step failure correctly even though the container succeeded", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { id: "container-1" }))
      .mockResolvedValueOnce(jsonResponse(401, null));

    const result = await publishThreadsPost(USER_ID, TOKEN, "hello");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.providerErrorCode).toBe("unauthorized");
      expect(result.retryable).toBe(false);
    }
  });
});

describe("createThreadsContainer/publishThreadsContainer — malformed response", () => {
  it("treats a 2xx container response with an unexpected shape as retryable server_error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { unexpected: "shape" }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.providerErrorCode).toBe("server_error");
      expect(result.retryable).toBe(true);
    }

    consoleErrorSpy.mockRestore();
  });

  it("handles a non-JSON response body without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>error page</html>", { status: 200 }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result.ok).toBe(false);

    consoleErrorSpy.mockRestore();
  });
});

describe("createThreadsContainer — HTTP error status classification", () => {
  it("classifies 400 as invalid_content, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(400, { error: { message: "bad", code: 100 } }));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "invalid_content", retryable: false });
  });

  it("classifies 401 as unauthorized, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, null));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "unauthorized", retryable: false });
  });

  it("classifies 403 as unauthorized, non-retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(403, null));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "unauthorized", retryable: false });
  });

  it("classifies 429 as rate_limited, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(429, null));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "rate_limited", retryable: true });
  });

  it("classifies 500 as server_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(500, null));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "server_error", retryable: true });
  });
});

describe("createThreadsContainer — network failure and timeout", () => {
  it("classifies a network failure as network_error, retryable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "network_error", retryable: true });
  });

  it("classifies an AbortError (timeout) as timeout, retryable", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await createThreadsContainer(USER_ID, TOKEN, "hello");

    expect(result).toMatchObject({ ok: false, providerErrorCode: "timeout", retryable: true });
  });
});

describe("client — token never logged", () => {
  it("never passes the token to console.error/console.log across any failure path", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const consoleLogSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(401, { error: { message: TOKEN, code: 190 } }));
    await createThreadsContainer(USER_ID, TOKEN, "hello");

    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { unexpected: "shape" }));
    await createThreadsContainer(USER_ID, TOKEN, "hello");

    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("boom"));
    await createThreadsContainer(USER_ID, TOKEN, "hello");

    const allLoggedText = [...consoleErrorSpy.mock.calls, ...consoleLogSpy.mock.calls].flat().map(String).join(" ");

    expect(allLoggedText).not.toContain(TOKEN);

    consoleErrorSpy.mockRestore();
    consoleLogSpy.mockRestore();
  });
});
