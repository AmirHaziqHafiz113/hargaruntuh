import { describe, expect, it } from "vitest";

import { getAiVerifierInvalidRetryHours, getAiVerifierUnavailableRetryMinutes, getAiVerifierUncertainRetryHours } from "./config";

describe("getAiVerifierUncertainRetryHours", () => {
  it("defaults to 12", () => {
    expect(getAiVerifierUncertainRetryHours({})).toBe(12);
  });

  it("is env-overridable", () => {
    expect(getAiVerifierUncertainRetryHours({ AI_VERIFIER_UNCERTAIN_RETRY_HOURS: "6" })).toBe(6);
  });

  it("falls back to the default for an invalid value", () => {
    expect(getAiVerifierUncertainRetryHours({ AI_VERIFIER_UNCERTAIN_RETRY_HOURS: "not-a-number" })).toBe(12);
    expect(getAiVerifierUncertainRetryHours({ AI_VERIFIER_UNCERTAIN_RETRY_HOURS: "-5" })).toBe(12);
    expect(getAiVerifierUncertainRetryHours({ AI_VERIFIER_UNCERTAIN_RETRY_HOURS: "0" })).toBe(12);
  });
});

describe("getAiVerifierInvalidRetryHours", () => {
  it("defaults to 24", () => {
    expect(getAiVerifierInvalidRetryHours({})).toBe(24);
  });

  it("is env-overridable", () => {
    expect(getAiVerifierInvalidRetryHours({ AI_VERIFIER_INVALID_RETRY_HOURS: "48" })).toBe(48);
  });
});

describe("getAiVerifierUnavailableRetryMinutes", () => {
  it("defaults to 15", () => {
    expect(getAiVerifierUnavailableRetryMinutes({})).toBe(15);
  });

  it("is env-overridable", () => {
    expect(getAiVerifierUnavailableRetryMinutes({ AI_VERIFIER_UNAVAILABLE_RETRY_MINUTES: "5" })).toBe(5);
  });
});
