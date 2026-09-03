import { describe, expect, it } from "vitest";

import {
  buildAiVerificationState,
  evaluateAiVerifierEligibility,
  parseAiVerificationState,
  type AiVerificationState,
} from "./ai-verification-state";

const NOW = new Date("2026-09-03T12:00:00.000Z");

function state(overrides: Partial<AiVerificationState> = {}): AiVerificationState {
  return {
    version: 1,
    fingerprint: "v1:abc123",
    verdict: "UNCERTAIN",
    confidence: 40,
    reason: "insufficient evidence",
    verifiedAt: "2026-09-03T00:00:00.000Z",
    nextEligibleAt: "2026-09-03T12:00:00.000Z",
    provider: "deepseek",
    model: "deepseek-v4-flash",
    ...overrides,
  };
}

describe("parseAiVerificationState — migration safety: never crashes on bad data", () => {
  it("returns null for the column default '{}'", () => {
    expect(parseAiVerificationState({})).toBeNull();
  });

  it("returns null for a raw null value", () => {
    expect(parseAiVerificationState(null)).toBeNull();
  });

  it("returns null for a malformed shape (wrong types)", () => {
    expect(parseAiVerificationState({ version: 1, fingerprint: 123, verdict: "VERIFIED" })).toBeNull();
  });

  it("returns null for an unrecognized verdict", () => {
    expect(parseAiVerificationState({ ...state(), verdict: "MAYBE" })).toBeNull();
  });

  it("returns null for a future/unknown version", () => {
    expect(parseAiVerificationState({ ...state(), version: 2 })).toBeNull();
  });

  it("returns null for an array", () => {
    expect(parseAiVerificationState([])).toBeNull();
  });

  it("parses a well-formed state", () => {
    expect(parseAiVerificationState(state())).toEqual(state());
  });

  it("accepts nextEligibleAt: null (VERIFIED shape)", () => {
    const verified = state({ verdict: "VERIFIED", nextEligibleAt: null, confidence: 95 });

    expect(parseAiVerificationState(verified)).toEqual(verified);
  });
});

describe("buildAiVerificationState", () => {
  it("stamps ISO timestamps and truncates an overlong reason", () => {
    const built = buildAiVerificationState({
      fingerprint: "v1:abc",
      verdict: "INVALID",
      confidence: 90,
      reason: "x".repeat(400),
      verifiedAt: NOW,
      nextEligibleAt: new Date(NOW.getTime() + 24 * 60 * 60 * 1000),
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });

    expect(built.verifiedAt).toBe(NOW.toISOString());
    expect(built.reason.length).toBeLessThan(400);
    expect(built.reason.endsWith("…")).toBe(true);
  });

  it("nextEligibleAt is null when the input is null (VERIFIED case)", () => {
    const built = buildAiVerificationState({
      fingerprint: "v1:abc",
      verdict: "VERIFIED",
      confidence: 95,
      reason: "ok",
      verifiedAt: NOW,
      nextEligibleAt: null,
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });

    expect(built.nextEligibleAt).toBeNull();
  });
});

describe("evaluateAiVerifierEligibility", () => {
  it("is eligible when there is no prior state at all (cold start)", () => {
    expect(evaluateAiVerifierEligibility(NOW, "v1:new", null)).toEqual({ eligible: true, reason: "no_prior_state" });
  });

  it("is eligible, unconditionally, when the fingerprint changed — even mid-cooldown", () => {
    const stored = state({ fingerprint: "v1:old", verdict: "UNCERTAIN", nextEligibleAt: new Date(NOW.getTime() + 999999).toISOString() });

    expect(evaluateAiVerifierEligibility(NOW, "v1:new", stored)).toEqual({ eligible: true, reason: "fingerprint_changed" });
  });

  it("never becomes eligible again for a same-fingerprint VERIFIED verdict", () => {
    const stored = state({ fingerprint: "v1:same", verdict: "VERIFIED", nextEligibleAt: null, confidence: 95 });

    expect(evaluateAiVerifierEligibility(NOW, "v1:same", stored)).toEqual({ eligible: false, reason: "skip_verified", nextEligibleAt: null });
  });

  it("same-fingerprint UNCERTAIN before nextEligibleAt is deferred", () => {
    const stored = state({ fingerprint: "v1:same", verdict: "UNCERTAIN", nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() });

    expect(evaluateAiVerifierEligibility(NOW, "v1:same", stored)).toEqual({
      eligible: false,
      reason: "retry_deferred",
      nextEligibleAt: stored.nextEligibleAt,
    });
  });

  it("same-fingerprint UNCERTAIN once nextEligibleAt has passed is eligible again", () => {
    const stored = state({ fingerprint: "v1:same", verdict: "UNCERTAIN", nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() });

    expect(evaluateAiVerifierEligibility(NOW, "v1:same", stored)).toEqual({ eligible: true, reason: "retry_due" });
  });

  it("same-fingerprint INVALID/AI_UNAVAILABLE use the same cooldown mechanism as UNCERTAIN", () => {
    const invalid = state({ fingerprint: "v1:same", verdict: "INVALID", nextEligibleAt: new Date(NOW.getTime() + 1000).toISOString() });
    const unavailable = state({ fingerprint: "v1:same", verdict: "AI_UNAVAILABLE", nextEligibleAt: new Date(NOW.getTime() - 1000).toISOString() });

    expect(evaluateAiVerifierEligibility(NOW, "v1:same", invalid)).toMatchObject({ eligible: false, reason: "retry_deferred" });
    expect(evaluateAiVerifierEligibility(NOW, "v1:same", unavailable)).toEqual({ eligible: true, reason: "retry_due" });
  });

  it("treats a null nextEligibleAt on a non-VERIFIED verdict defensively as due immediately (should not happen in practice)", () => {
    const stored = state({ fingerprint: "v1:same", verdict: "UNCERTAIN", nextEligibleAt: null });

    expect(evaluateAiVerifierEligibility(NOW, "v1:same", stored)).toEqual({ eligible: true, reason: "retry_due" });
  });
});
