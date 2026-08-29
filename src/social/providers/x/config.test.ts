import { describe, expect, it } from "vitest";

import { hasXRefreshCredentials, isXPublisherConfigured } from "./config";

describe("isXPublisherConfigured — config missing", () => {
  it("is false when X_ACCESS_TOKEN is unset", () => {
    expect(isXPublisherConfigured({})).toBe(false);
  });

  it("is false when X_ACCESS_TOKEN is an empty/whitespace string", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "" })).toBe(false);
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "   " })).toBe(false);
  });
});

describe("isXPublisherConfigured — config complete", () => {
  it("is true when X_ACCESS_TOKEN is a non-empty string", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "some-token" })).toBe(true);
  });

  it("does not require client id/secret/refresh token to be considered configured", () => {
    expect(isXPublisherConfigured({ X_ACCESS_TOKEN: "some-token" })).toBe(true);
  });

  it("does not depend on NODE_ENV", () => {
    expect(isXPublisherConfigured({ NODE_ENV: "production" })).toBe(false);
    expect(isXPublisherConfigured({ NODE_ENV: "production", X_ACCESS_TOKEN: "t" })).toBe(true);
  });

  it("is false today in this real environment — no credentials are configured anywhere in this codebase", () => {
    expect(isXPublisherConfigured()).toBe(false);
  });
});

describe("hasXRefreshCredentials", () => {
  it("is false when nothing is set", () => {
    expect(hasXRefreshCredentials({})).toBe(false);
  });

  it("is false when only some of the three are set", () => {
    expect(hasXRefreshCredentials({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret" })).toBe(false);
  });

  it("is true only when client id, client secret, and refresh token are all present", () => {
    expect(
      hasXRefreshCredentials({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret", X_REFRESH_TOKEN: "refresh" })
    ).toBe(true);
  });

  it("never gates isXPublisherConfigured() — refresh credentials alone are not enough to publish", () => {
    expect(
      isXPublisherConfigured({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret", X_REFRESH_TOKEN: "refresh" })
    ).toBe(false);
  });
});
