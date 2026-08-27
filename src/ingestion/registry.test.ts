import { afterEach, describe, expect, it, vi } from "vitest";

import { getRegisteredSource, getSourceRunnability, getSourceSchedulingCapability } from "./registry";
import { LOCAL_FIXTURE_SOURCE_SLUG } from "./adapters/local-fixture-adapter";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

afterEach(() => {
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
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
