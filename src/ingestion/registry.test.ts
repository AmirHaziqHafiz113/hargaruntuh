import { afterEach, describe, expect, it, vi } from "vitest";

import { getRegisteredSource, getSourceRunnability, getSourceSchedulingCapability } from "./registry";
import { LOCAL_FIXTURE_SOURCE_SLUG } from "./adapters/local-fixture-adapter";
import { SHOPEE_MY_SOURCE_SLUG } from "./adapters/shopee-my";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;
const ORIGINAL_APIFY_API_TOKEN = process.env.APIFY_API_TOKEN;

afterEach(() => {
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
  vi.stubEnv("APIFY_API_TOKEN", ORIGINAL_APIFY_API_TOKEN);
});

describe("getRegisteredSource", () => {
  it("returns null for an unregistered slug — never a dynamic lookup", () => {
    expect(getRegisteredSource("shopee-affiliate-feed")).toBeNull();
    expect(getRegisteredSource("")).toBeNull();
  });

  it("returns the local-fixture entry", () => {
    const entry = getRegisteredSource(LOCAL_FIXTURE_SOURCE_SLUG);

    expect(entry).not.toBeNull();
    expect(entry?.developmentOnly).toBe(true);
  });
});

describe("getSourceRunnability", () => {
  it("rejects an unregistered source regardless of environment", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(getSourceRunnability("not-a-real-source")).toEqual({
      runnable: false,
      reason: "not_registered",
    });
  });

  it("allows local-fixture in development", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(getSourceRunnability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({ runnable: true });
  });

  it("blocks local-fixture in production — a development-only adapter must never run there", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(getSourceRunnability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({
      runnable: false,
      reason: "development_only",
    });
  });
});

/**
 * Scheduling is a strictly narrower question than manual runnability — see
 * the module doc on getSourceSchedulingCapability. These tests exist
 * specifically to lock in that 'local-fixture' can be triggered by hand
 * (Run Now / /api/dev/fixture-ingestion) in development while NEVER being
 * eligible for the recurring, unattended scheduler.
 */
describe("getSourceSchedulingCapability", () => {
  it("local-fixture remains manually runnable in development, unaffected by scheduling capability", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(getSourceRunnability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({ runnable: true });
  });

  it("local-fixture is NOT schedulable in development, even though it is runnable there", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(getSourceSchedulingCapability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({
      schedulable: false,
      reason: "scheduling_not_allowed",
    });
  });

  it("local-fixture remains not runnable AND not schedulable in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(getSourceRunnability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({
      runnable: false,
      reason: "development_only",
    });
    expect(getSourceSchedulingCapability(LOCAL_FIXTURE_SOURCE_SLUG)).toEqual({
      schedulable: false,
      reason: "development_only",
    });
  });

  it("an unregistered source is not schedulable, regardless of environment", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(getSourceSchedulingCapability("shopee-affiliate-feed")).toEqual({
      schedulable: false,
      reason: "not_registered",
    });
  });
});

/**
 * shopee-my is registered as a real, non-development, schedule-eligible
 * source (see registry.ts), but its live checkConfiguration() must keep it
 * safely unrunnable/unschedulable until SHOPEE_MY_PROVIDER is actually set —
 * this is the "readiness check" the task shipping this source required.
 */
describe("shopee-my — configuration-gated runnability", () => {
  it("is registered as production-eligible and schedule-eligible in shape, even while unconfigured", () => {
    const entry = getRegisteredSource(SHOPEE_MY_SOURCE_SLUG);

    expect(entry).not.toBeNull();
    expect(entry?.developmentOnly).toBe(false);
    expect(entry?.schedulingAllowed).toBe(true);
  });

  it("is NOT runnable while SHOPEE_MY_PROVIDER is unset, in any environment", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(getSourceRunnability(SHOPEE_MY_SOURCE_SLUG)).toEqual({
      runnable: false,
      reason: "not_configured",
    });
  });

  it("is NOT schedulable while unconfigured, even though schedulingAllowed is true", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(getSourceSchedulingCapability(SHOPEE_MY_SOURCE_SLUG)).toEqual({
      schedulable: false,
      reason: "not_configured",
    });
  });

  it("becomes runnable once SHOPEE_MY_PROVIDER is set — configuration, not code, decides readiness", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");

    expect(getSourceRunnability(SHOPEE_MY_SOURCE_SLUG)).toEqual({ runnable: true });
    expect(getSourceSchedulingCapability(SHOPEE_MY_SOURCE_SLUG)).toEqual({ schedulable: true });
  });
});
