import { describe, expect, it } from "vitest";

import { isStaleImportRun } from "./stale";

const NOW = new Date("2026-08-27T12:00:00.000Z");

function minutesAgo(minutes: number): string {
  return new Date(NOW.getTime() - minutes * 60 * 1000).toISOString();
}

describe("isStaleImportRun", () => {
  it("running with a heartbeat 5 minutes ago is not stale", () => {
    expect(
      isStaleImportRun({ status: "running", startedAt: minutesAgo(40), heartbeatAt: minutesAgo(5) }, NOW)
    ).toBe(false);
  });

  it("running with a heartbeat 31 minutes ago is stale", () => {
    expect(
      isStaleImportRun({ status: "running", startedAt: minutesAgo(45), heartbeatAt: minutesAgo(31) }, NOW)
    ).toBe(true);
  });

  it("running with no heartbeat, started 31 minutes ago is stale", () => {
    expect(isStaleImportRun({ status: "running", startedAt: minutesAgo(31), heartbeatAt: null }, NOW)).toBe(
      true
    );
  });

  it("running with no heartbeat, started 5 minutes ago is not stale", () => {
    expect(isStaleImportRun({ status: "running", startedAt: minutesAgo(5), heartbeatAt: null }, NOW)).toBe(
      false
    );
  });

  it("queued 31 minutes ago is stale", () => {
    expect(isStaleImportRun({ status: "queued", startedAt: minutesAgo(31), heartbeatAt: null }, NOW)).toBe(
      true
    );
  });

  it("queued 5 minutes ago is not stale", () => {
    expect(isStaleImportRun({ status: "queued", startedAt: minutesAgo(5), heartbeatAt: null }, NOW)).toBe(
      false
    );
  });

  it("a succeeded run 5 days old is never stale", () => {
    expect(
      isStaleImportRun(
        { status: "succeeded", startedAt: new Date(NOW.getTime() - 5 * 24 * 60 * 60 * 1000).toISOString(), heartbeatAt: null },
        NOW
      )
    ).toBe(false);
  });

  it("a failed run with an ancient heartbeat is never stale", () => {
    expect(isStaleImportRun({ status: "failed", startedAt: minutesAgo(90), heartbeatAt: minutesAgo(90) }, NOW)).toBe(
      false
    );
  });

  it("a cancelled run is never stale", () => {
    expect(isStaleImportRun({ status: "cancelled", startedAt: minutesAgo(90), heartbeatAt: null }, NOW)).toBe(
      false
    );
  });

  it("exactly at the 30-minute boundary is not yet stale (strictly greater-than)", () => {
    expect(isStaleImportRun({ status: "running", startedAt: minutesAgo(30), heartbeatAt: minutesAgo(30) }, NOW)).toBe(
      false
    );
  });
});
