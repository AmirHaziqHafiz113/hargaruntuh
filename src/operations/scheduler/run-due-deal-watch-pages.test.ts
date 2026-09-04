import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadDueWatchTargetsMock, processOneWatchTargetMock, createDeepSeekDealVerifierMock } = vi.hoisted(() => ({
  loadDueWatchTargetsMock: vi.fn(),
  processOneWatchTargetMock: vi.fn(),
  createDeepSeekDealVerifierMock: vi.fn(),
}));

vi.mock("@/watcher/due-watch-targets", () => ({ loadDueWatchTargets: loadDueWatchTargetsMock }));
vi.mock("@/watcher/process-watch-target", () => ({ processOneWatchTarget: processOneWatchTargetMock }));
vi.mock("@/ai/deal-verifier/deepseek-verifier", () => ({ createDeepSeekDealVerifier: createDeepSeekDealVerifierMock }));

import { runDueDealWatchPages } from "./run-due-deal-watch-pages";
import { MAX_WATCH_PAGES_PER_TICK, WATCHER_WORK_BUDGET_MS } from "./config";
import {
  createScheduledInvocationBudget,
  PRODUCT_DETAIL_FETCH_RESERVATION,
  WATCH_PAGE_CHECK_RESERVATION,
  WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST,
} from "./scheduled-invocation-budget";

/** useless-second-hub follow-up: the minimum a fresh hub-page admission now requires (9 + 4 + 15). Every test in this file that expects MULTIPLE hub checks to run must supply enough budget for that many full admissions, not just their own actual (mocked, lower) spend. */
const FULL_HUB_ADMISSION_COST = WATCH_PAGE_CHECK_RESERVATION + PRODUCT_DETAIL_FETCH_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST;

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

function emptyAiCounters() {
  return { aiVerifierCalls: 0, aiVerifierVerified: 0, aiVerifierUncertain: 0, aiVerifierInvalid: 0, aiVerifierUnavailable: 0, dealCandidatesCreated: 0 };
}

function unchangedResult() {
  return {
    checkResult: { status: "unchanged" as const, watchUrl: "https://www.example.com/x", productsSeen: 0 },
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    periodicRechecks: 0,
    ...emptyAiCounters(),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  createDeepSeekDealVerifierMock.mockReturnValue({ verify: vi.fn() });
  processOneWatchTargetMock.mockResolvedValue(unchangedResult());
});

