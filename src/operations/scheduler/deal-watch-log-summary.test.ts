import { describe, expect, it } from "vitest";

import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine, formatDealWatchTickSummaryLine } from "./deal-watch-log-summary";

describe("formatDealWatchStartLogLine — concise per-target start log (task item 7)", () => {
  it("is a single line naming the source and watch URL", () => {
    const line = formatDealWatchStartLogLine("senheng-my", "https://www.example.com/hot-deals");

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("senheng-my");
    expect(line).toContain("https://www.example.com/hot-deals");
  });
});

describe("formatDealWatchTargetLogLine — concise structured per-target log (task item 7)", () => {
  it("is a single line including every required field", () => {
    const line = formatDealWatchTargetLogLine({
      sourceSlug: "senheng-my",
      watchUrl: "https://www.example.com/hot-deals",
      status: "changed",
      linksAdded: 2,
      candidatesInspected: 2,
      candidatesFilteredOut: 1,
      handedOff: 1,
      durationMs: 734,
    });

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("status=changed");
    expect(line).toContain("linksAdded=2");
    expect(line).toContain("candidatesInspected=2");
    expect(line).toContain("candidatesFilteredOut=1");
    expect(line).toContain("handedOff=1");
    expect(line).toContain("durationMs=734");
  });

  it("includes the failure reason only when the status is error", () => {
    const errorLine = formatDealWatchTargetLogLine({
      sourceSlug: "senheng-my",
      watchUrl: "https://www.example.com/hot-deals",
      status: "error",
      linksAdded: 0,
      candidatesInspected: 0,
      candidatesFilteredOut: 0,
      handedOff: 0,
      durationMs: 120,
      failureReason: "timeout",
    });
    const unchangedLine = formatDealWatchTargetLogLine({
      sourceSlug: "senheng-my",
      watchUrl: "https://www.example.com/hot-deals",
      status: "unchanged",
      linksAdded: 0,
      candidatesInspected: 0,
      candidatesFilteredOut: 0,
      handedOff: 0,
      durationMs: 50,
    });

    expect(errorLine).toContain("reason=timeout");
    expect(unchangedLine).not.toContain("reason=");
  });

  it("never contains a newline, even for a real-looking failure reason", () => {
    const line = formatDealWatchTargetLogLine({
      sourceSlug: "senheng-my",
      watchUrl: "https://www.example.com/hot-deals",
      status: "error",
      linksAdded: 0,
      candidatesInspected: 0,
      candidatesFilteredOut: 0,
      handedOff: 0,
      durationMs: 10,
      failureReason: "network_error",
    });

    expect(line.includes("\n")).toBe(false);
  });
});

describe("formatDealWatchTickSummaryLine — one aggregate line per tick", () => {
  it("is a single line summarizing the whole tick", () => {
    const line = formatDealWatchTickSummaryLine({
      checked: 3,
      unchanged: 1,
      baselined: 1,
      changed: 1,
      errors: 0,
      candidatesInspected: 2,
      candidatesFilteredOut: 1,
      handedOff: 1,
      results: [],
    });

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("checked=3");
    expect(line).toContain("baselined=1");
    expect(line).toContain("handedOff=1");
  });
});
