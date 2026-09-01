import { describe, expect, it, vi } from "vitest";

import { shouldRecordAffiliateClick } from "./click-policy";
import type { PublicActionRateLimiter } from "@/security/public-actions/rate-limiter";

const T0 = new Date("2026-08-29T00:00:00.000Z");

describe("shouldRecordAffiliateClick", () => {
  it("allows recording when the limiter allows", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockResolvedValue({ allowed: true }),
      isProductionReady: () => false,
    };

    expect(await shouldRecordAffiliateClick("listing-1", T0, limiter)).toBe(true);
  });

  it("suppresses recording when the limiter denies (rate_limited)", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockResolvedValue({ allowed: false, reason: "rate_limited" }),
      isProductionReady: () => false,
    };

    expect(await shouldRecordAffiliateClick("listing-1", T0, limiter)).toBe(false);
  });

  it("fails OPEN (still records) when the limiter throws unexpectedly", async () => {
    const limiter: PublicActionRateLimiter = {
      checkAndConsume: vi.fn().mockRejectedValue(new Error("limiter unavailable")),
      isProductionReady: () => false,
    };

    expect(await shouldRecordAffiliateClick("listing-1", T0, limiter)).toBe(true);
  });

  it("keys the check by the go_click_tracking action and the listing id", async () => {
    const checkAndConsume = vi.fn().mockResolvedValue({ allowed: true });
    const limiter: PublicActionRateLimiter = { checkAndConsume, isProductionReady: () => false };

    await shouldRecordAffiliateClick("listing-abc", T0, limiter);

    expect(checkAndConsume).toHaveBeenCalledWith(
      { action: "go_click_tracking", identifier: "listing-abc", now: T0 },
      expect.objectContaining({ action: "go_click_tracking" })
    );
  });
});
