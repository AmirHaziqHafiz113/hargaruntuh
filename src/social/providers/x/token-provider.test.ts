import { describe, expect, it } from "vitest";

import { EnvXAccessTokenProvider } from "./token-provider";

describe("EnvXAccessTokenProvider", () => {
  it("returns null when X_ACCESS_TOKEN is unset", async () => {
    const provider = new EnvXAccessTokenProvider({});

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns null for a blank/whitespace-only token", async () => {
    const provider = new EnvXAccessTokenProvider({ X_ACCESS_TOKEN: "   " });

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns the trimmed token when present", async () => {
    const provider = new EnvXAccessTokenProvider({ X_ACCESS_TOKEN: "  my-token  " });

    await expect(provider.getAccessToken()).resolves.toBe("my-token");
  });

  it("defaults to real process.env, which has no token configured in this codebase", async () => {
    const provider = new EnvXAccessTokenProvider();

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });
});
