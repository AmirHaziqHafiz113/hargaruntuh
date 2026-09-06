import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchWithBoundedRedirects } from "./http";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockResponse(init: { status: number; location?: string; body?: string }): Response {
  const headers = new Headers();

  if (init.location) {
    headers.set("location", init.location);
  }

  return new Response(init.body ?? "", { status: init.status, headers });
}

describe("fetchWithBoundedRedirects", () => {
  it("rejects a non-https starting URL without making a request", async () => {
    const fetchSpy = vi.fn();

    vi.stubGlobal("fetch", fetchSpy);

    const result = await fetchWithBoundedRedirects("http://shopee.com.my/x");

    expect(result).toEqual({ ok: false, reason: "URL must use https", hops: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("follows a bounded number of redirects to a final 200 response", async () => {
    const fetchSpy = vi
      .fn()
      .mockResolvedValueOnce(mockResponse({ status: 302, location: "https://shopee.com.my/hop2?ref=xyz" }))
      .mockResolvedValueOnce(mockResponse({ status: 200, body: "<html>final</html>" }));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await fetchWithBoundedRedirects("https://shp.ee/abc");

    expect(result).toMatchObject({ ok: true, finalUrl: "https://shopee.com.my/hop2?ref=xyz", status: 200, html: "<html>final</html>" });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Safe hop trace: hostname/pathname/query-key NAMES only — never a query value.
    if (result.ok) {
      expect(result.hops).toEqual([
        { hostname: "shp.ee", pathname: "/abc", queryKeys: [] },
        { hostname: "shopee.com.my", pathname: "/hop2", queryKeys: ["ref"] },
      ]);
    }
  });

  it("fails once the redirect chain leaves https", async () => {
    const fetchSpy = vi.fn().mockResolvedValueOnce(mockResponse({ status: 302, location: "http://insecure.example.com/x" }));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await fetchWithBoundedRedirects("https://shp.ee/abc");

    expect(result).toMatchObject({ ok: false, reason: "Redirect chain left https" });
  });

  it("fails after exceeding the maximum redirect count", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(mockResponse({ status: 302, location: "https://shopee.com.my/loop" }));

    vi.stubGlobal("fetch", fetchSpy);

    const result = await fetchWithBoundedRedirects("https://shopee.com.my/start", { maxRedirects: 2 });

    expect(result.ok).toBe(false);
    expect(fetchSpy.mock.calls.length).toBeLessThanOrEqual(3);
  });
});
