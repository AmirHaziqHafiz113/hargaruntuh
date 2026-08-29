import { describe, expect, it } from "vitest";

import { getThreadsUserId, isThreadsPublisherConfigured } from "./config";

describe("isThreadsPublisherConfigured — config missing", () => {
  it("is false when both are unset", () => {
    expect(isThreadsPublisherConfigured({})).toBe(false);
  });

  it("is false when only THREADS_USER_ID is set", () => {
    expect(isThreadsPublisherConfigured({ THREADS_USER_ID: "12345" })).toBe(false);
  });

  it("is false when only THREADS_ACCESS_TOKEN is set", () => {
    expect(isThreadsPublisherConfigured({ THREADS_ACCESS_TOKEN: "token" })).toBe(false);
  });

  it("is false for blank/whitespace-only values", () => {
    expect(isThreadsPublisherConfigured({ THREADS_USER_ID: "  ", THREADS_ACCESS_TOKEN: "token" })).toBe(false);
  });
});

describe("isThreadsPublisherConfigured — config complete", () => {
  it("is true when both THREADS_USER_ID and THREADS_ACCESS_TOKEN are set", () => {
    expect(isThreadsPublisherConfigured({ THREADS_USER_ID: "12345", THREADS_ACCESS_TOKEN: "token" })).toBe(true);
  });

  it("does not depend on NODE_ENV", () => {
    expect(isThreadsPublisherConfigured({ NODE_ENV: "production" })).toBe(false);
  });

  it("is false today in this real environment — no credentials are configured anywhere in this codebase", () => {
    expect(isThreadsPublisherConfigured()).toBe(false);
  });
});

describe("getThreadsUserId", () => {
  it("returns null when unset", () => {
    expect(getThreadsUserId({})).toBeNull();
  });

  it("returns the trimmed user id when set", () => {
    expect(getThreadsUserId({ THREADS_USER_ID: "  12345  " })).toBe("12345");
  });
});
