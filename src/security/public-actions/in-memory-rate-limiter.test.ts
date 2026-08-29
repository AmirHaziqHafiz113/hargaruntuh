import { describe, expect, it } from "vitest";

import { InMemoryRateLimiter } from "./in-memory-rate-limiter";
import type { RateLimitPolicy } from "./rate-limiter";

const POLICY: RateLimitPolicy = {
  action: "price_alert_create",
  scope: "email",
  limit: 3,
  windowMs: 60_000,
};

const T0 = new Date("2026-08-29T00:00:00.000Z");

describe("InMemoryRateLimiter", () => {
  it("allows requests up to the policy limit within one window", async () => {
    const limiter = new InMemoryRateLimiter();
    const input = { action: "price_alert_create" as const, identifier: "a@example.com", now: T0 };

    expect((await limiter.checkAndConsume(input, POLICY)).allowed).toBe(true);
    expect((await limiter.checkAndConsume(input, POLICY)).allowed).toBe(true);
    expect((await limiter.checkAndConsume(input, POLICY)).allowed).toBe(true);
  });

  it("denies once the limit is exceeded within the same window, with reason rate_limited", async () => {
    const limiter = new InMemoryRateLimiter();
    const input = { action: "price_alert_create" as const, identifier: "a@example.com", now: T0 };

    await limiter.checkAndConsume(input, POLICY);
    await limiter.checkAndConsume(input, POLICY);
    await limiter.checkAndConsume(input, POLICY);
    const fourth = await limiter.checkAndConsume(input, POLICY);

    expect(fourth).toEqual({ allowed: false, reason: "rate_limited" });
  });

  it("resets once the window elapses", async () => {
    const limiter = new InMemoryRateLimiter();
    const identifier = "a@example.com";

    await limiter.checkAndConsume({ action: "price_alert_create", identifier, now: T0 }, POLICY);
    await limiter.checkAndConsume({ action: "price_alert_create", identifier, now: T0 }, POLICY);
    await limiter.checkAndConsume({ action: "price_alert_create", identifier, now: T0 }, POLICY);

    const stillDenied = await limiter.checkAndConsume(
      { action: "price_alert_create", identifier, now: new Date(T0.getTime() + 59_000) },
      POLICY
    );
    expect(stillDenied.allowed).toBe(false);

    const afterWindow = await limiter.checkAndConsume(
      { action: "price_alert_create", identifier, now: new Date(T0.getTime() + 60_000) },
      POLICY
    );
    expect(afterWindow.allowed).toBe(true);
  });

  it("tracks separate identifiers independently", async () => {
    const limiter = new InMemoryRateLimiter();

    await limiter.checkAndConsume({ action: "price_alert_create", identifier: "a@example.com", now: T0 }, POLICY);
    await limiter.checkAndConsume({ action: "price_alert_create", identifier: "a@example.com", now: T0 }, POLICY);
    await limiter.checkAndConsume({ action: "price_alert_create", identifier: "a@example.com", now: T0 }, POLICY);

    const otherIdentifier = await limiter.checkAndConsume(
      { action: "price_alert_create", identifier: "b@example.com", now: T0 },
      POLICY
    );

    expect(otherIdentifier.allowed).toBe(true);
  });

  it("tracks separate actions independently even with the same identifier string", async () => {
    const limiter = new InMemoryRateLimiter();
    const identifier = "listing-123";
    const listingPolicy: RateLimitPolicy = { action: "go_click_tracking", scope: "listing", limit: 1, windowMs: 60_000 };
    const confirmPolicy: RateLimitPolicy = { action: "alert_confirm_attempt", scope: "global", limit: 1, windowMs: 60_000 };

    const first = await limiter.checkAndConsume({ action: "go_click_tracking", identifier, now: T0 }, listingPolicy);
    const second = await limiter.checkAndConsume(
      { action: "alert_confirm_attempt", identifier, now: T0 },
      confirmPolicy
    );

    expect(first.allowed).toBe(true);
    expect(second.allowed).toBe(true);
  });

  it("isProductionReady is always false — not durable across Cloudflare Worker isolates", () => {
    expect(new InMemoryRateLimiter().isProductionReady()).toBe(false);
  });

  it("_clearForTests resets all tracked state", async () => {
    const limiter = new InMemoryRateLimiter();
    const input = { action: "price_alert_create" as const, identifier: "a@example.com", now: T0 };

    await limiter.checkAndConsume(input, POLICY);
    await limiter.checkAndConsume(input, POLICY);
    await limiter.checkAndConsume(input, POLICY);
    expect((await limiter.checkAndConsume(input, POLICY)).allowed).toBe(false);

    limiter._clearForTests();

    expect((await limiter.checkAndConsume(input, POLICY)).allowed).toBe(true);
  });
});
