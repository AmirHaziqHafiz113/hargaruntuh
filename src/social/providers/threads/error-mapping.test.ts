import { describe, expect, it } from "vitest";

import { mapThreadsHttpErrorToPublishFailure } from "./error-mapping";

describe("mapThreadsHttpErrorToPublishFailure — 429 rate limited", () => {
  it("classifies 429 as rate_limited and retryable", () => {
    const result = mapThreadsHttpErrorToPublishFailure(429, { error: { message: "Too many requests", code: 32 } });

    expect(result.providerErrorCode).toBe("rate_limited");
    expect(result.retryable).toBe(true);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — Graph API throttling codes override HTTP status", () => {
  it.each([4, 17, 341])("classifies error.code=%i as rate_limited/retryable even on a 400 status", (code) => {
    const result = mapThreadsHttpErrorToPublishFailure(400, { error: { message: "Throttled", code } });

    expect(result.providerErrorCode).toBe("rate_limited");
    expect(result.retryable).toBe(true);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — Graph API token-expired code", () => {
  it("classifies error.code=190 as unauthorized/non-retryable even on a 400 status", () => {
    const result = mapThreadsHttpErrorToPublishFailure(400, { error: { message: "Token expired", code: 190 } });

    expect(result.providerErrorCode).toBe("unauthorized");
    expect(result.retryable).toBe(false);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — 5xx server error", () => {
  it.each([500, 502, 503])("classifies %i as server_error and retryable", (status) => {
    expect(mapThreadsHttpErrorToPublishFailure(status, null).providerErrorCode).toBe("server_error");
    expect(mapThreadsHttpErrorToPublishFailure(status, null).retryable).toBe(true);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — 400 invalid content", () => {
  it("classifies a generic 400 (no special error code) as invalid_content and non-retryable", () => {
    const result = mapThreadsHttpErrorToPublishFailure(400, { error: { message: "Invalid parameter", code: 100 } });

    expect(result.providerErrorCode).toBe("invalid_content");
    expect(result.retryable).toBe(false);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — 401 unauthorized", () => {
  it("classifies 401 as unauthorized and non-retryable", () => {
    const result = mapThreadsHttpErrorToPublishFailure(401, null);

    expect(result.providerErrorCode).toBe("unauthorized");
    expect(result.retryable).toBe(false);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — 403 classified safely", () => {
  it("classifies 403 as unauthorized and non-retryable without leaking raw provider detail", () => {
    const result = mapThreadsHttpErrorToPublishFailure(403, {
      error: { message: "This app does not have permission for a highly specific internal reason", code: 200 },
    });

    expect(result.providerErrorCode).toBe("unauthorized");
    expect(result.retryable).toBe(false);
    expect(result.safeErrorSummary.length).toBeLessThan(210);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — other 4xx fallback", () => {
  it("classifies an unmapped 4xx as invalid_content and non-retryable", () => {
    expect(mapThreadsHttpErrorToPublishFailure(404, null).providerErrorCode).toBe("invalid_content");
    expect(mapThreadsHttpErrorToPublishFailure(404, null).retryable).toBe(false);
  });
});

describe("mapThreadsHttpErrorToPublishFailure — malformed body handling", () => {
  it("never throws on a malformed/non-object body", () => {
    expect(() => mapThreadsHttpErrorToPublishFailure(500, "a string")).not.toThrow();
    expect(() => mapThreadsHttpErrorToPublishFailure(500, null)).not.toThrow();
    expect(() => mapThreadsHttpErrorToPublishFailure(500, undefined)).not.toThrow();
    expect(() => mapThreadsHttpErrorToPublishFailure(500, { error: "not an object" })).not.toThrow();
  });

  it("truncates an unusually long error message", () => {
    const result = mapThreadsHttpErrorToPublishFailure(400, { error: { message: "x".repeat(1000), code: 100 } });

    expect(result.safeErrorSummary.length).toBeLessThanOrEqual(200);
  });

  it("falls back to a generic summary when the body has no usable error object", () => {
    const result = mapThreadsHttpErrorToPublishFailure(500, { unexpected: "shape" });

    expect(result.safeErrorSummary).toContain("500");
  });
});
