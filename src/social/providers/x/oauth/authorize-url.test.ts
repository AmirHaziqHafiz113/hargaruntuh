import { describe, expect, it } from "vitest";

import { buildXAuthorizeUrl } from "./authorize-url";

describe("buildXAuthorizeUrl", () => {
  it("targets the official X authorize endpoint", () => {
    const url = new URL(buildXAuthorizeUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1" }));

    expect(`${url.origin}${url.pathname}`).toBe("https://x.com/i/oauth2/authorize");
  });

  it("sets response_type=code", () => {
    const url = new URL(buildXAuthorizeUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1" }));

    expect(url.searchParams.get("response_type")).toBe("code");
  });

  it("includes the exact required callback URL as redirect_uri", () => {
    const url = new URL(buildXAuthorizeUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1" }));

    expect(url.searchParams.get("redirect_uri")).toBe("https://cheapskit.com/api/auth/x/callback");
  });

  it("requests exactly the four required scopes, space-separated", () => {
    const url = new URL(buildXAuthorizeUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1" }));

    expect(url.searchParams.get("scope")).toBe("tweet.read tweet.write users.read offline.access");
  });

  it("uses S256 as the code_challenge_method, never plain", () => {
    const url = new URL(buildXAuthorizeUrl({ clientId: "client-1", state: "state-1", codeChallenge: "challenge-1" }));

    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("passes through the given client_id, state, and code_challenge verbatim", () => {
    const url = new URL(
      buildXAuthorizeUrl({ clientId: "my-client-id", state: "my-state-value", codeChallenge: "my-challenge-value" })
    );

    expect(url.searchParams.get("client_id")).toBe("my-client-id");
    expect(url.searchParams.get("state")).toBe("my-state-value");
    expect(url.searchParams.get("code_challenge")).toBe("my-challenge-value");
  });
});
