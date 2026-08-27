import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCAL_FIXTURE_SOURCE_SLUG } from "@/ingestion/adapters/local-fixture-adapter";

import { checkSourcePreconditions } from "./preconditions";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

afterEach(() => {
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
});

describe("checkSourcePreconditions", () => {
  it("rejects an inactive source even when otherwise registered and runnable", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(
      checkSourcePreconditions({ isActive: false, slug: LOCAL_FIXTURE_SOURCE_SLUG })
    ).toBe("source_inactive");
  });

  it("rejects an unregistered source", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(checkSourcePreconditions({ isActive: true, slug: "shopee-affiliate-feed" })).toBe(
      "source_not_registered"
    );
  });

  it("blocks local-fixture in production even though it is active and registered", () => {
    vi.stubEnv("NODE_ENV", "production");

    expect(
      checkSourcePreconditions({ isActive: true, slug: LOCAL_FIXTURE_SOURCE_SLUG })
    ).toBe("source_environment_blocked");
  });

  it("allows an active, registered source in an allowed environment", () => {
    vi.stubEnv("NODE_ENV", "development");

    expect(
      checkSourcePreconditions({ isActive: true, slug: LOCAL_FIXTURE_SOURCE_SLUG })
    ).toBeNull();
  });
});
