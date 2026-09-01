import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({
  fromSpy: vi.fn((): unknown => {
    throw new Error("supabaseAdmin.from() should not be called — this test only exercises pre-DB-write gates");
  }),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

vi.mock("@/alerts/delivery-config", () => ({ isPriceAlertDeliveryConfigured: vi.fn() }));
vi.mock("@/security/turnstile/config", () => ({ isTurnstileConfigured: vi.fn() }));

import { isPriceAlertDeliveryConfigured } from "@/alerts/delivery-config";
import { isTurnstileConfigured } from "@/security/turnstile/config";
import type { HumanVerificationProvider } from "@/security/public-actions/human-verification";
import { RATE_LIMIT_POLICIES } from "@/security/public-actions/policies";
import type { PublicActionRateLimiter } from "@/security/public-actions/rate-limiter";

import { checkAlertCreationRateLimit, checkConfirmationToken, confirmPriceAlert, createOrRenewPriceAlert, unsubscribePriceAlert } from "./service";

const T0 = new Date("2026-08-29T00:00:00.000Z");

/** A chainable Supabase-query-builder stand-in whose terminal `.maybeSingle()` always resolves to "not found" — enough to exercise loadConfirmableAlert()/unsubscribePriceAlert()'s first lookup without a real client. */
function notFoundChain() {
  return {
    select: () => ({
      eq: () => ({
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      }),
    }),
  };
}

const BASE_INPUT = {
  email: "visitor@example.com",
  productId: "00000000-0000-0000-0000-000000000001",
  triggerMode: "any_price_drop" as const,
};

function allowingVerifier(): HumanVerificationProvider {
  return { verify: vi.fn().mockResolvedValue({ allowed: true }) };
}

function denyingVerifier(): HumanVerificationProvider {
  return { verify: vi.fn().mockResolvedValue({ allowed: false, reason: "verification_failed" }) };
}

describe("createOrRenewPriceAlert — pre-DB-write gates", () => {
  beforeEach(() => {
    fromSpy.mockClear();
  });

  it("returns unavailable and never touches the database when delivery is not configured", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(false);
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);

    const result = await createOrRenewPriceAlert(BASE_INPUT, undefined, T0, allowingVerifier());

    expect(result).toEqual({ status: "unavailable" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("returns unavailable and never touches the database when delivery is configured but Turnstile is not — Turnstile absence must not accidentally enable alerts", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(true);
    vi.mocked(isTurnstileConfigured).mockReturnValue(false);

    const result = await createOrRenewPriceAlert(BASE_INPUT, undefined, T0, allowingVerifier());

    expect(result).toEqual({ status: "unavailable" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("returns verification_failed and never touches the database when Turnstile verification is denied", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(true);
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);

    const result = await createOrRenewPriceAlert(BASE_INPUT, undefined, T0, denyingVerifier());

    expect(result).toEqual({ status: "verification_failed" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("reveals nothing about the submitted email/product in the verification_failed response (generic, non-enumerable)", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(true);
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);

    const result = await createOrRenewPriceAlert(BASE_INPUT, undefined, T0, denyingVerifier());

    expect(Object.keys(result)).toEqual(["status"]);
  });

  it("calls the verifier with the supplied turnstileToken", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(true);
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);
    const verifier = allowingVerifier();

    await createOrRenewPriceAlert({ ...BASE_INPUT, turnstileToken: "the-token" }, undefined, T0, verifier).catch(
      () => {
        // Expected to eventually throw from fromSpy once past the gates —
        // this test only cares that verify() was called correctly before that.
      }
    );

    expect(verifier.verify).toHaveBeenCalledWith("the-token", T0);
  });

  it("still gates on invalid input (email) before ever reaching Turnstile/rate-limit/DB", async () => {
    vi.mocked(isPriceAlertDeliveryConfigured).mockReturnValue(true);
    vi.mocked(isTurnstileConfigured).mockReturnValue(true);
    const verifier = allowingVerifier();

    const result = await createOrRenewPriceAlert({ ...BASE_INPUT, email: "not-an-email" }, undefined, T0, verifier);

    expect(result).toEqual({ status: "invalid", reason: "Enter a valid email address." });
    expect(verifier.verify).not.toHaveBeenCalled();
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("checkAlertCreationRateLimit", () => {
  it("allows when the underlying limiter allows", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockResolvedValue({ allowed: true }),
      isProductionReady: () => false,
    };

    expect(await checkAlertCreationRateLimit("a@example.com", T0, limiter)).toEqual({ allowed: true });
  });

  it("denies with the underlying reason when the limiter denies", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockResolvedValue({ allowed: false, reason: "rate_limited" }),
      isProductionReady: () => false,
    };

    expect(await checkAlertCreationRateLimit("a@example.com", T0, limiter)).toEqual({
      allowed: false,
      reason: "rate_limited",
    });
  });

  it("keys the check by the price_alert_create action and the given email", async () => {
    const checkAndConsume = vi.fn().mockResolvedValue({ allowed: true });
    const limiter: PublicActionRateLimiter = { checkAndConsume, isProductionReady: () => false };

    await checkAlertCreationRateLimit("someone@example.com", T0, limiter);

    expect(checkAndConsume).toHaveBeenCalledWith(
      { action: "price_alert_create", identifier: "someone@example.com", now: T0 },
      expect.objectContaining({ action: "price_alert_create" })
    );
  });

  it("denies with reason unavailable when the underlying provider reports unavailable (not just rate_limited)", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockResolvedValue({ allowed: false, reason: "unavailable" }),
      isProductionReady: () => false,
    };

    expect(await checkAlertCreationRateLimit("a@example.com", T0, limiter)).toEqual({
      allowed: false,
      reason: "unavailable",
    });
  });
});

describe("checkConfirmationToken / confirmPriceAlert — invalid-token-attempt budget", () => {
  // A window far removed from every other test's `now` in this file, so the
  // shared module-level rate limiter (defaultRateLimiter) never sees a
  // window collision regardless of test execution order.
  const WINDOW_START = new Date(T0.getTime() + 6 * 60 * 60 * 1000);
  const { limit } = RATE_LIMIT_POLICIES.alert_confirm_attempt;

  beforeEach(() => {
    fromSpy.mockImplementation(() => notFoundChain());
  });

  it("still performs the database lookup for each attempt within budget", async () => {
    const anchor = new Date(WINDOW_START.getTime());

    for (let i = 0; i < limit; i += 1) {
      const result = await checkConfirmationToken("guess-token", anchor);
      expect(result).toEqual({ status: "invalid" });
    }

    expect(fromSpy).toHaveBeenCalledTimes(limit);
  });

  it("stops querying the database once the global budget is exhausted, but still returns the same generic invalid result", async () => {
    const anchor = new Date(WINDOW_START.getTime() + 30 * 60 * 1000);

    for (let i = 0; i < limit; i += 1) {
      await checkConfirmationToken("guess-token", anchor);
    }

    fromSpy.mockClear();

    const overBudget = await checkConfirmationToken("guess-token", anchor);

    expect(overBudget).toEqual({ status: "invalid" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("confirmPriceAlert shares the same budget as checkConfirmationToken (same action)", async () => {
    const halfway = new Date(WINDOW_START.getTime() + 60 * 60 * 1000);

    for (let i = 0; i < limit; i += 1) {
      await checkConfirmationToken("guess-token", halfway);
    }

    fromSpy.mockClear();

    const result = await confirmPriceAlert("guess-token", halfway);

    expect(result).toEqual({ status: "invalid" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("never blocks a well-formed empty-token request differently — still invalid, budget untouched", async () => {
    const isolated = new Date(WINDOW_START.getTime() + 2 * 60 * 60 * 1000);

    const result = await checkConfirmationToken("", isolated);

    expect(result).toEqual({ status: "invalid" });
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("unsubscribePriceAlert — invalid-token-attempt budget", () => {
  const WINDOW_START = new Date(T0.getTime() + 12 * 60 * 60 * 1000);
  const { limit } = RATE_LIMIT_POLICIES.alert_unsubscribe_attempt;

  beforeEach(() => {
    fromSpy.mockImplementation(() => notFoundChain());
  });

  it("uses its own budget, independent of alert_confirm_attempt's", async () => {
    for (let i = 0; i < limit; i += 1) {
      const result = await unsubscribePriceAlert("guess-token", WINDOW_START);
      expect(result).toEqual({ status: "invalid" });
    }

    fromSpy.mockClear();

    const overBudget = await unsubscribePriceAlert("guess-token", WINDOW_START);

    expect(overBudget).toEqual({ status: "invalid" });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("never blocks unsubscribe entirely — a fresh window still allows real lookups", async () => {
    const freshWindow = new Date(WINDOW_START.getTime() + 60 * 60 * 1000);

    const result = await unsubscribePriceAlert("some-token", freshWindow);

    expect(result).toEqual({ status: "invalid" });
    expect(fromSpy).toHaveBeenCalled();
  });

  it("is never gated by any human-verification/Turnstile check — the function accepts only a token and a clock, nothing else", async () => {
    // unsubscribePriceAlert's own signature (rawToken, now = new Date())
    // takes no verifier/HumanVerificationProvider parameter at all — `now`
    // has a default value, so JS's function.length (which counts only
    // parameters BEFORE the first default) reports 1, not 2. There is no
    // code path in this module where an unsubscribe request could ever be
    // blocked pending a CAPTCHA/challenge, confirming task section 9's
    // "no CAPTCHA for confirmation/unsubscribe" requirement structurally,
    // not just by convention.
    expect(unsubscribePriceAlert.length).toBe(1);

    const freshWindow = new Date(WINDOW_START.getTime() + 2 * 60 * 60 * 1000);
    const result = await unsubscribePriceAlert("another-token", freshWindow);

    expect(result).toEqual({ status: "invalid" });
  });
});
