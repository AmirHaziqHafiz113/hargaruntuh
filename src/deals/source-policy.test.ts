import { describe, expect, it } from "vitest";

import { applyDealEvaluationPolicy, getDealEvaluationPolicy } from "./source-policy";

describe("getDealEvaluationPolicy", () => {
  it("disallows automatic activation for a web-crawl-sourced listing", () => {
    expect(getDealEvaluationPolicy(true)).toEqual({ allowAutomaticActivation: false });
  });

  it("allows automatic activation for a trusted (non-web-crawl) source, preserving existing behavior", () => {
    expect(getDealEvaluationPolicy(false)).toEqual({ allowAutomaticActivation: true });
  });
});

describe("applyDealEvaluationPolicy", () => {
  it("downgrades active to candidate when automatic activation is not allowed", () => {
    expect(applyDealEvaluationPolicy("active", { allowAutomaticActivation: false })).toBe("candidate");
  });

  it("leaves active unchanged when automatic activation is allowed", () => {
    expect(applyDealEvaluationPolicy("active", { allowAutomaticActivation: true })).toBe("active");
  });

  it("leaves candidate unchanged regardless of policy", () => {
    expect(applyDealEvaluationPolicy("candidate", { allowAutomaticActivation: false })).toBe("candidate");
    expect(applyDealEvaluationPolicy("candidate", { allowAutomaticActivation: true })).toBe("candidate");
  });

  it("never turns a non-qualifying (null) status into a deal, regardless of policy", () => {
    expect(applyDealEvaluationPolicy(null, { allowAutomaticActivation: false })).toBeNull();
    expect(applyDealEvaluationPolicy(null, { allowAutomaticActivation: true })).toBeNull();
  });
});
