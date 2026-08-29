import { describe, expect, it } from "vitest";

import { AUTO_SOCIAL_POLICY_CONFIG } from "./config";
import { defaultAutoSocialPolicy, type AutoSocialPolicyInput } from "./policy";

function input(overrides: Partial<AutoSocialPolicyInput> = {}): AutoSocialPolicyInput {
  return {
    status: "active",
    managementSource: "automated",
    score: 80,
    discountPercent: 25,
    savingsAmount: 50,
    ...overrides,
  };
}

describe("defaultAutoSocialPolicy — active eligible deal qualifies", () => {
  it("is eligible for a well-qualifying active, automated deal", () => {
    const verdict = defaultAutoSocialPolicy(input(), AUTO_SOCIAL_POLICY_CONFIG);

    expect(verdict).toEqual({ eligible: true });
  });
});

describe("defaultAutoSocialPolicy — non-active statuses never qualify", () => {
  it.each(["candidate", "hidden", "rejected", "expired"] as const)("rejects status=%s", (status) => {
    const verdict = defaultAutoSocialPolicy(input({ status }), AUTO_SOCIAL_POLICY_CONFIG);

    expect(verdict.eligible).toBe(false);
    expect(verdict.reason).toContain(status);
  });
});

describe("defaultAutoSocialPolicy — score threshold", () => {
  it("rejects a score below the configured minimum", () => {
    const verdict = defaultAutoSocialPolicy(
      input({ score: AUTO_SOCIAL_POLICY_CONFIG.minScore - 1 }),
      AUTO_SOCIAL_POLICY_CONFIG
    );

    expect(verdict.eligible).toBe(false);
    expect(verdict.reason).toMatch(/score/i);
  });

  it("accepts a score exactly at the configured minimum", () => {
    const verdict = defaultAutoSocialPolicy(
      input({ score: AUTO_SOCIAL_POLICY_CONFIG.minScore }),
      AUTO_SOCIAL_POLICY_CONFIG
    );

    expect(verdict.eligible).toBe(true);
  });
});

describe("defaultAutoSocialPolicy — discount OR savings, not AND", () => {
  const highScore = input({ score: 90 });

  it("accepts when only discountPercent clears its minimum", () => {
    const verdict = defaultAutoSocialPolicy(
      { ...highScore, discountPercent: AUTO_SOCIAL_POLICY_CONFIG.minDiscountPercent, savingsAmount: 1 },
      AUTO_SOCIAL_POLICY_CONFIG
    );

    expect(verdict.eligible).toBe(true);
  });

  it("accepts when only savingsAmount clears its minimum", () => {
    const verdict = defaultAutoSocialPolicy(
      { ...highScore, discountPercent: 1, savingsAmount: AUTO_SOCIAL_POLICY_CONFIG.minSavingsAmount },
      AUTO_SOCIAL_POLICY_CONFIG
    );

    expect(verdict.eligible).toBe(true);
  });

  it("rejects when neither discount nor savings clears its minimum", () => {
    const verdict = defaultAutoSocialPolicy({ ...highScore, discountPercent: 1, savingsAmount: 1 }, AUTO_SOCIAL_POLICY_CONFIG);

    expect(verdict.eligible).toBe(false);
    expect(verdict.reason).toMatch(/discount|savings/i);
  });

  it("rejects when discountPercent/savingsAmount are null", () => {
    const verdict = defaultAutoSocialPolicy(
      { ...highScore, discountPercent: null, savingsAmount: null },
      AUTO_SOCIAL_POLICY_CONFIG
    );

    expect(verdict.eligible).toBe(false);
  });
});

describe("defaultAutoSocialPolicy — manual deal behavior", () => {
  it("rejects a manually managed deal by default", () => {
    const verdict = defaultAutoSocialPolicy(input({ managementSource: "manual" }), AUTO_SOCIAL_POLICY_CONFIG);

    expect(verdict.eligible).toBe(false);
    expect(verdict.reason).toMatch(/manual/i);
  });

  it("accepts a manually managed deal when config.allowManualDeals is explicitly true", () => {
    const verdict = defaultAutoSocialPolicy(input({ managementSource: "manual" }), {
      ...AUTO_SOCIAL_POLICY_CONFIG,
      allowManualDeals: true,
    });

    expect(verdict.eligible).toBe(true);
  });

  it("still applies score/discount/savings thresholds to an allowed manual deal", () => {
    const verdict = defaultAutoSocialPolicy(
      input({ managementSource: "manual", score: 1, discountPercent: 1, savingsAmount: 1 }),
      { ...AUTO_SOCIAL_POLICY_CONFIG, allowManualDeals: true }
    );

    expect(verdict.eligible).toBe(false);
  });
});

describe("defaultAutoSocialPolicy — check ordering", () => {
  it("reports the status failure before the score failure when both would fail", () => {
    const verdict = defaultAutoSocialPolicy(input({ status: "expired", score: 1 }), AUTO_SOCIAL_POLICY_CONFIG);

    expect(verdict.reason).toContain("expired");
  });
});
