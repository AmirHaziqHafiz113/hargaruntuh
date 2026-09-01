import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadDueWatchTargetsMock, processOneWatchTargetMock, handOffDealWatchCandidatesMock } = vi.hoisted(() => ({
  loadDueWatchTargetsMock: vi.fn(),
  processOneWatchTargetMock: vi.fn(),
  handOffDealWatchCandidatesMock: vi.fn(),
}));

vi.mock("@/watcher/due-watch-targets", () => ({ loadDueWatchTargets: loadDueWatchTargetsMock }));
vi.mock("@/watcher/process-watch-target", () => ({ processOneWatchTarget: processOneWatchTargetMock }));
vi.mock("@/watcher/handoff", () => ({ handOffDealWatchCandidates: handOffDealWatchCandidatesMock }));
vi.mock("@/watcher/deal-judge", () => ({ createNoOpDealJudge: () => ({ evaluate: vi.fn() }) }));

import { runDueDealWatchPages } from "./run-due-deal-watch-pages";
import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";

function dueTarget(id: string, sourceSlug = "senheng-my") {
  return {
    target: { discoveredPageId: `page-${id}`, url: `https://www.example.com/${id}`, normalizedUrl: `https://www.example.com/${id}` },
    context: {
      dataSourceId: `source-${id}`,
      sourceSlug,
      hostname: "www.example.com",
      marketplaceSlug: "senheng",
      merchantName: "Senheng",
      externalMerchantId: "senheng",
      retailerName: "Senheng",
    },
  };
}

function unchangedResult() {
  return {
    checkResult: { status: "unchanged" as const, watchUrl: "https://www.example.com/x", productsSeen: 0 },
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    periodicRechecks: 0,
    judged: { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 },
    handedOffListings: [],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  processOneWatchTargetMock.mockResolvedValue(unchangedResult());
});

describe("runDueDealWatchPages — 3-target cap respected (task item 12)", () => {
  it("never processes more than MAX_WATCH_PAGES_PER_TICK targets even when more are due", async () => {
    const targets = Array.from({ length: MAX_WATCH_PAGES_PER_TICK + 5 }, (_, i) => dueTarget(String(i)));
    loadDueWatchTargetsMock.mockResolvedValue(targets);

    const result = await runDueDealWatchPages();

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(MAX_WATCH_PAGES_PER_TICK);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(MAX_WATCH_PAGES_PER_TICK);
  });

  it("requests at most MAX_WATCH_PAGES_PER_TICK rows from the due-target query itself", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([]);

    await runDueDealWatchPages();

    expect(loadDueWatchTargetsMock).toHaveBeenCalledWith(expect.any(Date), MAX_WATCH_PAGES_PER_TICK);
  });
});

describe("runDueDealWatchPages — 40s work budget respected (task item 12)", () => {
  it("stops starting new target checks once the work budget is spent, even with due targets and cap headroom remaining", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2"), dueTarget("3")]);

    const realNow = Date.now();
    let call = 0;

    vi.spyOn(Date, "now").mockImplementation(() => {
      call += 1;

      // Call 1 = tickStartedAt, call 2 = the budget check before the FIRST
      // target (must pass). Every call after that is jumped past the
      // budget, so no second target check is ever started.
      return call <= 2 ? realNow : realNow + WATCHER_WORK_BUDGET_MS + 1;
    });

    const result = await runDueDealWatchPages();

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(1);

    vi.restoreAllMocks();
  });
});

describe("runDueDealWatchPages — one target failure doesn't stop the next (task item 12)", () => {
  it("continues processing remaining due targets after one target throws unexpectedly", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2")]);
    processOneWatchTargetMock.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce(unchangedResult());
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await runDueDealWatchPages();

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.errors).toBe(1);
    expect(result.summary.checked).toBe(2);

    consoleErrorSpy.mockRestore();
  });

  it("continues to the next target after one target's checkDealWatchPage reports a typed error result (never throws)", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2")]);
    processOneWatchTargetMock
      .mockResolvedValueOnce({
        checkResult: { status: "error" as const, watchUrl: "https://www.example.com/1", reason: "timeout" },
        candidatesInspected: 0,
        candidatesFilteredOut: 0,
        periodicRechecks: 0,
        judged: { IGNORE: 0, WATCH: 0, STRONG_DEAL: 0 },
        handedOffListings: [],
      })
      .mockResolvedValueOnce(unchangedResult());

    const result = await runDueDealWatchPages();

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(2);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.errors).toBe(1);
    expect(result.summary.unchanged).toBe(1);
  });
});

