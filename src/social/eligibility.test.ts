import { describe, expect, it } from "vitest";

import { defaultSocialEligibilityPolicy, type DealEligibilityInput } from "./eligibility";

const NOW = new Date("2026-08-27T12:00:00.000Z");

function deal(overrides: Partial<DealEligibilityInput> = {}): DealEligibilityInput {
  return {
    status: "active",
    startsAt: "2026-08-01T00:00:00.000Z",
    expiresAt: null,
    score: 0,
    ...overrides,
  };
}

describe("defaultSocialEligibilityPolicy", () => {
  it("is eligible for a currently active, started, non-expired deal", () => {
    expect(defaultSocialEligibilityPolicy(deal(), NOW)).toEqual({ eligible: true });
  });

  it("is eligible with a future-but-already-passed expiresAt check boundary (expiresAt in the future)", () => {
    expect(
      defaultSocialEligibilityPolicy(deal({ expiresAt: "2026-09-01T00:00:00.000Z" }), NOW)
    ).toEqual({ eligible: true });
  });

  it("rejects a non-active status (candidate)", () => {
    const result = defaultSocialEligibilityPolicy(deal({ status: "candidate" }), NOW);

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/candidate/);
  });

  it("rejects a non-active status (expired)", () => {
    const result = defaultSocialEligibilityPolicy(deal({ status: "expired" }), NOW);

    expect(result.eligible).toBe(false);
  });

  it("rejects a deal that has not started yet", () => {
    const result = defaultSocialEligibilityPolicy(deal({ startsAt: "2026-09-01T00:00:00.000Z" }), NOW);

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/not started/);
  });

  it("rejects a deal whose expiresAt has already passed", () => {
    const result = defaultSocialEligibilityPolicy(deal({ expiresAt: "2026-08-01T00:00:00.000Z" }), NOW);

    expect(result.eligible).toBe(false);
    expect(result.reason).toMatch(/expired/);
  });

  it("treats expiresAt exactly equal to now as already expired (matches the public RLS predicate's strict >)", () => {
    const result = defaultSocialEligibilityPolicy(deal({ expiresAt: NOW.toISOString() }), NOW);

    expect(result.eligible).toBe(false);
  });

  it("ignores score entirely — a low-score active deal is still eligible", () => {
    expect(defaultSocialEligibilityPolicy(deal({ score: 1 }), NOW).eligible).toBe(true);
  });
});
