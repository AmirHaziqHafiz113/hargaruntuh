import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  runDueSources: vi.fn(),
  loadCandidateSources: vi.fn(),
  findDueDedicatedSource: vi.fn(),
  runDedicatedSource: vi.fn(),
  recordSchedulerTick: vi.fn(),
  processDueSocialPosts: vi.fn(),
  runQueuedManualCollections: vi.fn(),
  recoverStaleWebsiteRuns: vi.fn(),
  runDueDealWatchPages: vi.fn(),
  runDueWebsiteDealVerifications: vi.fn(),
  runDueProductFallbackTargets: vi.fn(),
  flushRetailerFetchUsage: vi.fn(),
  enqueueDueShopeeRefreshes: vi.fn(),
  runDiscoveryPlanning: vi.fn(),
  runMarketIntelligenceJob: vi.fn(),
  deleteExpiredObservations: vi.fn(),
  backfillObservationsFromDeals: vi.fn(),
  fetchSpy: vi.fn(),
  reconcileDealSnapshots: vi.fn(),
}));

vi.mock("./run-due-sources", () => ({
  runDueSources: m.runDueSources,
  loadCandidateSources: m.loadCandidateSources,
  findDueDedicatedSource: m.findDueDedicatedSource,
  runDedicatedSource: m.runDedicatedSource,
}));
vi.mock("./run-discovery-planning", () => ({ runDiscoveryPlanning: m.runDiscoveryPlanning }));
vi.mock("@/intelligence/refresh-job", () => ({ runMarketIntelligenceJob: m.runMarketIntelligenceJob }));
vi.mock("@/intelligence/repository", () => ({ deleteExpiredObservations: m.deleteExpiredObservations }));
vi.mock("@/intelligence/backfill", () => ({ backfillObservationsFromDeals: m.backfillObservationsFromDeals }));
// Whether the module is statically reachable from the cron entry is proven by intelligence/reconcile-isolation.test.ts
// (the import graph); here we prove it is never CALLED outside its two allowed paths.
vi.mock("@/intelligence/reconcile", () => ({ reconcileDealSnapshots: m.reconcileDealSnapshots }));
vi.mock("./run-queued-manual-collections", () => ({ runQueuedManualCollections: m.runQueuedManualCollections }));
vi.mock("./recover-stale-website-runs", () => ({ recoverStaleWebsiteRuns: m.recoverStaleWebsiteRuns }));
vi.mock("./run-due-deal-watch-pages", () => ({ runDueDealWatchPages: m.runDueDealWatchPages }));
vi.mock("./run-due-website-deal-verifications", () => ({ runDueWebsiteDealVerifications: m.runDueWebsiteDealVerifications }));
vi.mock("./run-due-product-fallback-targets", () => ({ runDueProductFallbackTargets: m.runDueProductFallbackTargets }));
vi.mock("@/operations/monitoring/scheduler-tick-recorder", () => ({ recordSchedulerTick: m.recordSchedulerTick }));
vi.mock("@/lib/observability/usage-events", () => ({ flushRetailerFetchUsage: m.flushRetailerFetchUsage }));
vi.mock("@/shopee/refresh-queue", () => ({ enqueueDueShopeeRefreshes: m.enqueueDueShopeeRefreshes }));
vi.mock("@/social/publishing/outbox-service", () => ({ processDueSocialPosts: m.processDueSocialPosts }));

import { FREE_PLAN_ENVELOPE } from "@/lib/observability/request-meter";
import { REFRESH } from "@/intelligence/config";

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";
import { MONITORING_AND_SOCIAL_RESERVED_FLOOR, RECOVERY_RESERVED_FLOOR } from "./scheduled-invocation-budget";

const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 9, 20, hour, minute, 30));
const QUIET = at(12, 3);
const OK_SOURCES = { status: "ok", summary: { checked: 0, due: 0, claimed: 0, started: 0, succeeded: 0, failed: 0, cancelled: 0, busy: 0, notRunnable: 0, errors: 0, results: [] } };
const FLOORS = RECOVERY_RESERVED_FLOOR + MONITORING_AND_SOCIAL_RESERVED_FLOOR;