describe("runDueDealWatchPages — 3-target cap respected (task item 12)", () => {
  it("never processes more than MAX_WATCH_PAGES_PER_TICK targets even when more are due", async () => {
    const targets = Array.from({ length: MAX_WATCH_PAGES_PER_TICK + 5 }, (_, i) => dueTarget(String(i)));
    loadDueWatchTargetsMock.mockResolvedValue(targets);
    // Enough for every one of the MAX_WATCH_PAGES_PER_TICK admissions this
    // test cares about — the 3-target CAP is what's under test here, never
    // the useless-second-hub follow-up's own budget-driven early stop.
    const scheduledBudget = createScheduledInvocationBudget(MAX_WATCH_PAGES_PER_TICK * FULL_HUB_ADMISSION_COST);

    const result = await runDueDealWatchPages(new Date(), scheduledBudget);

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

describe("runDueDealWatchPages — a fresh DeepSeek DealVerifier is used per target (Step 1 Part 3)", () => {
  it("passes the verifier into processOneWatchTarget", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    const fakeVerifier = { verify: vi.fn() };
    createDeepSeekDealVerifierMock.mockReturnValue(fakeVerifier);

    await runDueDealWatchPages();

    expect(processOneWatchTargetMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      fakeVerifier,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything()
    );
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
        ...emptyAiCounters(),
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

describe("runDueDealWatchPages — aggregates AI-verifier/candidate counters per target (Step 1 Part 32)", () => {
  it("surfaces dealCandidatesCreated/aiVerifier* on a 'changed' outcome", async () => {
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
      aiVerifierCalls: 1,
      aiVerifierVerified: 1,
      aiVerifierUncertain: 0,
      aiVerifierInvalid: 0,
      aiVerifierUnavailable: 0,
      dealCandidatesCreated: 1,
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.dealCandidatesCreated).toBe(1);
    expect(result.summary.aiVerifierCalls).toBe(1);
    expect(result.summary.aiVerifierVerified).toBe(1);
    expect(result.summary.changed).toBe(1);
    expect(result.summary.productsNew).toBe(1);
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
      ...emptyAiCounters(),
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.discountsChanged).toBe(2);
    expect(result.summary.periodicRechecks).toBe(3);
    expect(result.summary.candidatesInspected).toBe(5);
  });

  it("(production-diagnosis follow-up) surfaces aiVerifierRetryDeferred and the post-filter visibility counters on a 'changed' outcome — the exact fields missing from the real production tick summary", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1", "senheng-my")]);
    processOneWatchTargetMock.mockResolvedValue({
      checkResult: {
        status: "changed" as const,
        watchUrl: "https://www.example.com/1",
        productsSeen: 3,
        newUrls: ["https://www.example.com/product/a", "https://www.example.com/product/b", "https://www.example.com/product/c"],
        priceChangedUrls: [],
        discountChangedUrls: [],
        removedUrls: [],
      },
      candidatesInspected: 3,
      candidatesFilteredOut: 0,
      periodicRechecks: 0,
      aiVerifierCalls: 0,
      aiVerifierVerified: 0,
      aiVerifierUncertain: 0,
      aiVerifierInvalid: 0,
      aiVerifierUnavailable: 0,
      aiVerifierSkippedUnchanged: 0,
      aiVerifierRetryDeferred: 3,
      noIngestibleListing: 0,
      factualIngestionFailed: 0,
      manualTakeover: 0,
      dealCandidatesCreated: 0,
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    // This is the exact real production shape: candidatesInspected=3,
    // filteredOut=0, every OTHER AI counter at 0 — but now
    // aiVerifierRetryDeferred visibly accounts for all 3, instead of the
    // pipeline silently dropping them with no counter anywhere.
    expect(result.summary.candidatesInspected).toBe(3);
    expect(result.summary.filteredOut).toBe(0);
    expect(result.summary.aiVerifierCalls).toBe(0);
    expect(result.summary.aiVerifierRetryDeferred).toBe(3);
  });

  it("periodic recheck activity is still surfaced on an UNCHANGED outcome — the exact gap task item 4 exists to close", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    processOneWatchTargetMock.mockResolvedValue({
      checkResult: { status: "unchanged" as const, watchUrl: "https://www.example.com/hot-deals", productsSeen: 24 },
      candidatesInspected: 3,
      candidatesFilteredOut: 1,
      periodicRechecks: 3,
      ...emptyAiCounters(),
    });

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.unchanged).toBe(1);
    expect(result.summary.periodicRechecks).toBe(3);
    expect(result.summary.candidatesInspected).toBe(3);
  });
});

function resultWith(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    checkResult: { status: "unchanged" as const, watchUrl: "https://www.example.com/x", productsSeen: 0 },
    candidatesInspected: 0,
    candidatesFilteredOut: 0,
    filterUnavailable: 0,
    filterNoCurrentPrice: 0,
    filterNoReferenceOrPrevious: 0,
    filterPriceNotLower: 0,
    filterBelowThreshold: 0,
    periodicRechecks: 0,
    detailInspectionsDeferred: 0,
    dealsExpired: 0,
    ...emptyAiCounters(),
    ...overrides,
  };
}

describe("runDueDealWatchPages — shared per-tick DetailInspectionBudget across targets (CPU-limit hardening follow-up Part 13/19)", () => {
  it("passes the SAME DetailInspectionBudget instance to every due target this tick, not a fresh one per target", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2"), dueTarget("3")]);
    processOneWatchTargetMock.mockResolvedValue(resultWith());
    const scheduledBudget = createScheduledInvocationBudget(3 * FULL_HUB_ADMISSION_COST);

    await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(3);
    const budgets = processOneWatchTargetMock.mock.calls.map((call) => call[5]);

    expect(budgets[0]).toBe(budgets[1]);
    expect(budgets[1]).toBe(budgets[2]);
  });

  it("aggregates detailInspectionsDeferred across every target and sets workBudgetReached=true when any work was deferred this tick", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2")]);
    processOneWatchTargetMock
      .mockResolvedValueOnce(resultWith({ detailInspectionsDeferred: 2 }))
      .mockResolvedValueOnce(resultWith({ detailInspectionsDeferred: 3 }));

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.detailInspectionsDeferred).toBe(5);
    expect(result.summary.workBudgetReached).toBe(true);
  });

  it("workBudgetReached=false when no target deferred any work this tick — the normal, non-CPU-limited case", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    processOneWatchTargetMock.mockResolvedValue(resultWith({ detailInspectionsDeferred: 0 }));

    const result = await runDueDealWatchPages();

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.workBudgetReached).toBe(false);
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
        filterUnavailable: 0,
        filterNoCurrentPrice: 0,
        filterNoReferenceOrPrevious: 0,
        filterPriceNotLower: 0,
        filterBelowThreshold: 0,
        periodicRechecks: 0,
        detailInspectionsDeferred: 0,
        workBudgetReached: false,
        dealEvaluationsDeferred: 0,
        scheduledWorkBudgetReached: false,
        aiVerifierCalls: 0,
        aiVerifierVerified: 0,
        aiVerifierUncertain: 0,
        aiVerifierInvalid: 0,
        aiVerifierUnavailable: 0,
        aiVerifierSkippedUnchanged: 0,
        aiVerifierRetryDeferred: 0,
        noIngestibleListing: 0,
        factualIngestionFailed: 0,
        manualTakeover: 0,
        dealCandidatesCreated: 0,
        dealsExpired: 0,
        results: [],
      },
    });
  });
});

