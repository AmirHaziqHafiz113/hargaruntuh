import { describe, expect, it } from "vitest";

import { interpretRunResultForScheduler } from "./interpret-run-result";

const BASE_OK = {
  status: "ok" as const,
  sourceId: "11111111-1111-1111-1111-111111111111",
  sourceSlug: "local-fixture",
  sourceName: "Cheapskit Local Fixture",
  received: 0,
  processed: 0,
  created: 0,
  updated: 0,
  rejected: 0,
  errorCount: 0,
  dealEvaluation: { status: "skipped" as const },
  moreChunksRemain: false,
};

describe("interpretRunResultForScheduler", () => {
  it("maps source_busy to busy, carrying the in-flight run id", () => {
    expect(
      interpretRunResultForScheduler({
        status: "error",
        reason: "source_busy",
        inFlightRunId: "22222222-2222-2222-2222-222222222222",
      })
    ).toEqual({ outcome: "busy", importRunId: "22222222-2222-2222-2222-222222222222" });
  });

  it("does not roll the schedule backward for a busy source — this function never touches next_run_at at all", () => {
    // The schedule is advanced earlier, by claimSourceSchedule, before this
    // function is ever called — asserting the shape here documents that
    // this mapping has no next_run_at field to roll back in the first place.
    const result = interpretRunResultForScheduler({
      status: "error",
      reason: "source_busy",
      inFlightRunId: null,
    });

    expect(result).not.toHaveProperty("nextRunAt");
  });

  it("a failed import maps to failed — remains scheduled for the next normal interval, not retried immediately", () => {
    expect(
      interpretRunResultForScheduler({ ...BASE_OK, importRunId: "run-1", importStatus: "failed" })
    ).toEqual({ outcome: "failed", importRunId: "run-1" });
  });

  it("a cancelled import maps to cancelled — also remains scheduled normally", () => {
    expect(
      interpretRunResultForScheduler({ ...BASE_OK, importRunId: "run-2", importStatus: "cancelled" })
    ).toEqual({ outcome: "cancelled", importRunId: "run-2" });
  });

  it("a succeeded import maps to succeeded", () => {
    expect(
      interpretRunResultForScheduler({ ...BASE_OK, importRunId: "run-3", importStatus: "succeeded" })
    ).toEqual({ outcome: "succeeded", importRunId: "run-3" });
  });

  it("any other pre-flight rejection maps to not_runnable, distinct from busy", () => {
    expect(
      interpretRunResultForScheduler({ status: "error", reason: "source_inactive", inFlightRunId: null })
    ).toEqual({ outcome: "not_runnable", importRunId: null });

    expect(
      interpretRunResultForScheduler({
        status: "error",
        reason: "source_environment_blocked",
        inFlightRunId: null,
      })
    ).toEqual({ outcome: "not_runnable", importRunId: null });
  });
});
