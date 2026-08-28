import { describe, expect, it } from "vitest";

import { isValidUuid } from "./validation";

describe("isValidUuid", () => {
  it("accepts a well-formed UUID", () => {
    expect(isValidUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
  });

  it("rejects a non-UUID string", () => {
    expect(isValidUuid("not-a-uuid")).toBe(false);
  });
});
