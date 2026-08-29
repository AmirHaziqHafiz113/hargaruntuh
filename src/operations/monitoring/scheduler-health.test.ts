import { describe, expect, it } from "vitest";

import {
  deriveSchedulerHealthStateUpdate,
  deriveSchedulerStatus,
  type SchedulerHealthState,
} from "./scheduler-health";
import type { RunDueSourcesResult, SchedulerSummary } from "@/operations/scheduler/types";

const NOW = new Date("2026-08-28T12:00:00.000Z");

function okResult(overrides: Partial<SchedulerSummary> = {}): RunDueSourcesResult {
  return {
    status: "ok",
    summary: {
      checked: 5,
      due: 3,
      claimed: 3,
      started: 3,
      succeeded: 2,
      failed: 1,
      cancelled: 0,
      busy: 0,
      notRunnable: 0,
      errors: 0,
      results: [],
      ...overrides,
    },
  };
}

const errorResult: RunDueSourcesResult = { status: "error" };

describe("deriveSchedulerHealthStateUpdate", () => {
  it("records a successful tick: refreshes lastTickAt/lastSuccessAt and all counts, leaves prior failure fields untouched", () => {
    const previous: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:55:00.000Z",
      lastSuccessAt: "2026-08-28T11:50:00.000Z",
      lastFailureAt: "2026-08-28T11:45:00.000Z",
      lastFailureSummary: "Scheduler tick failed unexpectedly — see Worker logs for detail.",
      sourcesChecked: 1,
      sourcesDue: 1,
      sourcesClaimed: 1,
      sourcesStarted: 1,
      sourcesSucceeded: 1,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    const result = deriveSchedulerHealthStateUpdate(okResult(), previous, NOW);

    expect(result.lastTickAt).toBe(NOW.toISOString());
    expect(result.lastSuccessAt).toBe(NOW.toISOString());
    expect(result.lastFailureAt).toBe(previous.lastFailureAt);
    expect(result.lastFailureSummary).toBe(previous.lastFailureSummary);
    expect(result.sourcesChecked).toBe(5);
    expect(result.sourcesFailed).toBe(1);
  });

  it("records a failed tick: refreshes lastTickAt/lastFailureAt/lastFailureSummary, leaves lastSuccessAt and counts untouched", () => {
    const previous: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:55:00.000Z",
      lastSuccessAt: "2026-08-28T11:50:00.000Z",
      lastFailureAt: null,
      lastFailureSummary: null,
      sourcesChecked: 5,
      sourcesDue: 3,
      sourcesClaimed: 3,
      sourcesStarted: 3,
      sourcesSucceeded: 2,
      sourcesFailed: 1,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    const result = deriveSchedulerHealthStateUpdate(errorResult, previous, NOW);

    expect(result.lastTickAt).toBe(NOW.toISOString());
    expect(result.lastFailureAt).toBe(NOW.toISOString());
    expect(result.lastFailureSummary).not.toBeNull();
    expect(result.lastSuccessAt).toBe(previous.lastSuccessAt);
    expect(result.sourcesChecked).toBe(previous.sourcesChecked);
  });

  it("handles a null previous state (first-ever tick) without throwing", () => {
    const result = deriveSchedulerHealthStateUpdate(errorResult, null, NOW);

    expect(result.lastSuccessAt).toBeNull();
    expect(result.sourcesChecked).toBe(0);
  });

  it("does not conflate per-source errors within a successful tick with a tick-level failure", () => {
    const previous: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:55:00.000Z",
      lastSuccessAt: "2026-08-28T11:50:00.000Z",
      lastFailureAt: null,
      lastFailureSummary: null,
      sourcesChecked: 0,
      sourcesDue: 0,
      sourcesClaimed: 0,
      sourcesStarted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    const result = deriveSchedulerHealthStateUpdate(okResult({ errors: 2, failed: 2 }), previous, NOW);

    expect(result.lastFailureAt).toBeNull();
    expect(result.errorsCount).toBe(2);
  });
});

describe("deriveSchedulerStatus", () => {
  it("returns unknown when no state has ever been recorded", () => {
    expect(deriveSchedulerStatus(null, NOW)).toBe("unknown");
  });

  it("returns down when the last tick is older than the 15-minute threshold", () => {
    const state: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:40:00.000Z",
      lastSuccessAt: "2026-08-28T11:40:00.000Z",
      lastFailureAt: null,
      lastFailureSummary: null,
      sourcesChecked: 0,
      sourcesDue: 0,
      sourcesClaimed: 0,
      sourcesStarted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    expect(deriveSchedulerStatus(state, NOW)).toBe("down");
  });

  it("returns ok when the last tick is recent and the most recent outcome was success", () => {
    const state: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:58:00.000Z",
      lastSuccessAt: "2026-08-28T11:58:00.000Z",
      lastFailureAt: "2026-08-28T10:00:00.000Z",
      lastFailureSummary: "old failure",
      sourcesChecked: 0,
      sourcesDue: 0,
      sourcesClaimed: 0,
      sourcesStarted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    expect(deriveSchedulerStatus(state, NOW)).toBe("ok");
  });

  it("returns failing when the last tick is recent but the most recent outcome was a failure", () => {
    const state: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:58:00.000Z",
      lastSuccessAt: "2026-08-28T11:50:00.000Z",
      lastFailureAt: "2026-08-28T11:58:00.000Z",
      lastFailureSummary: "recent failure",
      sourcesChecked: 0,
      sourcesDue: 0,
      sourcesClaimed: 0,
      sourcesStarted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    expect(deriveSchedulerStatus(state, NOW)).toBe("failing");
  });

  it("returns failing when the tick has only ever failed (lastSuccessAt still null)", () => {
    const state: SchedulerHealthState = {
      lastTickAt: "2026-08-28T11:58:00.000Z",
      lastSuccessAt: null,
      lastFailureAt: "2026-08-28T11:58:00.000Z",
      lastFailureSummary: "always failing",
      sourcesChecked: 0,
      sourcesDue: 0,
      sourcesClaimed: 0,
      sourcesStarted: 0,
      sourcesSucceeded: 0,
      sourcesFailed: 0,
      sourcesCancelled: 0,
      sourcesBusy: 0,
      sourcesNotRunnable: 0,
      errorsCount: 0,
    };

    expect(deriveSchedulerStatus(state, NOW)).toBe("failing");
  });
});
