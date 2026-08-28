import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SYNTHETIC_PRODUCT_LOOKUP_RESPONSE,
  SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_MALFORMED,
  SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND,
} from "../fixtures/product-lookup.synthetic";
import { lookupProduct } from "./product-lookup";

const ENDPOINT = "https://example.invalid/graphql";
const HEADERS = { "x-test": "1" };

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("lookupProduct — found", () => {
  it("returns the product node from a well-formed synthetic response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE)));

    const result = await lookupProduct({ endpoint: ENDPOINT }, HEADERS, { itemId: "998877", shopId: "112233" });

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data?.itemId).toBe("998877");
  });
});

describe("lookupProduct — not found", () => {
  it("returns ok:true with data:null rather than an error when Shopee has no such product", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND)));

    const result = await lookupProduct({ endpoint: ENDPOINT }, HEADERS, { itemId: "nonexistent", shopId: "112233" });

    expect(result).toEqual({ ok: true, data: null });
  });
});

describe("lookupProduct — malformed response", () => {
  it("rejects a node missing required fields as invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_MALFORMED)));

    const result = await lookupProduct({ endpoint: ENDPOINT }, HEADERS, { itemId: "998877", shopId: "112233" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });
});

describe("lookupProduct — transport failure passthrough", () => {
  it("propagates a timeout from the transport layer unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        });
      })
    );

    const result = await lookupProduct({ endpoint: ENDPOINT, timeoutMs: 5 }, HEADERS, { itemId: "998877", shopId: "112233" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("timeout");
  });
});