describe("runDueDealWatchPages — hands off qualifying candidates per target", () => {
  it("calls handOffDealWatchCandidates with the target's own listings and sourceSlug", async () => {
    const listing = {
      marketplaceSlug: "senheng",
      externalProductId: "sku-1",
      externalMerchantId: "senheng",
      title: "Widget",
      merchantName: "Senheng",
      currentPrice: 89,
      currency: "MYR",
      productUrl: "https://www.example.com/product/widget",
    };

    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1", "senheng-my")]);
    processOneWatchTargetMock.mockResolvedValue({
      checkResult: {
        status: "changed" as const,
        watchUrl: "https://www.example.com/1",
        productsSeen: 1,
        newUrls: ["https://www.example.com/product/widget"],
        priceChangedUrls: [],
        discountChangedUrls: [],
        removedUrls: [],
      },
      candidatesInspected: 1,
      candidatesFilteredOut: 0,
      periodicRechecks: 0,
      judged: { IGNORE: 0, WATCH: 1, STRONG_DEAL: 0 },
      handedOffListings: [listing],
    });

    const result = await runDueDealWatchPages();

    expect(handOffDealWatchCandidatesMock).toHaveBeenCalledWith({ sourceSlug: "senheng-my" }, [listing]);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.handedOff).toBe(1);
    expect(result.summary.changed).toBe(1);
    expect(result.summary.productsNew).toBe(1);
  });

  it("does not call handOffDealWatchCandidates when a target has nothing to hand off", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    processOneWatchTargetMock.mockResolvedValue(unchangedResult());

    await runDueDealWatchPages();

    expect(handOffDealWatchCandidatesMock).not.toHaveBeenCalled();
  });

  it("surfaces discountsChanged/periodicRechecks on a 'changed' outcome (task's own required example line)", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1", "senheng-my")]);
    processOneWatchTargetMock.mockResolvedValue({
      checkResult: {
        status: "changed" as const,
        watchUrl: "https://www.example.com/hot-deals",
        productsSeen: 24,
        newUrls: [],
        priceChangedUrls: [],
        discountChangedUrls: ["https://www.example.com/product/a", "https://www.example.com/product/b"],
        removedUrls: [],
      },
      candidatesInspected: 5,
      candidatesFilteredOut: 0,
      periodicRechecks: 3,
      judged: { IGNORE: 0, WATCH: 5, STRONG_DEAL: 0 },
      handedOffListings: [],
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.discountsChanged).toBe(2);
    expect(result.summary.periodicRechecks).toBe(3);
    expect(result.summary.candidatesInspected).toBe(5);
  });

  it("periodic recheck activity is still surfaced on an UNCHANGED outcome — the exact gap task item 4 exists to close", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    processOneWatchTargetMock.mockResolvedValue({
      checkResult: { status: "unchanged" as const, watchUrl: "https://www.example.com/hot-deals", productsSeen: 24 },
      candidatesInspected: 3,
      candidatesFilteredOut: 1,
      periodicRechecks: 3,
      judged: { IGNORE: 0, WATCH: 2, STRONG_DEAL: 0 },
      handedOffListings: [],
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.unchanged).toBe(1);
    expect(result.summary.periodicRechecks).toBe(3);
    expect(result.summary.candidatesInspected).toBe(3);
  });
});

describe("runDueDealWatchPages — never throws", () => {
  it("returns status ok with an empty summary when nothing is due", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([]);

    await expect(runDueDealWatchPages()).resolves.toEqual({
      status: "ok",
      summary: {
        checked: 0,
        unchanged: 0,
        baselined: 0,
        changed: 0,
        notWatchable: 0,
        errors: 0,
        productsSeen: 0,
        productsNew: 0,
        pricesChanged: 0,
        discountsChanged: 0,
        productsRemoved: 0,
        candidatesInspected: 0,
        filteredOut: 0,
        periodicRechecks: 0,
        handedOff: 0,
        results: [],
      },
    });
  });
});
