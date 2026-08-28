import { afterEach, describe, expect, it, vi } from "vitest";

import {
  SYNTHETIC_CONVERSION_REPORT_RESPONSE,
  SYNTHETIC_CONVERSION_REPORT_RESPONSE_MALFORMED,
} from "../fixtures/conversion-report.synthetic";
import { queryConversionReport } from "./conversion-report";

const ENDPOINT = "https://example.invalid/graphql";
const HEADERS = { "x-test": "1" };
const VALID_INPUT = { fromDate: "2026-08-01T00:00:00.000Z", toDate: "2026-08-31T23:59:59.000Z" };

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as unknown as Response;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("queryConversionReport — successful mapping", () => {
  it("returns the records from a well-formed synthetic response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_CONVERSION_REPORT_RESPONSE)));

    const result = await queryConversionReport({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.records).toHaveLength(2);
      expect(result.data.records[0]).toMatchObject({
        conversionId: "synthetic-conv-001",
        itemId: "998877",
        validationStatus: "SYNTHETIC_VALID",
      });
    }
  });

  it("omits orderValue on a record where it wasn't actually provided, rather than inventing one", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_CONVERSION_REPORT_RESPONSE)));

    const result = await queryConversionReport({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.records[1].orderValue).toBeUndefined();
    }
  });
});

describe("queryConversionReport — malformed response", () => {
  it("rejects a response missing `records` as invalid_response", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse(200, SYNTHETIC_CONVERSION_REPORT_RESPONSE_MALFORMED)));

    const result = await queryConversionReport({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("invalid_response");
  });
});

describe("queryConversionReport — transport failure passthrough", () => {
  it("propagates a network failure from the transport layer unchanged", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connection reset");
      })
    );

    const result = await queryConversionReport({ endpoint: ENDPOINT }, HEADERS, VALID_INPUT);

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("network");
  });
});
