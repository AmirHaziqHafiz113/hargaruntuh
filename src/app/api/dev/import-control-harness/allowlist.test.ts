import { describe, expect, it } from "vitest";

import { actionRequiresRunId, HARNESS_ACTIONS, isHarnessAction } from "./allowlist";

describe("isHarnessAction", () => {
  it("accepts every documented action", () => {
    for (const action of HARNESS_ACTIONS) {
      expect(isHarnessAction(action)).toBe(true);
    }
  });

  it("rejects an unknown action name", () => {
    expect(isHarnessAction("run-ingestion")).toBe(false);
    expect(isHarnessAction("delete-everything")).toBe(false);
    expect(isHarnessAction("")).toBe(false);
  });

  it("rejects non-string input", () => {
    expect(isHarnessAction(123)).toBe(false);
    expect(isHarnessAction(null)).toBe(false);
    expect(isHarnessAction(undefined)).toBe(false);
    expect(isHarnessAction({ action: "cleanup" })).toBe(false);
  });
});

describe("actionRequiresRunId", () => {
  it("requires a runId for exactly the four run-scoped actions", () => {
    expect(actionRequiresRunId("heartbeat")).toBe(true);
    expect(actionRequiresRunId("inspect")).toBe(true);
    expect(actionRequiresRunId("worker-finish-success")).toBe(true);
    expect(actionRequiresRunId("worker-finish-cancelled")).toBe(true);
  });

  it("does not require a runId for setup/cleanup actions", () => {
    expect(actionRequiresRunId("setup-fresh")).toBe(false);
    expect(actionRequiresRunId("setup-stale")).toBe(false);
    expect(actionRequiresRunId("cleanup")).toBe(false);
  });
});
