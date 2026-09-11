import { afterEach, describe, expect, it, vi } from "vitest";

import type { FetchBudget } from "./fetch";
import { createSingleFetchBudget, safeFetchText, spend } from "./fetch";

afterEach(() => {
  vi.unstubAllGlobals();
});

function baseOptions(overrides: Partial<Parameters<typeof safeFetchText>[0]> = {}): Parameters<typeof safeFetchText>[0] {
  return {
    url: "https://www.example.com/sitemap.xml",
    scopeHostname: "www.example.com",
    acceptedContentTypes: ["text/xml", "text/html"],
    budget: { remaining: 10 },
    timeoutMs: 5_000,
    maxRedirects: 3,
    maxResponseBytes: 1_000_000,
    ...overrides,
  };
}

function textResponse(status: number, body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { "content-type": "text/xml", ...headers } });
}

function streamResponse(status: number, chunks: string[], headers: Record<string, string> = {}): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(new TextEncoder().encode(chunk));
      }
      controller.close();
    },
  });

  return new Response(stream, { status, headers: { "content-type": "text/xml", ...headers } });
}

describe("spend", () => {
  it("decrements remaining and returns true while budget is available", () => {
    const budget: FetchBudget = { remaining: 2 };

    expect(spend(budget)).toBe(true);
    expect(budget.remaining).toBe(1);
    expect(spend(budget)).toBe(true);
    expect(budget.remaining).toBe(0);
  });

  it("returns false without going negative once exhausted", () => {
    const budget: FetchBudget = { remaining: 0 };

    expect(spend(budget)).toBe(false);
    expect(budget.remaining).toBe(0);
  });
});

