import { describe, expect, it } from "vitest";

import type { DealEvaluationResult } from "@/deals";

import { interpretDealEvaluationResult, shouldEvaluateDealsAfterImport } from "./evaluation-policy";

describe("shouldEvaluateDealsAfterImport", () => {
  it("runs the evaluator only after a succeeded import", () => {
    expect(shouldEvaluateDealsAfterImport("succeeded")).toBe(true);
  });

  it("skips the evaluator after a failed import", () => {
    expect(shouldEvaluateDealsAfterImport("failed")).toBe(false);
  });

  it("skips the evaluator after a cancelled import", () => {
    expect(shouldEvaluateDealsAfterImport("cancelled")).toBe(false);
  });

  it("skips the evaluator for queued/running (should never actually be reached, but must not be treated as success)", () => {
    expect(shouldEvaluateDealsAfterImport("queued")).toBe(false);
    expect(shouldEvaluateDealsAfterImport("running")).toBe(false);
  });

  it("a cooperatively cancelled import never triggers deal evaluation — a partial import must not be read as global deal state", () => {
    expect(shouldEvaluateDealsAfterImport("cancelled")).toBe(false);
  });
});

function fakeResult(overrides: Partial<DealEvaluationResult>): DealEvaluationResult {
  return {
    evaluated: 0,
    qualifying: 0,
    activated: 0,
    candidates: 0,
    expired: 0,
    unchanged: 0,
    errors: [],
    ...overrides,
  };
}

describe("interpretDealEvaluationResult", () => {
  it("reports success with counts when there is no batch-level error", () => {
    const result = fakeResult({ evaluated: 10, activated: 2, candidates: 1, expired: 1, unchanged: 6 });

    expect(interpretDealEvaluationResult(result)).toEqual({
      status: "succeeded",
      evaluated: 10,
      activated: 2,
      candidates: 1,
      expired: 1,
      unchanged: 6,
    });
  });

  it("reports success even when some individual listings failed (per-listing errors are not a batch failure)", () => {
    const result = fakeResult({
      evaluated: 5,
      unchanged: 4,
      errors: [{ listingId: "some-listing-id", code: "evaluation_failed", message: "boom" }],
    });

    expect(interpretDealEvaluationResult(result).status).toBe("succeeded");
  });

  it("reports failure when a batch-level error is present (listingId null)", () => {
    const result = fakeResult({
      errors: [{ listingId: null, code: "listing_load_failed", message: "db down" }],
    });

    expect(interpretDealEvaluationResult(result)).toEqual({ status: "failed" });
  });

  it("never lets an evaluator failure imply the import itself failed — the two are independent fields on the caller's result", () => {
    const importStatus = "succeeded" as const;
    const evaluationResult = fakeResult({
      errors: [{ listingId: null, code: "listing_load_failed", message: "db down" }],
    });

    const outcome = {
      importStatus,
      dealEvaluation: interpretDealEvaluationResult(evaluationResult),
    };

    expect(outcome.importStatus).toBe("succeeded");
    expect(outcome.dealEvaluation).toEqual({ status: "failed" });
  });
});
