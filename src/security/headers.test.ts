import { describe, expect, it } from "vitest";

import { applySecurityHeaders } from "./headers";

const EXPECTED_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  "x-frame-options": "DENY",
};

describe("applySecurityHeaders", () => {
  it("sets all four required headers on a plain 200 response", () => {
    const result = applySecurityHeaders(new Response("hello"));

    for (const [key, value] of Object.entries(EXPECTED_HEADERS)) {
      expect(result.headers.get(key)).toBe(value);
    }
  });

  it("preserves status code and statusText", () => {
    const original = new Response("not found", { status: 404, statusText: "Not Found" });
    const result = applySecurityHeaders(original);

    expect(result.status).toBe(404);
    expect(result.statusText).toBe("Not Found");
  });

  it("preserves a redirect's status and Location header", () => {
    const original = new Response(null, {
      status: 307,
      headers: { Location: "https://shopee.com.my/some-product" },
    });
    const result = applySecurityHeaders(original);

    expect(result.status).toBe(307);
    expect(result.headers.get("location")).toBe("https://shopee.com.my/some-product");
  });

  it("preserves every Set-Cookie header, not just the first", () => {
    const original = new Response("ok", {
      headers: [
        ["Set-Cookie", "session=abc; Path=/; HttpOnly"],
        ["Set-Cookie", "locale=en; Path=/"],
      ],
    });
    const result = applySecurityHeaders(original);

    expect(result.headers.getSetCookie()).toEqual(["session=abc; Path=/; HttpOnly", "locale=en; Path=/"]);
  });

  it("preserves existing Content-Type and Cache-Control headers", () => {
    const original = new Response("{}", {
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store, must-revalidate" },
    });
    const result = applySecurityHeaders(original);

    expect(result.headers.get("content-type")).toBe("application/json");
    expect(result.headers.get("cache-control")).toBe("no-store, must-revalidate");
  });

  it("preserves an arbitrary, unrelated existing header", () => {
    const original = new Response("ok", { headers: { "X-Custom-App-Header": "some-value" } });
    const result = applySecurityHeaders(original);

    expect(result.headers.get("x-custom-app-header")).toBe("some-value");
  });

  it("preserves the response body untouched", async () => {
    const original = new Response("exact body content");
    const result = applySecurityHeaders(original);

    await expect(result.text()).resolves.toBe("exact body content");
  });

  it("never consumes the original response's body — bodyUsed stays false on the input", () => {
    const original = new Response("hello");
    applySecurityHeaders(original);

    expect(original.bodyUsed).toBe(false);
  });

  it("produces no duplicate header values when applied twice (idempotent)", () => {
    const once = applySecurityHeaders(new Response("hello"));
    const twice = applySecurityHeaders(once);

    for (const key of Object.keys(EXPECTED_HEADERS)) {
      // getAll-equivalent: Headers has no getAll, but a duplicated header
      // would change the value when re-joined — instead assert the raw
      // header count via a fresh Headers built from the entries iterator.
      const values = [...twice.headers.entries()].filter(([entryKey]) => entryKey === key);

      expect(values).toHaveLength(1);
      expect(values[0][1]).toBe(EXPECTED_HEADERS[key]);
    }
  });

  it("overwrites a pre-existing conflicting value for one of the four headers, rather than appending a duplicate", () => {
    const original = new Response("ok", { headers: { "X-Frame-Options": "SAMEORIGIN" } });
    const result = applySecurityHeaders(original);

    expect(result.headers.get("x-frame-options")).toBe("DENY");
    expect([...result.headers.entries()].filter(([key]) => key === "x-frame-options")).toHaveLength(1);
  });

  it("works on a response with a null body (e.g. a HEAD-style or empty redirect response)", async () => {
    const original = new Response(null, { status: 204 });
    const result = applySecurityHeaders(original);

    expect(result.status).toBe(204);
  });
});
