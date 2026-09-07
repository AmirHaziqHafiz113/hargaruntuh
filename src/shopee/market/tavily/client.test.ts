import { afterEach, describe, expect, it, vi } from "vitest";

import { searchTavilyWeb } from "./client";

afterEach(() => {
  vi.restoreAllMocks();
});

const BASE_INPUT = { query: "test query", country: "malaysia", maxResults: 10, timeoutMs: 1000 };
const ENV = { TAVILY_API_KEY: "test-tavily-key" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("searchTavilyWeb — not configured", () => {
  // Test A: no TAVILY_API_KEY -> zero HTTP requests, no crash.
  it("A: returns not_configured and never calls fetch when no API key is present", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: {} });

    expect(result.status).toBe("not_configured");
    expect(result.results).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("searchTavilyWeb — request shape", () => {
  // Test B: POST /search.
  it("B: sends a POST request to https://api.tavily.com/search by default", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const [url, init] = fetchSpy.mock.calls[0];

    expect(url).toBe("https://api.tavily.com/search");
    expect((init as RequestInit).method).toBe("POST");
  });

  // Test C: Authorization Bearer header used.
  it("C: sends the API key ONLY via the Authorization Bearer header, never in the body or as a query param", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const [url, init] = fetchSpy.mock.calls[0];
    const headers = (init as RequestInit).headers as Record<string, string>;
    const body = JSON.parse((init as RequestInit).body as string);

    expect(headers.Authorization).toBe("Bearer test-tavily-key");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(url as string).not.toContain("test-tavily-key");
    expect(JSON.stringify(body)).not.toContain("test-tavily-key");
  });

  // Test D: search_depth=basic.
  it("D: requests search_depth=basic — the cheapest supported mode", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);

    expect(body.search_depth).toBe("basic");
    expect(body.topic).toBe("general");
  });

  // Test E: max_results <= 10.
  it("E: sends max_results at the caller-supplied value, never exceeding 10 in normal use", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, maxResults: 10, env: ENV });

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);

    expect(body.max_results).toBe(10);
    expect(body.max_results).toBeLessThanOrEqual(10);
  });

  // Test F: include_answer=false.
  it("F: requests include_answer=false — no generated answer needed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);

    expect(body.include_answer).toBe(false);
  });

  // Test G: include_raw_content=false.
  it("G: requests include_raw_content=false and include_images=false — no page content, no images needed", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const body = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);

    expect(body.include_raw_content).toBe(false);
    expect(body.include_images).toBe(false);
  });

  it("includes the optional country boost parameter when supplied, and omits it when null", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ results: [] }));

    await searchTavilyWeb({ ...BASE_INPUT, country: "malaysia", env: ENV });
    const withCountry = JSON.parse((fetchSpy.mock.calls[0][1] as RequestInit).body as string);
    expect(withCountry.country).toBe("malaysia");

    await searchTavilyWeb({ ...BASE_INPUT, country: null, env: ENV });
    const withoutCountry = JSON.parse((fetchSpy.mock.calls[1][1] as RequestInit).body as string);
    expect(withoutCountry.country).toBeUndefined();
  });
});

describe("searchTavilyWeb — success", () => {
  it("parses title/url/content from results, dropping malformed entries", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        results: [
          { title: "Razer Barracuda X - Machines", url: "https://machines.com.my/razer-barracuda-x", content: "In stock, RM319", score: 0.9 },
          { title: "Missing URL" },
          { url: "https://example.com/no-title" },
        ],
      })
    );

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("ok");
    expect(result.results).toEqual([{ title: "Razer Barracuda X - Machines", url: "https://machines.com.my/razer-barracuda-x", content: "In stock, RM319" }]);
  });
});

describe("searchTavilyWeb — failure handling", () => {
  it("classifies a timeout as status:timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("abort"), { name: "AbortError" })), 5))
    );

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV, timeoutMs: 1 });

    expect(result.status).toBe("timeout");
    expect(result.results).toEqual([]);
  });

  it("classifies 401 as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "unauthorized" }, 401));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(401);
  });

  it("classifies 400 (invalid parameters) as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "invalid parameters" }, 400));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(400);
  });

  // Test S: 429 gracefully handled.
  it("S: classifies 429 as rate_limited without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "rate limit exceeded" }, 429));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("rate_limited");
    expect(result.results).toEqual([]);
  });

  // Test T: 432 (Tavily's own plan-limit-exceeded code) gracefully handled.
  it("T: classifies 432 (plan limit exceeded) as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "plan limit exceeded" }, 432));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(432);
  });

  it("classifies 433 (PayGo limit exceeded) as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "paygo limit exceeded" }, 433));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(433);
  });

  // Test U: 5xx gracefully handled.
  it("U: classifies a 5xx as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "server error" }, 503));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(503);
  });

  // Test V: timeout gracefully handled — see the earlier "classifies a timeout" test above too.
  it("V: classifies a network error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNRESET"));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("network_error");
    expect(result.results).toEqual([]);
  });

  it("classifies an unparseable body as invalid_response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json", { status: 200 }));

    const result = await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
  });
});

describe("searchTavilyWeb — never logs the API key", () => {
  // Test W: API key never appears in logs/errors.
  it("W: console.log calls never contain the API key, on success or failure", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ results: [{ title: "T", url: "https://a.my/p", content: "c" }] }));
    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401));
    await searchTavilyWeb({ ...BASE_INPUT, env: ENV });

    const loggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join("\n");

    expect(loggedText).not.toContain("test-tavily-key");
  });

  it("never logs the query text or result content — only status/httpStatus/latency/resultCount", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ results: [{ title: "Sensitive Title", url: "https://a.my/p", content: "Sensitive snippet content" }] })
    );

    await searchTavilyWeb({ ...BASE_INPUT, query: "a very specific sensitive query", env: ENV });

    const loggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join("\n");

    expect(loggedText).not.toContain("Sensitive Title");
    expect(loggedText).not.toContain("Sensitive snippet content");
    expect(loggedText).not.toContain("a very specific sensitive query");
  });
});
