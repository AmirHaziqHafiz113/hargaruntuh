import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  runDueSourcesMock,
  recordSchedulerTickMock,
  processDueSocialPostsMock,
  runQueuedManualCollectionsMock,
  recoverStaleWebsiteRunsMock,
  runDueDealWatchPagesMock,
  runDueWebsiteDealVerificationsMock,
} = vi.hoisted(() => ({
  runDueSourcesMock: vi.fn(),
  recordSchedulerTickMock: vi.fn(),
  processDueSocialPostsMock: vi.fn(),
  runQueuedManualCollectionsMock: vi.fn(),
  recoverStaleWebsiteRunsMock: vi.fn(),
  runDueDealWatchPagesMock: vi.fn(),
  runDueWebsiteDealVerificationsMock: vi.fn(),
}));

vi.mock("./run-due-sources", () => ({ runDueSources: runDueSourcesMock }));
vi.mock("./run-queued-manual-collections", () => ({ runQueuedManualCollections: runQueuedManualCollectionsMock }));
vi.mock("./recover-stale-website-runs", () => ({ recoverStaleWebsiteRuns: recoverStaleWebsiteRunsMock }));
vi.mock("./run-due-deal-watch-pages", () => ({ runDueDealWatchPages: runDueDealWatchPagesMock }));
vi.mock("./run-due-website-deal-verifications", () => ({ runDueWebsiteDealVerifications: runDueWebsiteDealVerificationsMock }));
vi.mock("@/operations/monitoring/scheduler-tick-recorder", () => ({ recordSchedulerTick: recordSchedulerTickMock }));
vi.mock("@/social/publishing/outbox-service", () => ({ processDueSocialPosts: processDueSocialPostsMock }));

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";

const OK_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, due: 0, claimed: 0, started: 0, succeeded: 0, failed: 0, cancelled: 0, busy: 0, notRunnable: 0, errors: 0, results: [] },
};

const OK_QUEUED_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] },
};

const OK_RECOVERY_RESULT = { status: "ok" as const, summary: { checked: 0, recovered: 0 } };

const OK_WATCH_RESULT = {
  status: "ok" as const,
  summary: { checked: 0, unchanged: 0, baselined: 0, changed: 0, errors: 0, candidatesInspected: 0, candidatesFilteredOut: 0, handedOff: 0, results: [] },
};

const OK_VERIFICATION_RESULT = {
  status: "ok" as const,
  summary: {
    checked: 0,
    watch: 0,
    rejected: 0,
    failed: 0,
    inconclusive: 0,
    notEligible: 0,
    errors: 0,
    aiJudgeCalls: 0,
    aiJudgeStrong: 0,
    aiJudgeWatch: 0,
    aiJudgeIgnore: 0,
    dealsActivated: 0,
    dealsExpired: 0,
    results: [],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  runDueSourcesMock.mockResolvedValue(OK_RESULT);
  recordSchedulerTickMock.mockResolvedValue(undefined);
  processDueSocialPostsMock.mockResolvedValue(undefined);
  runQueuedManualCollectionsMock.mockResolvedValue(OK_QUEUED_RESULT);
  recoverStaleWebsiteRunsMock.mockResolvedValue(OK_RECOVERY_RESULT);
  runDueDealWatchPagesMock.mockResolvedValue(OK_WATCH_RESULT);
  runDueWebsiteDealVerificationsMock.mockResolvedValue(OK_VERIFICATION_RESULT);
});

describe("handleCloudflareScheduledEvent — ordering (task: wire the watcher into the scheduler)", () => {
  it("runs recovery, then queued/manual work, then due deal-watch pages, then due website deal verification, then recurring source processing, then social publishing", async () => {
    const order: string[] = [];
    recoverStaleWebsiteRunsMock.mockImplementation(async () => {
      order.push("stale-recovery");

      return OK_RECOVERY_RESULT;
    });
    runQueuedManualCollectionsMock.mockImplementation(async () => {
      order.push("queued-collections");

      return OK_QUEUED_RESULT;
    });
    runDueDealWatchPagesMock.mockImplementation(async () => {
      order.push("deal-watcher");

      return OK_WATCH_RESULT;
    });
    runDueWebsiteDealVerificationsMock.mockImplementation(async () => {
      order.push("deal-verification");

      return OK_VERIFICATION_RESULT;
    });
    runDueSourcesMock.mockImplementation(async () => {
      order.push("ingestion");

      return OK_RESULT;
    });
    processDueSocialPostsMock.mockImplementation(async () => {
      order.push("social");
    });

    await handleCloudflareScheduledEvent();

    expect(order).toEqual(["stale-recovery", "queued-collections", "deal-watcher", "deal-verification", "ingestion", "social"]);
  });
});

describe("handleCloudflareScheduledEvent — website deal verification pass (Step 1 Part 31)", () => {
  it("runs the website deal verification pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runDueWebsiteDealVerificationsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the verification pass rejects", async () => {
    runDueWebsiteDealVerificationsMock.mockRejectedValue(new Error("verification pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — deal watcher pass (task: wire watcher into scheduler)", () => {
  it("runs the deal watcher pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runDueDealWatchPagesMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the watcher pass rejects", async () => {
    runDueDealWatchPagesMock.mockRejectedValue(new Error("watcher pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the watcher pass reports its own internal error", async () => {
    runDueDealWatchPagesMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — social publishing failure does not break ingestion scheduler", () => {
  it("still completes normally when processDueSocialPosts rejects", async () => {
    processDueSocialPostsMock.mockRejectedValue(new Error("social publishing exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runDueSourcesMock).toHaveBeenCalledTimes(1);
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when processDueSocialPosts throws synchronously", async () => {
    processDueSocialPostsMock.mockImplementation(() => {
      throw new Error("sync boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("still calls processDueSocialPosts even when source ingestion itself reports an error", async () => {
    runDueSourcesMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await handleCloudflareScheduledEvent();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — queued manual collections (Website 'Collect Products' async flow)", () => {
  it("runs the queued-manual-collections pass on every tick", async () => {
    await handleCloudflareScheduledEvent();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs social publishing when the queued-manual-collections pass rejects", async () => {
    runQueuedManualCollectionsMock.mockRejectedValue(new Error("queued pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);
    expect(recordSchedulerTickMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the queued-manual-collections pass reports its own internal error", async () => {
    runQueuedManualCollectionsMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});

describe("handleCloudflareScheduledEvent — stale website run recovery (production incident self-healing)", () => {
  it("runs the stale-recovery pass on every tick, before claiming queued requests", async () => {
    await handleCloudflareScheduledEvent();

    expect(recoverStaleWebsiteRunsMock).toHaveBeenCalledTimes(1);
  });

  it("still completes normally and still runs the rest of the tick when the recovery pass rejects", async () => {
    recoverStaleWebsiteRunsMock.mockRejectedValue(new Error("recovery pass exploded"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);
    expect(processDueSocialPostsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("still completes normally when the recovery pass reports its own internal error", async () => {
    recoverStaleWebsiteRunsMock.mockResolvedValue({ status: "error" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(handleCloudflareScheduledEvent()).resolves.toBeUndefined();

    expect(runQueuedManualCollectionsMock).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});
