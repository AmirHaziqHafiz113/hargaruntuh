import { describe, expect, it } from "vitest";

import { isSocialPostDueForPublish, type DueSocialPostSnapshot } from "./claim-policy";

const NOW = new Date("2026-08-29T12:00:00.000Z");

function snapshot(overrides: Partial<DueSocialPostSnapshot> = {}): DueSocialPostSnapshot {
  return {
    status: "scheduled",
    scheduledAt: "2026-08-29T11:00:00.000Z",
    publishNextAttemptAt: null,
    ...overrides,
  };
}

describe("isSocialPostDueForPublish — due scheduled post", () => {
  it("is due when scheduled and scheduledAt is in the past", () => {
    expect(isSocialPostDueForPublish(snapshot(), NOW)).toBe(true);
  });

  it("is due when scheduledAt is exactly now", () => {
    expect(isSocialPostDueForPublish(snapshot({ scheduledAt: NOW.toISOString() }), NOW)).toBe(true);
  });
});

describe("isSocialPostDueForPublish — future post not claimed", () => {
  it("is not due when scheduledAt is in the future", () => {
    const future = new Date(NOW.getTime() + 60 * 60 * 1000).toISOString();

    expect(isSocialPostDueForPublish(snapshot({ scheduledAt: future }), NOW)).toBe(false);
  });

  it("is not due when scheduled but scheduledAt is null", () => {
    expect(isSocialPostDueForPublish(snapshot({ scheduledAt: null }), NOW)).toBe(false);
  });
});

describe("isSocialPostDueForPublish — published/publishing posts never claimed", () => {
  it.each(["published", "publishing"] as const)("is never due for status=%s, regardless of timestamps", (status) => {
    expect(
      isSocialPostDueForPublish(snapshot({ status, scheduledAt: "2020-01-01T00:00:00.000Z" }), NOW)
    ).toBe(false);
  });
});

describe("isSocialPostDueForPublish — every other status is never due", () => {
  it.each(["draft", "pending_review", "approved", "rejected", "cancelled"] as const)(
    "is never due for status=%s",
    (status) => {
      expect(isSocialPostDueForPublish(snapshot({ status, scheduledAt: "2020-01-01T00:00:00.000Z" }), NOW)).toBe(
        false
      );
    }
  );
});

describe("isSocialPostDueForPublish — retry-due failed post", () => {
  it("is due when failed and publishNextAttemptAt is in the past", () => {
    const input = snapshot({ status: "failed", scheduledAt: null, publishNextAttemptAt: "2026-08-29T11:00:00.000Z" });

    expect(isSocialPostDueForPublish(input, NOW)).toBe(true);
  });

  it("is not due when failed and publishNextAttemptAt is in the future", () => {
    const future = new Date(NOW.getTime() + 60 * 60 * 1000).toISOString();
    const input = snapshot({ status: "failed", scheduledAt: null, publishNextAttemptAt: future });

    expect(isSocialPostDueForPublish(input, NOW)).toBe(false);
  });

  it("is not due when failed and publishNextAttemptAt is null (non-retryable or attempt cap reached)", () => {
    const input = snapshot({ status: "failed", scheduledAt: null, publishNextAttemptAt: null });

    expect(isSocialPostDueForPublish(input, NOW)).toBe(false);
  });
});
