import { describe, expect, it } from "vitest";

import { formatDealWatchStartLogLine, formatDealWatchTargetLogLine, formatDealWatchTickSummaryLine } from "./deal-watch-log-summary";
import type { DealWatchTargetOutcome } from "./run-due-deal-watch-pages";

function outcome(overrides: Partial<DealWatchTargetOutcome> = {}): DealWatchTargetOutcome {
  return {
    sourceSlug: "senheng-my",
    watchUrl: "https://www.example.com/hot-deals",
    status: "changed",
    productsSeen: 20,
    productsNew: 2,
    pricesChanged: 1,
    discountsChanged: 0,
    productsRemoved: 0,
    candidatesInspected: 3,
    filteredOut: 1,
    periodicRechecks: 0,
    handedOff: 2,
    judged: { IGNORE: 0, WATCH: 1, STRONG_DEAL: 1 },
    durationMs: 734,
    ...overrides,
  };
}

describe("formatDealWatchStartLogLine — concise per-target start log (task item 12)", () => {
  it("is a single line naming the source and watch URL", () => {
    const line = formatDealWatchStartLogLine("senheng-my", "https://www.example.com/hot-deals");

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("senheng-my");
    expect(line).toContain("https://www.example.com/hot-deals");
  });
});

describe("formatDealWatchTargetLogLine — replaces the old ambiguous log (task item 12)", () => {
  it("reports every required field on one line", () => {
    const line = formatDealWatchTargetLogLine(outcome());

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("status=changed");
    expect(line).toContain("productsSeen=20");
    expect(line).toContain("productsNew=2");
    expect(line).toContain("pricesChanged=1");
    expect(line).toContain("discountsChanged=0");
    expect(line).toContain("productsRemoved=0");
    expect(line).toContain("periodicRechecks=0");
    expect(line).toContain("candidatesInspected=3");
    expect(line).toContain("filteredOut=1");
    expect(line).toContain("handedOff=2");
    expect(line).toContain("durationMs=734");
  });

  it("reports discountsChanged and periodicRechecks — task's own required example line", () => {
    const line = formatDealWatchTargetLogLine(
      outcome({ productsSeen: 24, productsNew: 0, pricesChanged: 0, discountsChanged: 2, periodicRechecks: 3, candidatesInspected: 5 })
    );

    expect(line).toContain("productsSeen=24");
    expect(line).toContain("productsNew=0");
    expect(line).toContain("pricesChanged=0");
    expect(line).toContain("discountsChanged=2");
    expect(line).toContain("periodicRechecks=3");
    expect(line).toContain("candidatesInspected=5");
  });

  it("supports every V2 status, including not_watchable", () => {
    const line = formatDealWatchTargetLogLine(
      outcome({ status: "not_watchable", productsSeen: 0, productsNew: 0, pricesChanged: 0, candidatesInspected: 0, filteredOut: 0, handedOff: 0, reason: "URL reads as an informational/utility page" })
    );

    expect(line).toContain("status=not_watchable");
    expect(line).toContain("reason=URL reads as an informational/utility page");
  });

  it("includes the reason only when set", () => {
    const withoutReason = formatDealWatchTargetLogLine(outcome({ status: "unchanged" }));

    expect(withoutReason).not.toContain("reason=");
  });

  it("never contains a newline", () => {
    const line = formatDealWatchTargetLogLine(outcome({ status: "error", reason: "network_error" }));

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
      notWatchable: 0,
      errors: 0,
      productsSeen: 40,
      productsNew: 2,
      pricesChanged: 1,
      discountsChanged: 2,
      productsRemoved: 0,
      candidatesInspected: 3,
      filteredOut: 1,
      periodicRechecks: 1,
      handedOff: 2,
      results: [],
    });

    expect(line.split("\n")).toHaveLength(1);
    expect(line).toContain("checked=3");
    expect(line).toContain("baselined=1");
    expect(line).toContain("notWatchable=0");
    expect(line).toContain("discountsChanged=2");
    expect(line).toContain("periodicRechecks=1");
    expect(line).toContain("handedOff=2");
  });
});
