import { describe, expect, it } from "vitest";

import { isAuthorizedToRecoverStuckRun } from "./recovery-policy";

describe("isAuthorizedToRecoverStuckRun", () => {
  it("a normal admin cannot recover a stuck run", () => {
    expect(isAuthorizedToRecoverStuckRun("admin")).toBe(false);
  });

  it("a super_admin can recover a stuck run", () => {
    expect(isAuthorizedToRecoverStuckRun("super_admin")).toBe(true);
  });
});
