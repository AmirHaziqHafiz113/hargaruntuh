import { describe, expect, it, vi } from "vitest";

import { fetchWithTimeout, parseJsonSafely, truncateForSummary } from "./fetch-with-timeout";

describe("fetchWithTimeout — success", () => {
  it("returns kind:'response' with the fetch Response on success", async () => {
    const fakeResponse = new Response("ok", { status: 200 });
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(fakeResponse);

    const result = await fetchWithTimeout("https://example.com", {}, 5000);

    expect(result).toEqual({ kind: "response", response: fakeResponse });

    fetchSpy.mockRestore();
  });

  it("passes the request init through to fetch, plus an abort signal", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));

    await fetchWithTimeout("https://example.com", { method: "POST", headers: { "x-test": "1" } }, 5000);

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://example.com",
      expect.objectContaining({ method: "POST", headers: { "x-test": "1" }, signal: expect.any(AbortSignal) })
    );

    fetchSpy.mockRestore();
  });
});

describe("fetchWithTimeout — timeout", () => {
  it("returns kind:'timeout' when fetch rejects with an AbortError", async () => {
    const abortError = new Error("aborted");
    abortError.name = "AbortError";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(abortError);

    const result = await fetchWithTimeout("https://example.com", {}, 5000);

    expect(result).toEqual({ kind: "timeout" });

    fetchSpy.mockRestore();
  });
});

describe("fetchWithTimeout — network error", () => {
  it("returns kind:'network_error' for any other rejection", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await fetchWithTimeout("https://example.com", {}, 5000);

    expect(result).toEqual({ kind: "network_error" });

    fetchSpy.mockRestore();
  });

  it("returns kind:'network_error' for a non-Error rejection", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue("plain string failure");

    const result = await fetchWithTimeout("https://example.com", {}, 5000);

    expect(result).toEqual({ kind: "network_error" });

    fetchSpy.mockRestore();
  });
});

describe("parseJsonSafely", () => {
  it("returns the parsed JSON on success", async () => {
    const response = new Response(JSON.stringify({ a: 1 }));

    await expect(parseJsonSafely(response)).resolves.toEqual({ a: 1 });
  });

  it("returns null (never throws) for malformed JSON", async () => {
    const response = new Response("not json at all {{{");

    await expect(parseJsonSafely(response)).resolves.toBeNull();
  });

  it("returns null for an empty body", async () => {
    const response = new Response("");

    await expect(parseJsonSafely(response)).resolves.toBeNull();
  });
});

describe("truncateForSummary", () => {
  it("returns short strings unchanged", () => {
    expect(truncateForSummary("short")).toBe("short");
  });

  it("truncates a long string with an ellipsis", () => {
    const long = "a".repeat(500);
    const result = truncateForSummary(long, 200);

    expect(result.length).toBe(200);
    expect(result.endsWith("…")).toBe(true);
  });
});
