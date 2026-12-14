import { afterEach, describe, expect, it, vi } from "vitest";

import { callDeepSeekChatJSON } from "./client";

// A Response body can only be read once — any test where the SAME mocked
// response must serve more than one fetch() call (a retry) needs a fresh
// Response object per call (mockImplementation), never a single object
// reused via mockResolvedValue. Also: restore all mocks after every test,
// even a failing one, so a spy left dangling by a failed assertion never
// leaks call-count state into the next test.
afterEach(() => {
  vi.restoreAllMocks();
});

const ENV = { DEEPSEEK_API_KEY: "test-key", DEEPSEEK_MODEL: "deepseek-v4-flash", DEEPSEEK_BASE_URL: "https://api.deepseek.com" };
const BASE_INPUT = { systemPrompt: "sys", userPrompt: "user", maxOutputTokens: 100, timeoutMs: 1000, operation: "test_operation" };

function envelope(overrides: Record<string, unknown>) {
  return new Response(JSON.stringify(overrides), { status: 200 });
}

function okResponse(content: string, extra: Record<string, unknown> = {}) {
  return envelope({
    choices: [{ message: { content }, finish_reason: "stop", ...extra }],
    usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  });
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

describe("callDeepSeekChatJSON — request shape (thinking disabled, json_object, bounded max_tokens)", () => {
  it("sends response_format:json_object, thinking:disabled by default, and the caller's max_tokens", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"results":[]}'));

    await callDeepSeekChatJSON({ ...BASE_INPUT, maxOutputTokens: 2500, env: ENV });

    const call = fetchSpy.mock.calls[0];
    const body = JSON.parse((call[1] as RequestInit).body as string);

    expect(body.response_format).toEqual({ type: "json_object" });
    expect(body.thinking).toEqual({ type: "disabled" });
    expect(body.max_tokens).toBe(2500);

    fetchSpy.mockRestore();
  });

  it("allows an explicit thinking override", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"results":[]}'));

    await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV, thinking: { type: "disabled" } });

    const call = fetchSpy.mock.calls[0];
    const body = JSON.parse((call[1] as RequestInit).body as string);

    expect(body.thinking).toEqual({ type: "disabled" });

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — success, parses OpenAI-compatible envelope (choices[0].message.content)", () => {
  it("parses content, usage, and finishReason on a 200 JSON response", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"results":[]}'));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result).toEqual(
      expect.objectContaining({
        status: "ok",
        content: '{"results":[]}',
        finishReason: "stop",
        contentLength: '{"results":[]}'.length,
        usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      })
    );
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.deepseek.com/chat/completions",
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ Authorization: "Bearer test-key" }) })
    );

    fetchSpy.mockRestore();
  });

  it("identifies the caller's operation in the log call as aiOperation", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"results":[]}'));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await callDeepSeekChatJSON({ ...BASE_INPUT, operation: "deal_verifier", env: ENV });

    expect(logSpy).toHaveBeenCalledWith("[deepseek] call", expect.objectContaining({ aiOperation: "deal_verifier" }));

    fetchSpy.mockRestore();
    logSpy.mockRestore();
  });

  it("never leaks the API key into a log call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(okResponse('{"results":[]}'));
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    for (const call of logSpy.mock.calls) {
      expect(JSON.stringify(call)).not.toContain("test-key");
    }

    fetchSpy.mockRestore();
    logSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — envelope-shape failures (safe reason taxonomy)", () => {
  it("missing_choices when the envelope has no choices array", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(envelope({ usage: {} }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
    expect(result.reason).toBe("missing_choices");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });

  it("missing_choices when the choices array is empty", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(envelope({ choices: [] }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.reason).toBe("missing_choices");

    fetchSpy.mockRestore();
  });

  it("missing_message when choices[0] has no message field", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(envelope({ choices: [{ finish_reason: "stop" }] }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
    expect(result.reason).toBe("missing_message");

    fetchSpy.mockRestore();
  });

  it("invalid_json when the HTTP body itself isn't valid JSON", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json {{{", { status: 200 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
    expect(result.reason).toBe("invalid_json");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — empty_content: exactly one retry (the invalid_response incident)", () => {
  it("retries once on empty content, then succeeds", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(okResponse("", { finish_reason: "length" }))
      .mockResolvedValueOnce(okResponse('{"results":[]}'));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");
    expect(result.content).toBe('{"results":[]}');

    fetchSpy.mockRestore();
  });

  it("empty content twice fails gracefully with exactly 2 fetch calls (no retry storm)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => okResponse("", { finish_reason: "length" }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("invalid_response");
    expect(result.reason).toBe("empty_content");
    expect(result.finishReason).toBe("length");
    expect(result.contentLength).toBe(0);

    fetchSpy.mockRestore();
  });

  it("whitespace-only content is also treated as empty_content", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => okResponse("   "));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.reason).toBe("empty_content");

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — retryable transient failures (one retry max)", () => {
  it("retries once on timeout, then succeeds", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(abortError).mockResolvedValueOnce(okResponse('{"results":[]}'));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");

    fetchSpy.mockRestore();
  });

  it("timeout twice fails gracefully with reason 'timeout'", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("timeout");
    expect(result.reason).toBe("timeout");
    expect(fetchSpy).toHaveBeenCalledTimes(2);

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
    expect(result.reason).toBe("http_5xx");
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

describe("callDeepSeekChatJSON — 401 (no retry storm)", () => {
  it("maps 401 to http_error/http_401 with exactly one fetch call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("unauthorized", { status: 401 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.reason).toBe("http_401");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — 429 rate limit (no retry storm)", () => {
  it("maps 429 to rate_limited/http_429 with exactly one fetch call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("too many", { status: 429 }));

    const result = await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("rate_limited");
    expect(result.reason).toBe("http_429");
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    fetchSpy.mockRestore();
  });
});

describe("callDeepSeekChatJSON — retry is optional work on a metered (Workers Free) invocation", () => {
  async function withArmedMeter<T>(limit: number, reserve: number, fn: () => Promise<T>): Promise<T> {
    const { runWithRequestMeter } = await import("@/lib/observability/request-meter");

    return runWithRequestMeter(limit, async (meter) => {
      meter.arm();
      meter.setMandatoryReserve(reserve);

      return fn();
    });
  }

  it("does NOT retry a retryable failure when the retry would eat the mandatory reserve", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("boom", { status: 500 }));

    const result = await withArmedMeter(10, 10, () => callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV }));

    expect(result.status).toBe("http_error");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("still retries when the reserve stays intact", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("boom", { status: 500 }));

    await withArmedMeter(10, 2, () => callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV }));

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("outside a metered scope the retry behaviour is unchanged", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("boom", { status: 500 }));

    await callDeepSeekChatJSON({ ...BASE_INPUT, env: ENV });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});
