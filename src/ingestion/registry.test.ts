import { afterEach, describe, expect, it, vi } from "vitest";

import { getRegisteredSource, getSourceRunnability } from "./registry";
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
