import { describe, expect, it } from "vitest";

import { formatSchedulerSummaryLine } from "./log-summary";

describe("formatSchedulerSummaryLine", () => {
  it("renders every aggregate count and no per-source detail", () => {
    const line = formatSchedulerSummaryLine({
      checked: 4,
      due: 2,
      claimed: 2,
      started: 2,
      succeeded: 1,
      failed: 1,
      cancelled: 0,
      busy: 0,
      notRunnable: 0,
      errors: 0,
      results: [
        { sourceId: "x", sourceSlug: "secret-source", sourceName: "Should Not Appear", outcome: "failed", importRunId: null },
      ],
    });

    expect(line).toBe(
      "Cheapskit scheduler: checked=4 due=2 claimed=2 started=2 succeeded=1 failed=1 cancelled=0 busy=0 notRunnable=0 errors=0"
    );
    expect(line).not.toContain("secret-source");
    expect(line).not.toContain("Should Not Appear");
  });
});
