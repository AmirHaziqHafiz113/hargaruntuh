import { describe, expect, it } from "vitest";

import { EnvThreadsAccessTokenProvider } from "./token-provider";

describe("EnvThreadsAccessTokenProvider", () => {
  it("returns null when THREADS_ACCESS_TOKEN is unset", async () => {
    const provider = new EnvThreadsAccessTokenProvider({});

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns null for a blank/whitespace-only token", async () => {
    const provider = new EnvThreadsAccessTokenProvider({ THREADS_ACCESS_TOKEN: "   " });

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });

  it("returns the trimmed token when present", async () => {
    const provider = new EnvThreadsAccessTokenProvider({ THREADS_ACCESS_TOKEN: "  my-token  " });

    await expect(provider.getAccessToken()).resolves.toBe("my-token");
  });

  it("defaults to real process.env, which has no token configured in this codebase", async () => {
    const provider = new EnvThreadsAccessTokenProvider();

    await expect(provider.getAccessToken()).resolves.toBeNull();
  });
});