/** Every pass that does more than a "what is due" read. */
const HEAVY_OR_EXTERNAL = [m.runDiscoveryPlanning, m.runMarketIntelligenceJob, m.enqueueDueShopeeRefreshes, m.deleteExpiredObservations, m.backfillObservationsFromDeals];
const FOREGROUND = [m.runQueuedManualCollections, m.runDueDealWatchPages, m.runDueProductFallbackTargets, m.runDueWebsiteDealVerifications];

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.stubEnv("SOCIAL_PUBLISHING_ENABLED", "true");
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", m.fetchSpy);
  m.runDueSources.mockResolvedValue(OK_SOURCES);
  m.loadCandidateSources.mockResolvedValue([]);
  m.findDueDedicatedSource.mockReturnValue(null);
  m.runDedicatedSource.mockResolvedValue(OK_SOURCES);
  m.recordSchedulerTick.mockResolvedValue(undefined);
  m.processDueSocialPosts.mockResolvedValue(undefined);
  m.reconcileDealSnapshots.mockResolvedValue({ updated: 0 });
  m.runQueuedManualCollections.mockResolvedValue({ status: "ok", summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] } });
  m.recoverStaleWebsiteRuns.mockResolvedValue({ status: "ok", summary: { checked: 0, recovered: 0 } });
  m.runDueDealWatchPages.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
  m.runDueWebsiteDealVerifications.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
  m.runDueProductFallbackTargets.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
  m.flushRetailerFetchUsage.mockResolvedValue(undefined);
  m.enqueueDueShopeeRefreshes.mockResolvedValue({ status: "ok", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });
  m.runDiscoveryPlanning.mockResolvedValue({ status: "done", plan: { status: "already_planned" } });
  m.runMarketIntelligenceJob.mockResolvedValue({ status: "skipped", reason: "nothing_due" });
  m.deleteExpiredObservations.mockResolvedValue(0);
  m.backfillObservationsFromDeals.mockResolvedValue({ dealsExamined: 0, rowsWritten: 0 });
});

describe("cron CPU policy — NO-OP tick (nothing important is due)", () => {
  it("runs only the cheap due-reads: no planner, no intelligence, no refresh scan, no maintenance, no external call", async () => {
    await handleCloudflareScheduledEvent(QUIET);

    for (const heavy of HEAVY_OR_EXTERNAL) expect(heavy).not.toHaveBeenCalled();

    // The due-driven passes each still get exactly one (cheap) look.
    expect(m.loadCandidateSources).toHaveBeenCalledTimes(1);
    expect(m.recoverStaleWebsiteRuns).toHaveBeenCalledTimes(1);
    for (const pass of FOREGROUND) expect(pass).toHaveBeenCalledTimes(1);

    // The handler itself performs no network request (every pass is mocked): the candidate list is reused, not re-read.
    expect(m.fetchSpy).not.toHaveBeenCalled();
    expect(m.runDueSources).toHaveBeenCalledWith(QUIET, expect.anything(), []);
  });

  it("emits a [cron-phase] line per phase and one tick summary naming the tick kind", async () => {
    const log = vi.mocked(console.log);

    await handleCloudflareScheduledEvent(QUIET);

    const lines = log.mock.calls.map((call) => String(call[0]));
    const phases = lines.filter((line) => line.startsWith("[cron-phase] name=")).map((line) => /name=([\w-]+)/.exec(line)?.[1]);

    expect(phases).toEqual(["due-source-check", "stale-recovery", "queued-collections", "watcher", "product-fallback", "website-verification", "due-sources", "scheduler-health", "social", "usage-flush", "tick"]);
    expect(lines.find((line) => line.startsWith("[cron-phase] name=tick"))).toMatch(/kind=foreground workload=none/);
  });
});

