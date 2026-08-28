import { describe, expect, it } from "vitest";

import { TRUSTED_COUNTRY_HEADER_NAME } from "./config";
import { withTrustedCountryHeader } from "./cloudflare-request";

function requestWithHeaders(headers: Record<string, string>): Request {
  return new Request("https://cheapskit.com/", { headers });
}

describe("withTrustedCountryHeader", () => {
  it("sets the trusted header from a valid request.cf.country", () => {
    const result = withTrustedCountryHeader(requestWithHeaders({}), { country: "MY" });

    expect(result.headers.get(TRUSTED_COUNTRY_HEADER_NAME)).toBe("MY");
  });

  it("normalizes a lowercase country code to uppercase", () => {
    const result = withTrustedCountryHeader(requestWithHeaders({}), { country: "cn" });

    expect(result.headers.get(TRUSTED_COUNTRY_HEADER_NAME)).toBe("CN");
  });

  it("removes the header entirely for a malformed cf.country, rather than passing it through", () => {
    const result = withTrustedCountryHeader(requestWithHeaders({}), { country: "Malaysia" });

    expect(result.headers.has(TRUSTED_COUNTRY_HEADER_NAME)).toBe(false);
  });

  it("removes the header entirely when cf is undefined (e.g. local wrangler dev without full cf emulation)", () => {
    const result = withTrustedCountryHeader(requestWithHeaders({}), undefined);

    expect(result.headers.has(TRUSTED_COUNTRY_HEADER_NAME)).toBe(false);
  });

  it("removes the header entirely when cf.country is absent", () => {
    const result = withTrustedCountryHeader(requestWithHeaders({}), {});

    expect(result.headers.has(TRUSTED_COUNTRY_HEADER_NAME)).toBe(false);
  });

  it("SPOOFING: a client-supplied header is overwritten by real Cloudflare metadata, never trusted", () => {
    const spoofed = requestWithHeaders({ [TRUSTED_COUNTRY_HEADER_NAME]: "US" });

    const result = withTrustedCountryHeader(spoofed, { country: "MY" });

    expect(result.headers.get(TRUSTED_COUNTRY_HEADER_NAME)).toBe("MY");
  });

  it("SPOOFING: a client-supplied header is stripped (not merely left as-is) when Cloudflare metadata is unavailable", () => {
    const spoofed = requestWithHeaders({ [TRUSTED_COUNTRY_HEADER_NAME]: "US" });

    const result = withTrustedCountryHeader(spoofed, undefined);

    expect(result.headers.has(TRUSTED_COUNTRY_HEADER_NAME)).toBe(false);
    expect(result.headers.get(TRUSTED_COUNTRY_HEADER_NAME)).not.toBe("US");
  });

  it("SPOOFING: a client-supplied header is stripped even when Cloudflare's own country is itself malformed", () => {
    const spoofed = requestWithHeaders({ [TRUSTED_COUNTRY_HEADER_NAME]: "US" });

    const result = withTrustedCountryHeader(spoofed, { country: "XX1" });

    expect(result.headers.has(TRUSTED_COUNTRY_HEADER_NAME)).toBe(false);
  });

  it("preserves every other header and the request method/url unchanged", () => {
    const original = new Request("https://cheapskit.com/deals?x=1", {
      method: "GET",
      headers: { "x-other-header": "keep-me", "cf-ipcountry": "SG" },
    });

    const result = withTrustedCountryHeader(original, { country: "MY" });

    expect(result.url).toBe("https://cheapskit.com/deals?x=1");
    expect(result.method).toBe("GET");
    expect(result.headers.get("x-other-header")).toBe("keep-me");
    expect(result.headers.get("cf-ipcountry")).toBe("SG");
  });

  it("does not mutate the original request", () => {
    const original = requestWithHeaders({ [TRUSTED_COUNTRY_HEADER_NAME]: "US" });

    withTrustedCountryHeader(original, { country: "MY" });

    expect(original.headers.get(TRUSTED_COUNTRY_HEADER_NAME)).toBe("US");
  });
});
