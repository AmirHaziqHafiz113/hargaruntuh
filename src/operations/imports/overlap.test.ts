import { describe, expect, it } from "vitest";

import { isOverlapConflict, OVERLAP_INDEX_NAME } from "./overlap";

describe("isOverlapConflict", () => {
  it("recognizes the exact overlap-guard unique-violation shape", () => {
    expect(
      isOverlapConflict({
        status: "failed",
        runId: null,
        errors: [
          {
            message: `import run creation failed: duplicate key value violates unique constraint "${OVERLAP_INDEX_NAME}"`,
          },
        ],
      })
    ).toBe(true);
  });

  it("does not mistake an unrelated unique violation for an overlap conflict", () => {
    expect(
      isOverlapConflict({
        status: "failed",
        runId: null,
        errors: [
          {
            message:
              'import run creation failed: duplicate key value violates unique constraint "merchants_marketplace_id_external_merchant_id_key"',
          },
        ],
      })
    ).toBe(false);
  });

  it("does not flag a run that has a runId, even if failed", () => {
    expect(
      isOverlapConflict({
        status: "failed",
        runId: "11111111-1111-1111-1111-111111111111",
        errors: [{ message: `duplicate key value violates unique constraint "${OVERLAP_INDEX_NAME}"` }],
      })
    ).toBe(false);
  });

  it("does not flag a succeeded run", () => {
    expect(isOverlapConflict({ status: "succeeded", runId: null, errors: [] })).toBe(false);
  });

  it("does not flag a failed run with no errors", () => {
    expect(isOverlapConflict({ status: "failed", runId: null, errors: [] })).toBe(false);
  });
});
