import { afterEach, describe, expect, it, vi } from "vitest";

import { searchBraveWeb } from "./client";

afterEach(() => {
  vi.restoreAllMocks();
});

const BASE_INPUT = { query: "test query", country: "MY", searchLang: "en", count: 10, timeoutMs: 1000 };
const ENV = { BRAVE_SEARCH_API_KEY: "test-brave-key" };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

describe("searchBraveWeb — not configured", () => {
  // Test A: Brave missing key -> normal fallback, no crash.
  it("A: returns not_configured and never calls fetch when no API key is present", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const result = await searchBraveWeb({ ...BASE_INPUT, env: {} });

    expect(result.status).toBe("not_configured");
    expect(result.results).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("searchBraveWeb — request shape", () => {
  // Test C + D: country=MY, search_lang=en are always sent.
  it("C+D: sends country=MY and search_lang=en as query parameters", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ web: { results: [] } }));

    await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    const calledUrl = new URL(fetchSpy.mock.calls[0][0] as string);

    expect(calledUrl.searchParams.get("country")).toBe("MY");
    expect(calledUrl.searchParams.get("search_lang")).toBe("en");
    expect(calledUrl.searchParams.get("q")).toBe("test query");
  });

  it("sends the API key ONLY via the X-Subscription-Token header, never as a query parameter or in the body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ web: { results: [] } }));

    await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    const [calledUrl, init] = fetchSpy.mock.calls[0];
    const headers = (init as RequestInit).headers as Record<string, string>;

    expect(headers["X-Subscription-Token"]).toBe("test-brave-key");
    expect(new URL(calledUrl as string).search).not.toContain("test-brave-key");
    expect(init).not.toHaveProperty("body");
  });
});

describe("searchBraveWeb — success", () => {
  it("parses title/url/description from web.results, dropping malformed entries", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({
        web: {
          results: [
            { title: "Razer Barracuda X - Machines", url: "https://machines.com.my/razer-barracuda-x", description: "In stock" },
            { title: "Missing URL" },
            { url: "https://example.com/no-title" },
          ],
        },
      })
    );

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("ok");
    expect(result.results).toEqual([{ title: "Razer Barracuda X - Machines", url: "https://machines.com.my/razer-barracuda-x", description: "In stock" }]);
  });
});

describe("searchBraveWeb — failure handling", () => {
  it("classifies a timeout as status:timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error("abort"), { name: "AbortError" })), 5)));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV, timeoutMs: 1 });

    expect(result.status).toBe("timeout");
    expect(result.results).toEqual([]);
  });

  it("classifies 401/403 as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "unauthorized" }, 401));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(401);
  });

  // Test L: API 429 -> graceful fallback.
  it("L: classifies 429 as rate_limited without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "rate limited" }, 429));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("rate_limited");
    expect(result.results).toEqual([]);
  });

  // Test M: API 500 -> graceful fallback.
  it("M: classifies a 5xx as http_error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse({ error: "server error" }, 503));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("http_error");
    expect(result.httpStatus).toBe(503);
  });

  it("classifies an unparseable body as invalid_response", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not json", { status: 200 }));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("invalid_response");
  });

  it("classifies a network error without throwing", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("ECONNRESET"));

    const result = await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    expect(result.status).toBe("network_error");
    expect(result.results).toEqual([]);
  });
});

describe("searchBraveWeb — never logs the API key", () => {
  // Test N: API key never appears in logs/errors.
  it("N: console.log calls never contain the API key, on success or failure", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ web: { results: [{ title: "T", url: "https://a.my/p" }] } }));
    await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(jsonResponse({ error: "unauthorized" }, 401));
    await searchBraveWeb({ ...BASE_INPUT, env: ENV });

    const loggedText = logSpy.mock.calls.map((call) => JSON.stringify(call)).join("\n");

    expect(loggedText).not.toContain("test-brave-key");
  });
});
