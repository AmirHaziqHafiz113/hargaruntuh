import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE,
  SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE_MALFORMED,
} from "../fixtures/product-offer-query.synthetic";
import { queryProductOffers } from "./product-offer-query";

const ENDPOINT = "https://example.invalid/graphql";
const HEADERS = { "x-test": "1" };

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("queryProductOffers — successful mapping", () => {
  it("returns the nodes/pageInfo from a well-formed synthetic response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE)));

    const result = await queryProductOffers(
      { endpoint: ENDPOINT },
      HEADERS,
      { keyword: "earbuds" }
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.nodes).toHaveLength(2);
      expect(result.data.nodes[0].itemId).toBe("998877");
      expect(result.data.pageInfo).toEqual({ hasNextPage: false, nextCursor: null });
    }
  });

  it("sends the discovery input as GraphQL variables", async () => {
    let capturedBody: string | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = init?.body as string;
        return jsonResponse(200, SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE);
      })
    );

    await queryProductOffers({ endpoint: ENDPOINT }, HEADERS, { keyword: "earbuds", limit: 20 });

    const parsed = JSON.parse(capturedBody ?? "{}");
    expect(parsed.variables.input).toEqual({ keyword: "earbuds", limit: 20 });
    expect(parsed.operationName).toBe("ProductOfferQuery");
  });
});

describe("queryProductOffers — malformed response", () => {
  it("rejects a response missing `nodes` as invalid_response rather than crashing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE_MALFORMED)));

    const result = await queryProductOffers({ endpoint: ENDPOINT }, HEADERS, {});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });
});

describe("queryProductOffers — transport failure passthrough", () => {
  it("propagates an HTTP failure from the transport layer unchanged", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(500, {})));

    const result = await queryProductOffers({ endpoint: ENDPOINT }, HEADERS, {});

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("http_error");
  });

  it("propagates a GraphQL-level error from the transport layer unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(200, { errors: [{ message: "Invalid keyword" }] }))
    );

    const result = await queryProductOffers({ endpoint: ENDPOINT }, HEADERS, { keyword: "" });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("graphql_errors");
  });
});
