import { describe, expect, it } from "vitest";

import { publishFailure, publishSuccess } from "@/social/publisher";

import { classifyPublishErrorRetryable, computeBackoffDelayMs, decideRetry } from "./retry-policy";
import { PUBLISH_RETRY_CONFIG } from "./config";

describe("classifyPublishErrorRetryable", () => {
  it.each(["timeout", "network_error", "rate_limited", "server_error"] as const)("classifies %s as retryable", (code) => {
    expect(classifyPublishErrorRetryable(code)).toBe(true);
  });

  it.each(["invalid_content", "unauthorized", "account_revoked", "unsupported_platform", "unavailable"] as const)(
    "classifies %s as non-retryable",
    (code) => {
      expect(classifyPublishErrorRetryable(code)).toBe(false);
    }
  );
});

describe("computeBackoffDelayMs — capped exponential", () => {
  it("returns baseDelayMs for the first failed attempt", () => {
    expect(computeBackoffDelayMs(1, PUBLISH_RETRY_CONFIG)).toBe(PUBLISH_RETRY_CONFIG.baseDelayMs);
  });

  it("doubles for each subsequent attempt", () => {
    expect(computeBackoffDelayMs(2, PUBLISH_RETRY_CONFIG)).toBe(PUBLISH_RETRY_CONFIG.baseDelayMs * 2);
    expect(computeBackoffDelayMs(3, PUBLISH_RETRY_CONFIG)).toBe(PUBLISH_RETRY_CONFIG.baseDelayMs * 4);
  });

  it("never exceeds maxDelayMs even for a very high attempt count", () => {
    expect(computeBackoffDelayMs(50, PUBLISH_RETRY_CONFIG)).toBe(PUBLISH_RETRY_CONFIG.maxDelayMs);
  });

  it("treats attemptCount <= 0 the same as attempt 1 (defensive floor)", () => {
    expect(computeBackoffDelayMs(0, PUBLISH_RETRY_CONFIG)).toBe(PUBLISH_RETRY_CONFIG.baseDelayMs);
  });
});

describe("decideRetry — attempt cap", () => {
  const NOW = new Date("2026-08-29T12:00:00.000Z");
  const retryableFailure = publishFailure({ retryable: true, providerErrorCode: "timeout", safeErrorSummary: "timed out" });

  it("schedules a retry with a future nextAttemptAt when attempts remain", () => {
    const decision = decideRetry(retryableFailure, 1, NOW, PUBLISH_RETRY_CONFIG);

    expect(decision.shouldRetry).toBe(true);
    expect(decision.nextAttemptAt).toBe(new Date(NOW.getTime() + PUBLISH_RETRY_CONFIG.baseDelayMs).toISOString());
  });

  it("stops retrying once attemptCount reaches maxAttempts", () => {
    const decision = decideRetry(retryableFailure, PUBLISH_RETRY_CONFIG.maxAttempts, NOW, PUBLISH_RETRY_CONFIG);

    expect(decision).toEqual({ shouldRetry: false, nextAttemptAt: null });
  });

  it("stops retrying once attemptCount exceeds maxAttempts", () => {
    const decision = decideRetry(retryableFailure, PUBLISH_RETRY_CONFIG.maxAttempts + 1, NOW, PUBLISH_RETRY_CONFIG);

    expect(decision).toEqual({ shouldRetry: false, nextAttemptAt: null });
  });
});

describe("decideRetry — non-retryable failure", () => {
  it("never schedules a retry for a non-retryable failure, regardless of attempt count", () => {
    const nonRetryable = publishFailure({ retryable: false, providerErrorCode: "unauthorized", safeErrorSummary: "nope" });

    expect(decideRetry(nonRetryable, 1)).toEqual({ shouldRetry: false, nextAttemptAt: null });
  });
});

describe("decideRetry — success", () => {
  it("never schedules a retry for a successful result", () => {
    expect(decideRetry(publishSuccess({ externalPostId: "ext-1" }), 1)).toEqual({
      shouldRetry: false,
      nextAttemptAt: null,
    });
  });
});
