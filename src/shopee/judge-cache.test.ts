import { describe, expect, it } from "vitest";

import { extractStoredJudgeCache, resolveJudgeCache, JUDGE_CACHE_VERSION } from "./judge-cache";

const FINGERPRINT_A = "a".repeat(64);
const FINGERPRINT_B = "b".repeat(64);

describe("extractStoredJudgeCache", () => {
  it("parses a complete, versioned cache entry", () => {
    const reason = { aiJudge: { verdict: "STRONG_DEAL", score: 90, reason: "ok", inputFingerprint: FINGERPRINT_A, judgeVersion: JUDGE_CACHE_VERSION } };

    expect(extractStoredJudgeCache(reason)).toEqual({
      verdict: "STRONG_DEAL",
      score: 90,
      reason: "ok",
      inputFingerprint: FINGERPRINT_A,
      judgeVersion: JUDGE_CACHE_VERSION,
    });
  });

  it("returns null for a pre-cache aiJudge object with no fingerprint/version at all", () => {
    const reason = { aiJudge: { verdict: "STRONG_DEAL", score: 90, reason: "ok", judgedAt: "2026-01-01T00:00:00.000Z" } };

    expect(extractStoredJudgeCache(reason)).toBeNull();
  });

  it("returns null for a malformed verdict value", () => {
    const reason = { aiJudge: { verdict: "MAYBE", score: 90, reason: "ok", inputFingerprint: FINGERPRINT_A, judgeVersion: JUDGE_CACHE_VERSION } };

    expect(extractStoredJudgeCache(reason)).toBeNull();
  });

  it("returns null for null/undefined/non-object reason", () => {
    expect(extractStoredJudgeCache(null)).toBeNull();
    expect(extractStoredJudgeCache(undefined)).toBeNull();
    expect(extractStoredJudgeCache("not an object")).toBeNull();
  });

  it("returns null when reason has no aiJudge at all", () => {
    expect(extractStoredJudgeCache({})).toBeNull();
  });
});

describe("resolveJudgeCache", () => {
  const stored = { verdict: "STRONG_DEAL" as const, score: 90, reason: "ok", inputFingerprint: FINGERPRINT_A, judgeVersion: JUDGE_CACHE_VERSION };

  it("O: reuses the stored verdict/score/reason when the fingerprint and version both match", () => {
    const decision = resolveJudgeCache(stored, FINGERPRINT_A);

    expect(decision).toEqual({ reuse: true, verdict: "STRONG_DEAL", score: 90, reason: "ok" });
  });

  it("P/Q: does not reuse when the fingerprint differs (facts changed)", () => {
    const decision = resolveJudgeCache(stored, FINGERPRINT_B);

    expect(decision).toEqual({ reuse: false });
  });

  it("R: does not reuse when the judge version differs (future prompt/threshold change)", () => {
    const decision = resolveJudgeCache({ ...stored, judgeVersion: "v2" }, FINGERPRINT_A);

    expect(decision).toEqual({ reuse: false });
  });

  it("does not reuse when there is no stored cache at all", () => {
    expect(resolveJudgeCache(null, FINGERPRINT_A)).toEqual({ reuse: false });
  });
});
