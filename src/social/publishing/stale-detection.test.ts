import { describe, expect, it } from "vitest";

import { STALE_PUBLISHING_THRESHOLD_MINUTES } from "./config";
import { isStalePublishing } from "./stale-detection";

const NOW = new Date("2026-08-29T12:00:00.000Z");

describe("isStalePublishing", () => {
  it("is false for a fresh publishing claim", () => {
    const startedAt = new Date(NOW.getTime() - 60 * 1000).toISOString();

    expect(isStalePublishing({ status: "publishing", publishingStartedAt: startedAt }, NOW)).toBe(false);
  });

  it("is true once publishingStartedAt is older than the threshold", () => {
    const startedAt = new Date(NOW.getTime() - (STALE_PUBLISHING_THRESHOLD_MINUTES + 1) * 60 * 1000).toISOString();

    expect(isStalePublishing({ status: "publishing", publishingStartedAt: startedAt }, NOW)).toBe(true);
  });

  it("is false exactly at the threshold boundary (strictly greater-than only)", () => {
    const startedAt = new Date(NOW.getTime() - STALE_PUBLISHING_THRESHOLD_MINUTES * 60 * 1000).toISOString();

    expect(isStalePublishing({ status: "publishing", publishingStartedAt: startedAt }, NOW)).toBe(false);
  });

  it("is false when publishingStartedAt is null, even if status is publishing", () => {
    expect(isStalePublishing({ status: "publishing", publishingStartedAt: null }, NOW)).toBe(false);
  });

  it.each(["draft", "pending_review", "approved", "scheduled", "published", "rejected", "cancelled", "failed"] as const)(
    "is never stale for status=%s, no matter how old",
    (status) => {
      const veryOld = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();

      expect(isStalePublishing({ status, publishingStartedAt: veryOld }, NOW)).toBe(false);
    }
  );
});
