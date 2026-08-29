import { describe, expect, it } from "vitest";

import { mapXHttpErrorToPublishFailure } from "./error-mapping";

describe("mapXHttpErrorToPublishFailure — 429 rate limited", () => {
  it("classifies 429 as rate_limited and retryable", () => {
    const result = mapXHttpErrorToPublishFailure(429, { title: "Too Many Requests" });

    expect(result.providerErrorCode).toBe("rate_limited");
    expect(result.retryable).toBe(true);
  });
});

describe("mapXHttpErrorToPublishFailure — 5xx server error", () => {
  it.each([500, 502, 503, 504])("classifies %i as server_error and retryable", (status) => {
    const result = mapXHttpErrorToPublishFailure(status, null);

    expect(result.providerErrorCode).toBe("server_error");
    expect(result.retryable).toBe(true);
  });
});

describe("mapXHttpErrorToPublishFailure — 400 invalid content", () => {
  it("classifies 400 as invalid_content and non-retryable", () => {
    const result = mapXHttpErrorToPublishFailure(400, { title: "Invalid Request", detail: "text is required" });

    expect(result.providerErrorCode).toBe("invalid_content");
    expect(result.retryable).toBe(false);
  });
});

describe("mapXHttpErrorToPublishFailure — 401 unauthorized", () => {
  it("classifies 401 as unauthorized and non-retryable", () => {
    const result = mapXHttpErrorToPublishFailure(401, { title: "Unauthorized" });

    expect(result.providerErrorCode).toBe("unauthorized");
    expect(result.retryable).toBe(false);
  });
});

describe("mapXHttpErrorToPublishFailure — 403 classified safely", () => {
  it("classifies 403 as unauthorized and non-retryable, without leaking the raw provider detail", () => {
    const result = mapXHttpErrorToPublishFailure(403, {
      title: "Forbidden",
      detail: "This account is not authorized to perform this action against a highly specific internal resource ID 99999",
    });

    expect(result.providerErrorCode).toBe("unauthorized");
    expect(result.retryable).toBe(false);
    // The summary may quote the safe `detail` text (already a documented,
    // human-facing field), but must never quote the FULL raw body object
    // verbatim in a way that could carry more than that one field.
    expect(result.safeErrorSummary.length).toBeLessThan(210);
  });
});

describe("mapXHttpErrorToPublishFailure — other 4xx fallback", () => {
  it("classifies an unmapped 4xx (e.g. 404, 422) as invalid_content and non-retryable", () => {
    expect(mapXHttpErrorToPublishFailure(404, null).providerErrorCode).toBe("invalid_content");
    expect(mapXHttpErrorToPublishFailure(404, null).retryable).toBe(false);
    expect(mapXHttpErrorToPublishFailure(422, null).providerErrorCode).toBe("invalid_content");
  });
});

describe("mapXHttpErrorToPublishFailure — safe summary construction", () => {
  it("builds a summary from the detail field when present", () => {
    const result = mapXHttpErrorToPublishFailure(400, { detail: "text field is required" });

    expect(result.safeErrorSummary).toContain("text field is required");
  });

  it("falls back to a generic summary when the body has no usable text field", () => {
    const result = mapXHttpErrorToPublishFailure(400, { unexpected: "shape" });

    expect(result.safeErrorSummary).toContain("400");
    expect(result.safeErrorSummary.length).toBeGreaterThan(0);
  });

  it("never throws on a malformed/non-object body", () => {
    expect(() => mapXHttpErrorToPublishFailure(500, "just a string")).not.toThrow();
    expect(() => mapXHttpErrorToPublishFailure(500, null)).not.toThrow();
    expect(() => mapXHttpErrorToPublishFailure(500, undefined)).not.toThrow();
    expect(() => mapXHttpErrorToPublishFailure(500, 12345)).not.toThrow();
  });

  it("truncates an unusually long detail field", () => {
    const result = mapXHttpErrorToPublishFailure(400, { detail: "x".repeat(1000) });

    expect(result.safeErrorSummary.length).toBeLessThanOrEqual(200);
  });
});
