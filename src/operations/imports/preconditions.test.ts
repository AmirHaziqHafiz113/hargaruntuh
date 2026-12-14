import { afterEach, describe, expect, it, vi } from "vitest";

import { LOCAL_FIXTURE_SOURCE_SLUG } from "@/ingestion/adapters/local-fixture-adapter";
import { SHOPEE_MY_SOURCE_SLUG } from "@/ingestion/adapters/shopee-my";

import { checkSourcePreconditions } from "./preconditions";

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;
const ORIGINAL_SHOPEE_MY_PROVIDER = process.env.SHOPEE_MY_PROVIDER;
const ORIGINAL_APIFY_API_TOKEN = process.env.APIFY_API_TOKEN;

afterEach(() => {
  vi.stubEnv("NODE_ENV", ORIGINAL_NODE_ENV ?? "test");
  vi.stubEnv("SHOPEE_MY_PROVIDER", ORIGINAL_SHOPEE_MY_PROVIDER);
  vi.stubEnv("APIFY_API_TOKEN", ORIGINAL_APIFY_API_TOKEN);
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

  it("rejects shopee-my as not_configured while SHOPEE_MY_PROVIDER is unset, even though it is active and registered", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOPEE_MY_PROVIDER", undefined);

    expect(
      checkSourcePreconditions({ isActive: true, slug: SHOPEE_MY_SOURCE_SLUG })
    ).toBe("source_not_configured");
  });

  it("allows shopee-my once SHOPEE_MY_PROVIDER is set", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
    vi.stubEnv("APIFY_API_TOKEN", "test-token-not-real");

    expect(
      checkSourcePreconditions({ isActive: true, slug: SHOPEE_MY_SOURCE_SLUG })
    ).toBeNull();
  });
});