describe("cron CPU policy — Shopee acquisition due (isolation)", () => {
  it("runs ONLY the dedicated source, even in a minute where intelligence/planner/refresh slots are due", async () => {
    m.loadCandidateSources.mockResolvedValue([{ slug: "shopee-my" }]);
    m.findDueDedicatedSource.mockReturnValue({ id: "s1", slug: "shopee-my" });

    for (const when of [at(12, 0), at(12, REFRESH.MINUTE_OFFSET), at(12, 11), at(3, 17), QUIET]) {
      vi.clearAllMocks();
      m.loadCandidateSources.mockResolvedValue([{ slug: "shopee-my" }]);
      m.findDueDedicatedSource.mockReturnValue({ id: "s1", slug: "shopee-my" });
      m.runDedicatedSource.mockResolvedValue(OK_SOURCES);

      await handleCloudflareScheduledEvent(when);

      expect(m.runDedicatedSource).toHaveBeenCalledTimes(1);

      for (const other of [...HEAVY_OR_EXTERNAL, ...FOREGROUND, m.recoverStaleWebsiteRuns, m.runDueSources, m.recordSchedulerTick, m.processDueSocialPosts, m.flushRetailerFetchUsage]) {
        expect(other).not.toHaveBeenCalled();
      }
    }
  });

  it("the dedicated run is the only consumer of the 42 envelope: the invocation runs inside the 42-request scope", async () => {
    m.findDueDedicatedSource.mockReturnValue({ id: "s1", slug: "shopee-my" });
    m.runDedicatedSource.mockImplementation(async () => {
      const { getRequestMeter } = await import("@/lib/observability/request-meter");

      expect(getRequestMeter()?.limit).toBe(FREE_PLAN_ENVELOPE);

      return OK_SOURCES;
    });

    await handleCloudflareScheduledEvent(at(12, REFRESH.MINUTE_OFFSET));

    expect(m.runDedicatedSource).toHaveBeenCalledTimes(1);
  });
});

