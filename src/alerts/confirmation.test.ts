import { describe, expect, it } from "vitest";

import { computeConfirmationExpiry, CONFIRMATION_TOKEN_TTL_HOURS, isConfirmationExpired } from "./confirmation";

const NOW = new Date("2026-08-27T00:00:00.000Z");

describe("computeConfirmationExpiry", () => {
  it(`is exactly ${CONFIRMATION_TOKEN_TTL_HOURS} hours after now`, () => {
    expect(computeConfirmationExpiry(NOW)).toBe("2026-08-28T00:00:00.000Z");
  });
});

describe("isConfirmationExpired", () => {
  it("is not expired well before the deadline", () => {
    expect(isConfirmationExpired("2026-08-28T00:00:00.000Z", NOW)).toBe(false);
  });

  it("is expired after the deadline has passed", () => {
    expect(isConfirmationExpired("2026-08-26T00:00:00.000Z", NOW)).toBe(true);
  });

  it("is expired exactly at the deadline instant", () => {
    expect(isConfirmationExpired(NOW.toISOString(), NOW)).toBe(true);
  });

  it("treats a missing expiry as already expired, never as valid", () => {
    expect(isConfirmationExpired(null, NOW)).toBe(true);
  });
});
