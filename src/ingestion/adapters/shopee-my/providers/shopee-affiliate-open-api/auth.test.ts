import { describe, expect, it } from "vitest";

import { createUnverifiedSigningStrategy, toBuildGraphQlHeaders, type AffiliateSigningStrategy } from "./auth";

const CREDENTIALS = { appId: "test-app-id", secret: "super-secret-value-do-not-leak" };

describe("createUnverifiedSigningStrategy", () => {
  it("satisfies the AffiliateSigningStrategy interface shape", () => {
    const strategy: AffiliateSigningStrategy = createUnverifiedSigningStrategy();

    expect(typeof strategy.sign).toBe("function");
  });

  it("throws rather than computing a guessed signature", () => {
    const strategy = createUnverifiedSigningStrategy();

    expect(() => strategy.sign({ payload: "{}", timestamp: 1_700_000_000 }, CREDENTIALS)).toThrow(/not implemented/i);
  });

  it("the thrown message never contains the secret", () => {
    const strategy = createUnverifiedSigningStrategy();

    try {
      strategy.sign({ payload: "{}", timestamp: 1_700_000_000 }, CREDENTIALS);
      throw new Error("expected sign() to throw");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).not.toContain(CREDENTIALS.secret);
    }
  });

  it("points toward verifying against Shopee's own documentation, not a specific unverified algorithm claimed as correct", () => {
    const strategy = createUnverifiedSigningStrategy();

    expect(() => strategy.sign({ payload: "{}", timestamp: 0 }, CREDENTIALS)).toThrow(/confirmed/i);
  });
});

describe("toBuildGraphQlHeaders", () => {
  it("passes the exact serialized payload and a timestamp from the injected clock to the strategy", () => {
    let received: { payload: string; timestamp: number } | null = null;
    const fakeStrategy: AffiliateSigningStrategy = {
      sign: (input) => {
        received = input;
        return { "x-test": "1" };
      },
    };

    const buildHeaders = toBuildGraphQlHeaders(fakeStrategy, CREDENTIALS, () => 1_234_567_890);
    const headers = buildHeaders('{"query":"..."}');

    expect(received).toEqual({ payload: '{"query":"..."}', timestamp: 1_234_567_890 });
    expect(headers).toEqual({ "x-test": "1" });
  });

  it("passes the credentials through to the strategy unchanged", () => {
    let receivedCredentials: unknown = null;
    const fakeStrategy: AffiliateSigningStrategy = {
      sign: (_input, credentials) => {
        receivedCredentials = credentials;
        return {};
      },
    };

    toBuildGraphQlHeaders(fakeStrategy, CREDENTIALS, () => 0)("{}");

    expect(receivedCredentials).toEqual(CREDENTIALS);
  });

  it("defaults to the real wall clock when no `now` is injected", () => {
    const fakeStrategy: AffiliateSigningStrategy = {
      sign: (input) => ({ "x-timestamp": String(input.timestamp) }),
    };

    const before = Math.floor(Date.now() / 1000);
    const headers = toBuildGraphQlHeaders(fakeStrategy, CREDENTIALS)("{}");
    const after = Math.floor(Date.now() / 1000);
    const timestamp = Number(headers["x-timestamp"]);

    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
  });

  it("propagates a throw from an unverified strategy rather than swallowing it", () => {
    const buildHeaders = toBuildGraphQlHeaders(createUnverifiedSigningStrategy(), CREDENTIALS, () => 0);

    expect(() => buildHeaders("{}")).toThrow(/not implemented/i);
  });
});