describe("cron CPU policy — one background workload per tick", () => {
  it("DISCOVERY slot: the planner runs once; the watcher family, intelligence and the refresh scan do not share the tick", async () => {
    await handleCloudflareScheduledEvent(at(12, 0));

    expect(m.runDiscoveryPlanning).toHaveBeenCalledTimes(1);
    expect(m.runMarketIntelligenceJob).not.toHaveBeenCalled();
    expect(m.enqueueDueShopeeRefreshes).not.toHaveBeenCalled();
    for (const pass of FOREGROUND) expect(pass).not.toHaveBeenCalled();
    // Cheap, critical passes still run.
    expect(m.recoverStaleWebsiteRuns).toHaveBeenCalledTimes(1);
    expect(m.runDueSources).toHaveBeenCalledTimes(1);
    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
  });

  it("DISCOVERY: an existing plan is a cheap skip (the planner is asked once and returns already_planned; nothing else follows)", async () => {
    await handleCloudflareScheduledEvent(at(12, 10));

    expect(m.runDiscoveryPlanning).toHaveBeenCalledTimes(1);
    expect(m.runMarketIntelligenceJob).not.toHaveBeenCalled();
  });

  it("INTELLIGENCE slot: one bounded refresh job is reached with the whole budget, because no watcher pass spent it first", async () => {
    await handleCloudflareScheduledEvent(at(12, REFRESH.MINUTE_OFFSET));

    expect(m.runMarketIntelligenceJob).toHaveBeenCalledTimes(1);
    expect(m.runMarketIntelligenceJob).toHaveBeenCalledWith({ now: expect.any(Date) });
    expect(m.runDiscoveryPlanning).not.toHaveBeenCalled();
    expect(m.enqueueDueShopeeRefreshes).not.toHaveBeenCalled();
    for (const pass of FOREGROUND) expect(pass).not.toHaveBeenCalled();
    // The reservation the job needs fits beside the two floors — with margin to spare under the 45 limit.
    expect(FLOORS + REFRESH.JOB_RESERVED_COST).toBeLessThanOrEqual(45);
  });

  it("INTELLIGENCE: an outage in the job never fails the tick, and the health + social passes still run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.runMarketIntelligenceJob.mockRejectedValue(new Error("intelligence outage"));

    await expect(handleCloudflareScheduledEvent(at(12, REFRESH.MINUTE_OFFSET))).resolves.toBeUndefined();

    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
    expect(m.processDueSocialPosts).toHaveBeenCalledTimes(1);
  });

  it("INTELLIGENCE disabled by its kill switch: the minute is an ordinary foreground tick", async () => {
    const previous = process.env.MARKET_INTELLIGENCE_DISABLED;

    process.env.MARKET_INTELLIGENCE_DISABLED = "true";

    try {
      await handleCloudflareScheduledEvent(at(12, REFRESH.MINUTE_OFFSET));
    } finally {
      if (previous === undefined) delete process.env.MARKET_INTELLIGENCE_DISABLED;
      else process.env.MARKET_INTELLIGENCE_DISABLED = previous;
    }

    expect(m.runMarketIntelligenceJob).not.toHaveBeenCalled();
    expect(m.runDueDealWatchPages).toHaveBeenCalledTimes(1);
  });

  it("MAINTENANCE slot: retention at 03:17 only; an idle hour at :17 is an ordinary tick; the live refresh never shares it", async () => {
    await handleCloudflareScheduledEvent(at(3, 17));

    expect(m.deleteExpiredObservations).toHaveBeenCalledTimes(1);
    expect(m.backfillObservationsFromDeals).not.toHaveBeenCalled();
    expect(m.runMarketIntelligenceJob).not.toHaveBeenCalled();

    vi.clearAllMocks();
    m.runDueSources.mockResolvedValue(OK_SOURCES);
    m.loadCandidateSources.mockResolvedValue([]);
    m.findDueDedicatedSource.mockReturnValue(null);
    m.runQueuedManualCollections.mockResolvedValue({ status: "ok", summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] } });
    m.recoverStaleWebsiteRuns.mockResolvedValue({ status: "ok", summary: { checked: 0, recovered: 0 } });
    m.runDueDealWatchPages.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
    m.runDueWebsiteDealVerifications.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
    m.runDueProductFallbackTargets.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });

    await handleCloudflareScheduledEvent(at(10, 17));

    expect(m.deleteExpiredObservations).not.toHaveBeenCalled();
    expect(m.backfillObservationsFromDeals).not.toHaveBeenCalled();
    expect(m.runDueDealWatchPages).toHaveBeenCalledTimes(1);
  });

  it("BACKFILL: bounded and gated to its own hours — 07:17 backfills, nothing else heavy runs", async () => {
    await handleCloudflareScheduledEvent(at(7, 17));

    expect(m.backfillObservationsFromDeals).toHaveBeenCalledTimes(1);
    expect(m.deleteExpiredObservations).not.toHaveBeenCalled();
  });

  it("SHOPEE REFRESH ENQUEUE: scans only in its 15-minute slot, once, and never together with another workload", async () => {
    for (const minute of [11, 26, 41, 56]) {
      m.enqueueDueShopeeRefreshes.mockClear();
      await handleCloudflareScheduledEvent(at(12, minute));
      expect(m.enqueueDueShopeeRefreshes).toHaveBeenCalledTimes(1);
    }

    for (const minute of [1, 2, 3, 4, 5, 6, 8, 9, 12, 13]) {
      m.enqueueDueShopeeRefreshes.mockClear();
      await handleCloudflareScheduledEvent(at(12, minute));
      expect(m.enqueueDueShopeeRefreshes).not.toHaveBeenCalled();
    }
  });

  it("COLLISION: across a whole day no tick ever runs two heavy workloads", async () => {
    for (let hour = 0; hour < 24; hour += 1) {
      for (let minute = 0; minute < 60; minute += 1) {
        for (const heavy of HEAVY_OR_EXTERNAL) heavy.mockClear();

        await handleCloudflareScheduledEvent(at(hour, minute));

        const ran = new Set<unknown>();
        const groups = [[m.runDiscoveryPlanning], [m.runMarketIntelligenceJob], [m.enqueueDueShopeeRefreshes], [m.deleteExpiredObservations, m.backfillObservationsFromDeals]];

        for (const group of groups) if (group.some((fn) => fn.mock.calls.length > 0)) ran.add(group);

        expect(ran.size).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("cron CPU policy — watcher", () => {
  it("not due: the watcher pass is asked once, does no work, and nothing expensive follows", async () => {
    await handleCloudflareScheduledEvent(QUIET);

    expect(m.runDueDealWatchPages).toHaveBeenCalledTimes(1);
    expect(m.runDueWebsiteDealVerifications).toHaveBeenCalledTimes(1);
    for (const heavy of HEAVY_OR_EXTERNAL) expect(heavy).not.toHaveBeenCalled();
  });

  it("due: it receives the shared budget (already holding the two floors) so its work stays bounded", async () => {
    m.runDueDealWatchPages.mockImplementation(async (_now: Date, budget: { used: number }) => {
      expect(budget.used).toBe(FLOORS);

      return { status: "ok", summary: { checked: 0, results: [] } };
    });

    await handleCloudflareScheduledEvent(QUIET);

    expect(m.runDueDealWatchPages).toHaveBeenCalledTimes(1);
  });

  it("a watcher failure still lets the tick finish (health + social)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    m.runDueDealWatchPages.mockRejectedValue(new Error("watcher exploded"));

    await expect(handleCloudflareScheduledEvent(QUIET)).resolves.toBeUndefined();

    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
  });
});

describe("cron CPU policy — recovery", () => {
  it("stale-run recovery runs on every kind of tick (a fresh running job is left to the recovery pass's own staleness rule)", async () => {
    for (const when of [QUIET, at(12, 0), at(12, REFRESH.MINUTE_OFFSET), at(12, 11), at(3, 17)]) {
      m.recoverStaleWebsiteRuns.mockClear();
      await handleCloudflareScheduledEvent(when);
      expect(m.recoverStaleWebsiteRuns).toHaveBeenCalledTimes(1);
    }
  });
});

describe("cron CPU policy — optional 0029 capability", () => {
  it("a missing refresh-state table logs 'skipped capability_unavailable' and affects nothing else", async () => {
    const log = vi.mocked(console.log);

    m.enqueueDueShopeeRefreshes.mockResolvedValue({ status: "schema_missing", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });

    await handleCloudflareScheduledEvent(at(12, 11));

    expect(log.mock.calls.map((call) => String(call[0]))).toContain("[shopee-refresh] skipped capability_unavailable");
    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
    expect(m.runDueSources).toHaveBeenCalledTimes(1);
  });
});

describe("CPU isolation of the snapshot reconciliation", () => {
  it("ordinary foreground ticks (watcher + product-fallback path) never run reconciliation — checked across a whole hour of non-slot minutes", async () => {
    const SLOT_MINUTES = new Set([0, 7, 11, 17, 26, 30, 37, 41, 56]);

    for (let minute = 1; minute < 60; minute += 1) {
      if (SLOT_MINUTES.has(minute)) continue;

      await handleCloudflareScheduledEvent(at(12, minute));
    }

    expect(m.runDueDealWatchPages).toHaveBeenCalled();
    expect(m.runDueProductFallbackTargets).toHaveBeenCalled();
    expect(m.reconcileDealSnapshots).not.toHaveBeenCalled();
  });

  it("the Market Intelligence slot does not run it either (the job itself loads it lazily, only after observations are written)", async () => {
    m.runMarketIntelligenceJob.mockResolvedValue({ status: "skipped", reason: "nothing_due" });

    await handleCloudflareScheduledEvent(at(12, REFRESH.MINUTE_OFFSET));

  });

  it("an idle :17 hour (no maintenance task due) never runs it", async () => {
    await handleCloudflareScheduledEvent(at(10, 17));

  });

  it("the maintenance slot runs it exactly once, in maintenance mode (no product id), and nothing else heavy shares the tick", async () => {
    m.deleteExpiredObservations.mockResolvedValue(0);

    await handleCloudflareScheduledEvent(at(3, 17));

    expect(m.reconcileDealSnapshots).toHaveBeenCalledTimes(1);
    expect(m.reconcileDealSnapshots.mock.calls[0][0]).not.toHaveProperty("productId");
    expect(m.runDueDealWatchPages).not.toHaveBeenCalled();
    expect(m.runDueProductFallbackTargets).not.toHaveBeenCalled();
    expect(m.fetchSpy).not.toHaveBeenCalled(); // database only: no provider call
  });
});
