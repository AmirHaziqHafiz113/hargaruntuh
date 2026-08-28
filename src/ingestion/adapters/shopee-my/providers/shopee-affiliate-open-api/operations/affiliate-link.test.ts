import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE,
  SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE_MALFORMED,
} from "../fixtures/affiliate-link.synthetic";
import { generateAffiliateLink } from "./affiliate-link";

const ENDPOINT = "https://example.invalid/graphql";
const HEADERS = { "x-test": "1" };
const VALID_INPUT = { productUrl: "https://shopee.com.my/some-product-i.112233.998877" };

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("generateAffiliateLink — input validation", () => {
  it("rejects a blank productUrl without ever calling fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await generateAffiliateLink({ endpoint: ENDPOINT }, HEADERS, { productUrl: "" });

    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a non-http(s) productUrl without calling fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await generateAffiliateLink({ endpoint: ENDPOINT }, HEADERS, { productUrl: "not-a-url" });

    expect(result.ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("generateAffiliateLink — successful mapping", () => {
  it("returns the shortLink from a well-formed synthetic response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE)));

    const result = await generateAffiliateLink({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result).toEqual({ ok: true, data: { shortLink: "https://s.example.invalid/synthetic-short-link-xyz" } });
  });
});

describe("generateAffiliateLink — malformed response", () => {
  it("rejects a response missing `shortLink` as invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE_MALFORMED)));

    const result = await generateAffiliateLink({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });
});

describe("generateAffiliateLink — transport failure passthrough", () => {
  it("propagates a rate-limit response from the transport layer unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(429, {})));

    const result = await generateAffiliateLink({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("rate_limited");
      expect(result.error.retryable).toBe(true);
    }
  });
});
