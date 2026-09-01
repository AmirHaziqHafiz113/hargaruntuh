import { describe, expect, it, vi } from "vitest";

import { callDeepSeekChatJSON } from "./client";

const ENV = { DEEPSEEK_API_KEY: "test-key", DEEPSEEK_MODEL: "deepseek-v4-flash", DEEPSEEK_BASE_URL: "https://api.deepseek.com" };
const BASE_INPUT = { systemPrompt: "sys", userPrompt: "user", maxOutputTokens: 100, timeoutMs: 1000 };

function okResponse(content: string) {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }),
    { status: 200 }
  );
}

describe("callDeepSeekChatJSON — not configured", () => {
  it("returns not_configured and never calls fetch when no API key is present", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: {} });

    expect(result.status).toBe("not_configured");
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — success", () => {
  it("parses content and usage on a 200 JSON response", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"verdicts":[]}'));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result).toEqual(
      expect.objectContaining({ status: "ok", content: '{"verdicts":[]}', usage: { inputTokens: 10, outputTokens: 5 } })
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.deepseek.com/chat/completions",
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer test-key" }) })
    );

    fetchSpy.mockRestore();
  });

  it("never leaks the API key into a log call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"verdicts":[]}'));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    for (const call of logSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("test-key");
    }

    fetchSpy.mockRestore();
    logSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — retryable transient failures (one retry max)", () => {
  it("retries once on timeout, then succeeds", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(abortError).mockResolvedValueOnce(okResponse('{"ok":true}'));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");

    fetchSpy.mockRestore();
  });

  it("retries once on a 500, then still fails gracefully (never throws)", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("server error", { status: 500 }))
      .mockResolvedValueOnce(new Response("server error", { status: 500 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(500);

    fetchSpy.mockRestore();
  });

  it("network_error is retried once", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("network_error");

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — 429 rate limit (no retry storm)", () => {
  it("maps 429 to rate_limited with exactly one fetch call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("too many", { status: 429 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("rate_limited");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — malformed model output is never retried", () => {
  it("returns invalid_response for a non-JSON body with exactly one fetch call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json {{{", { status: 200 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });

  it("returns invalid_response when choices/message/content is missing, no retry", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ choices: [] }), { status: 200 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});
