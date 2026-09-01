import { describe, expect, it } from "vitest";

import { applyDealEvaluationPolicy, getDealEvaluationPolicy } from "./source-policy";

describe("getDealEvaluationPolicy", () => {
  it("disallows automatic activation AND automatic management for a web-crawl-sourced listing (Step 1: exclusive AI-gated pipeline)", () => {
    expect(getDealEvaluationPolicy(true)).toEqual({ allowAutomaticActivation: false, manageAutomatically: false });
  });

  it("allows automatic activation and management for a trusted (non-web-crawl) source, preserving existing behavior", () => {
    expect(getDealEvaluationPolicy(false)).toEqual({ allowAutomaticActivation: true, manageAutomatically: true });
  });
});

describe("applyDealEvaluationPolicy", () => {
  it("downgrades active to candidate when automatic activation is not allowed", () => {
    expect(applyDealEvaluationPolicy("active", { allowAutomaticActivation: false, manageAutomatically: true })).toBe("candidate");
  });

  it("leaves active unchanged when automatic activation is allowed", () => {
    expect(applyDealEvaluationPolicy("active", { allowAutomaticActivation: true, manageAutomatically: true })).toBe("active");
  });

  it("leaves candidate unchanged regardless of policy", () => {
    expect(applyDealEvaluationPolicy("candidate", { allowAutomaticActivation: false, manageAutomatically: true })).toBe("candidate");
    expect(applyDealEvaluationPolicy("candidate", { allowAutomaticActivation: true, manageAutomatically: true })).toBe("candidate");
  });

  it("never turns a non-qualifying (null) status into a deal, regardless of policy", () => {
    expect(applyDealEvaluationPolicy(null, { allowAutomaticActivation: false, manageAutomatically: true })).toBeNull();
    expect(applyDealEvaluationPolicy(null, { allowAutomaticActivation: true, manageAutomatically: true })).toBeNull();
  });
});