describe("safeFetchText", () => {
  it("returns the body text and content-type on success", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(200, "<urlset></urlset>")));

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: true, url: "https://www.example.com/sitemap.xml", contentType: "text/xml", text: "<urlset></urlset>" });
  });

  it("refuses to fetch once the budget is exhausted", async () => {
    const fetchSpy = vi.fn(async () => textResponse(200, "ok"));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await safeFetchText(baseOptions({ budget: { remaining: 0 } }));

    expect(result).toEqual({ ok: false, reason: "budget_exhausted" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects an out-of-scope initial URL without fetching", async () => {
    const fetchSpy = vi.fn(async () => textResponse(200, "ok"));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await safeFetchText(baseOptions({ url: "https://other-domain.example/sitemap.xml" }));

    expect(result).toEqual({ ok: false, reason: "out_of_scope" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a malformed URL", async () => {
    const result = await safeFetchText(baseOptions({ url: "not a url", scopeHostname: null }));

    expect(result).toEqual({ ok: false, reason: "invalid_url" });
  });

  it("classifies an aborted request as a timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      })
    );

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "timeout" });
  });

  it("classifies any other thrown error as a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNRESET");
      })
    );

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "network_error" });
  });

  it("classifies a non-2xx/3xx response as an http_error with the status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(404, "not found")));

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "http_error", httpStatus: 404 });
  });

  it("rejects a response whose content-type is not in the accepted list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(200, "<html></html>", { "content-type": "application/pdf" })));

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "unsupported_content_type" });
  });

  it("follows a same-scope redirect and returns the final response", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: "https://www.example.com/sitemap-final.xml" } })
      )
      .mockResolvedValueOnce(textResponse(200, "<urlset></urlset>"));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({
      ok: true,
      url: "https://www.example.com/sitemap-final.xml",
      contentType: "text/xml",
      text: "<urlset></urlset>",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("refuses to follow a redirect that leaves the configured scope", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://evil.example/steal" } }))
    );

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "redirect_out_of_scope" });
  });

  it("fails with too_many_redirects once the redirect budget is exceeded", async () => {
    const fetchSpy = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://www.example.com/next" } }));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await safeFetchText(baseOptions({ maxRedirects: 2 }));

    expect(result).toEqual({ ok: false, reason: "too_many_redirects" });
    // Initial request + 2 allowed redirect follows = 3 calls, the 3rd of
    // which is still a redirect and gets refused rather than followed again.
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("fails with redirect_missing_location for a 3xx with no Location header", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 302 })));

    const result = await safeFetchText(baseOptions());

    expect(result).toEqual({ ok: false, reason: "redirect_missing_location" });
  });

  describe("createSingleFetchBudget — production bug fix (section 5): a single logical fetch needs one unit PER HOP, not one flat unit", () => {
    it("reproduces the exact production bug: a hardcoded { remaining: 1 } budget fails a URL with just ONE redirect, even though maxRedirects was never exceeded", async () => {
      const fetchSpy = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://www.example.com/final" } }))
        .mockResolvedValueOnce(textResponse(200, "<urlset></urlset>"));

      vi.stubGlobal("fetch", fetchSpy);

      const result = await safeFetchText(baseOptions({ budget: { remaining: 1 } }));

      expect(result).toEqual({ ok: false, reason: "budget_exhausted" });
      // Only the first hop was even attempted — the bug refuses hop 1
      // before ever calling fetch() for the redirect target, which is
      // exactly what a real admin saw as "Couldn't fetch that page:
      // budget exhausted" for a page that loads fine in a browser.
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it("the fix: createSingleFetchBudget(maxRedirects) succeeds for a URL with exactly one redirect", async () => {
      const fetchSpy = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://www.example.com/final" } }))
        .mockResolvedValueOnce(textResponse(200, "<urlset></urlset>"));

      vi.stubGlobal("fetch", fetchSpy);

      const result = await safeFetchText(baseOptions({ budget: createSingleFetchBudget(3), maxRedirects: 3 }));

      expect(result).toEqual({
        ok: true,
        url: "https://www.example.com/final",
        contentType: "text/xml",
        text: "<urlset></urlset>",
      });
    });

    it("still bounded — createSingleFetchBudget never grants more than maxRedirects + 1 units", () => {
      expect(createSingleFetchBudget(3)).toEqual({ remaining: 4 });
      expect(createSingleFetchBudget(0)).toEqual({ remaining: 1 });
    });

    it("even the fixed budget still refuses a chain LONGER than maxRedirects (never unlimited)", async () => {
      const fetchSpy = vi.fn(async () => new Response(null, { status: 302, headers: { location: "https://www.example.com/next" } }));

      vi.stubGlobal("fetch", fetchSpy);

      const result = await safeFetchText(baseOptions({ budget: createSingleFetchBudget(2), maxRedirects: 2 }));

      expect(result).toEqual({ ok: false, reason: "too_many_redirects" });
    });
  });

  it("rejects a response declaring a Content-Length above the byte cap without reading the body", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => textResponse(200, "small body", { "content-length": "999999" })));

    const result = await safeFetchText(baseOptions({ maxResponseBytes: 1000 }));

    expect(result).toEqual({ ok: false, reason: "response_too_large" });
  });

  it("aborts mid-stream once a body with no Content-Length exceeds the byte cap", async () => {
    const bigChunk = "x".repeat(2000);

    vi.stubGlobal("fetch", vi.fn(async () => streamResponse(200, [bigChunk, bigChunk])));

    const result = await safeFetchText(baseOptions({ maxResponseBytes: 1000 }));

    expect(result).toEqual({ ok: false, reason: "response_too_large" });
  });

  it("accepts a streamed body within the byte cap", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => streamResponse(200, ["<urlset>", "</urlset>"])));

    const result = await safeFetchText(baseOptions({ maxResponseBytes: 1000 }));

    expect(result).toEqual({ ok: true, url: "https://www.example.com/sitemap.xml", contentType: "text/xml", text: "<urlset></urlset>" });
  });

  it("never sends cookies or an Authorization header", async () => {
    const fetchSpy = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.credentials).toBe("omit");
      expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
      expect((init.headers as Record<string, string>).Cookie).toBeUndefined();

      return textResponse(200, "ok");
    });

    vi.stubGlobal("fetch", fetchSpy);

    await safeFetchText(baseOptions());

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
