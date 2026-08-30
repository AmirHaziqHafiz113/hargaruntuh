import { describe, expect, it } from "vitest";

import { getXClientId, isXAppConfigured, X_OAUTH_REDIRECT_URI, X_OAUTH_SCOPES } from "./config";

describe("isXAppConfigured — config missing", () => {
  it("is false when both are unset", () => {
    expect(isXAppConfigured({})).toBe(false);
  });

  it("is false when only X_CLIENT_ID is set", () => {
    expect(isXAppConfigured({ X_CLIENT_ID: "id" })).toBe(false);
  });

  it("is false when only X_CLIENT_SECRET is set", () => {
    expect(isXAppConfigured({ X_CLIENT_SECRET: "secret" })).toBe(false);
  });

  it("is false for blank/whitespace-only values", () => {
    expect(isXAppConfigured({ X_CLIENT_ID: "  ", X_CLIENT_SECRET: "secret" })).toBe(false);
  });
});

describe("isXAppConfigured — config complete", () => {
  it("is true when both are set", () => {
    expect(isXAppConfigured({ X_CLIENT_ID: "id", X_CLIENT_SECRET: "secret" })).toBe(true);
  });

  it("is false today in this real environment — no OAuth app credentials are configured anywhere in this codebase", () => {
    expect(isXAppConfigured()).toBe(false);
  });
});

describe("getXClientId", () => {
  it("returns null when unset", () => {
    expect(getXClientId({})).toBeNull();
  });

  it("returns the trimmed client id when set", () => {
    expect(getXClientId({ X_CLIENT_ID: "  my-client-id  " })).toBe("my-client-id");
  });
});

describe("X_OAUTH_REDIRECT_URI — must remain exactly the registered callback", () => {
  it("is the exact URL required by the X Developer Console registration", () => {
    expect(X_OAUTH_REDIRECT_URI).toBe("https://cheapskit.com/api/auth/x/callback");
  });
});

describe("X_OAUTH_SCOPES", () => {
  it("is exactly the four required scopes", () => {
    expect(X_OAUTH_SCOPES).toEqual(["tweet.read", "tweet.write", "users.read", "offline.access"]);
  });
});