describe("runDueDealWatchPages — expensiveWorkBudget is composed with the shared ScheduledInvocationBudget (subrequest-exhaustion hardening, whole-invocation follow-up)", () => {
  it("an evaluation admitted by processOneWatchTarget spends from BOTH the local and the shared budget, and the shared budget's own limit still gates admission once exhausted", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1")]);
    // Room for exactly ONE full hub admission (useless-second-hub follow-up:
    // 9 + 4 + 15) — this mocked target only actually spends 9 (hub) + 15
    // (evaluation), leaving the 4-unit detail-fetch headroom untouched since
    // processOneWatchTarget itself is mocked here.
    const scheduledBudget = createScheduledInvocationBudget(FULL_HUB_ADMISSION_COST);

    let capturedBudget: { canEvaluate(): boolean; recordEvaluation(): void } | undefined;

    processOneWatchTargetMock.mockImplementation(
      async (_context, _target, _verifier, _sample, _noPrice, _detail, _verifierDecision, _preCallExit, expensiveWorkBudget) => {
        capturedBudget = expensiveWorkBudget;

        // Mirrors what process-watch-target.ts itself does: check, then
        // record, one real evaluation.
        expect(expensiveWorkBudget.canEvaluate()).toBe(true);
        expensiveWorkBudget.recordEvaluation();

        return unchangedResult();
      }
    );

    await runDueDealWatchPages(new Date(), scheduledBudget);

    expect(scheduledBudget.used).toBe(WATCH_PAGE_CHECK_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
    expect(scheduledBudget.remaining).toBe(PRODUCT_DETAIL_FETCH_RESERVATION);
    // The SAME composed budget instance, now reflecting the spend, would
    // refuse a second evaluation — proving the shared ceiling, not just the
    // local per-tick count, is what's actually enforced.
    expect(capturedBudget?.canEvaluate()).toBe(false);
  });

  it("useless-second-hub follow-up: a SECOND target's watch-page check is never even started once an earlier target's own evaluation has spent the shared budget below the 28-unit full-path admission threshold", async () => {
    loadDueWatchTargetsMock.mockResolvedValue([dueTarget("1"), dueTarget("2")]);
    // Room for exactly ONE full hub admission (9 + 4 + 15 = 28) — the first
    // target's mocked evaluation spends 9 (hub) + 15 (evaluation) = 24,
    // leaving only 4, short of the 28 a second hub's own admission now
    // requires. This is the exact production waste the follow-up closes: a
    // prior design would have started the second hub's watch-page check
    // regardless, only to find no room left for ANY of its own products.
    const scheduledBudget = createScheduledInvocationBudget(FULL_HUB_ADMISSION_COST);

    processOneWatchTargetMock.mockImplementationOnce(
      async (_context, _target, _verifier, _sample, _noPrice, _detail, _verifierDecision, _preCallExit, expensiveWorkBudget) => {
        expensiveWorkBudget.recordEvaluation();

        return unchangedResult();
      }
    );

    await runDueDealWatchPages(new Date(), scheduledBudget);

    // Only the first target's watch-page check ever ran — the second was
    // never attempted at all, never marked failed, simply absent from the
    // results (left due for the next tick).
    expect(processOneWatchTargetMock).toHaveBeenCalledTimes(1);
    expect(scheduledBudget.used).toBe(WATCH_PAGE_CHECK_RESERVATION + WATCHER_EXPENSIVE_EVALUATION_RESERVED_COST);
    expect(scheduledBudget.remaining).toBe(PRODUCT_DETAIL_FETCH_RESERVATION);
    expect(scheduledBudget.canReserve(FULL_HUB_ADMISSION_COST)).toBe(false);
  });
});
