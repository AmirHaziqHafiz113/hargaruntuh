/**
 * The 42-request hard ceiling, proven against the REAL request meter (not the reservation counter):
 * variable-cost product fallback, tail reserve, exactly-42 safety, refusal of request 43, and counter semantics.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  loadDueProductFallbackTargets: vi.fn(),
  inspectFilterVerifyAndCreate: vi.fn(),
  loadKnownListingPrices: vi.fn(),
  runDueSources: vi.fn(),
  loadCandidateSources: vi.fn(),
  findDueDedicatedSource: vi.fn(),
  recordSchedulerTick: vi.fn(),
  processDueSocialPosts: vi.fn(),
  runQueuedManualCollections: vi.fn(),
  recoverStaleWebsiteRuns: vi.fn(),
  runDueDealWatchPages: vi.fn(),
  runDueWebsiteDealVerifications: vi.fn(),
  flushRetailerFetchUsage: vi.fn(),
  runMarketingPlanner: vi.fn(),
}));

vi.mock("@/watcher/due-product-fallback-targets", () => ({ loadDueProductFallbackTargets: m.loadDueProductFallbackTargets }));
vi.mock("@/watcher/process-watch-target", () => ({ inspectFilterVerifyAndCreate: m.inspectFilterVerifyAndCreate }));
vi.mock("@/ai/deal-verifier/deepseek-verifier", () => ({ createDeepSeekDealVerifier: vi.fn() }));
vi.mock("@/watcher/known-listing-prices", () => ({ loadKnownListingPrices: m.loadKnownListingPrices }));
vi.mock("./run-due-sources", () => ({
  runDueSources: m.runDueSources,
  loadCandidateSources: m.loadCandidateSources,
  findDueDedicatedSource: m.findDueDedicatedSource,
  runDedicatedSource: vi.fn(),
}));
vi.mock("./run-discovery-planning", () => ({ runDiscoveryPlanning: vi.fn() }));
vi.mock("./run-market-intelligence", () => ({ runMarketIntelligence: vi.fn() }));
vi.mock("./run-queued-manual-collections", () => ({ runQueuedManualCollections: m.runQueuedManualCollections }));
vi.mock("./recover-stale-website-runs", () => ({ recoverStaleWebsiteRuns: m.recoverStaleWebsiteRuns }));
vi.mock("./run-due-deal-watch-pages", () => ({ runDueDealWatchPages: m.runDueDealWatchPages }));
vi.mock("./run-due-website-deal-verifications", () => ({ runDueWebsiteDealVerifications: m.runDueWebsiteDealVerifications }));
vi.mock("@/operations/monitoring/scheduler-tick-recorder", () => ({ recordSchedulerTick: m.recordSchedulerTick }));
vi.mock("@/lib/observability/usage-events", () => ({ flushRetailerFetchUsage: m.flushRetailerFetchUsage }));
vi.mock("@/shopee/refresh-queue", () => ({ enqueueDueShopeeRefreshes: vi.fn() }));
vi.mock("@/marketing/planner-service", () => ({ runMarketingPlanner: m.runMarketingPlanner }));
vi.mock("@/social/publishing/outbox-service", () => ({ processDueSocialPosts: m.processDueSocialPosts }));

import { meteredFetch, runWithScheduledEnvelope, SubrequestBudgetExceededError } from "@/lib/observability/request-meter";

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";
import { hasRequestHeadroom, HARD_REQUEST_CEILING, PREFERRED_STOP, TAIL_RESERVE } from "./request-headroom";
import { PRODUCT_FALLBACK_CANDIDATE_WORST_CASE, runDueProductFallbackTargets } from "./run-due-product-fallback-targets";
import { createScheduledInvocationBudget } from "./scheduled-invocation-budget";

const QUIET = new Date(Date.UTC(2026, 9, 20, 12, 3, 30));
const OK = { status: "ok", summary: { checked: 0, due: 0, claimed: 0, started: 0, succeeded: 0, failed: 0, cancelled: 0, busy: 0, notRunnable: 0, errors: 0, results: [] } };

/** Makes `n` metered requests, swallowing a refusal exactly like a real pass that catches its own failures. */
async function spend(n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    try {
      await meteredFetch("https://db.example.test/rest");
    } catch (error) {
      if (!(error instanceof SubrequestBudgetExceededError)) throw error;
    }
  }
}

function target(id: string) {
  return {
    context: { dataSourceId: `s${id}`, sourceSlug: `r${id}`, hostname: `h${id}.test`, marketplaceSlug: `r${id}`, merchantName: `R${id}`, externalMerchantId: `r${id}`, retailerName: `R${id}` },
    target: { discoveredPageId: `p${id}`, url: `https://h${id}.test/p/${id}`, normalizedUrl: `https://h${id}.test/p/${id}` },
  };
}

let logs: string[];

beforeEach(() => {
  vi.clearAllMocks();
  logs = [];
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void logs.push(String(args[0])));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}")));
  m.loadDueProductFallbackTargets.mockImplementation(async () => {
    await spend(1);

    return [target("1"), target("2"), target("3")];
  });
  m.loadKnownListingPrices.mockImplementation(async () => {
    await spend(1);

    return new Map();
  });
  m.inspectFilterVerifyAndCreate.mockImplementation(async () => spend(0));
  m.loadCandidateSources.mockResolvedValue([]);
  m.findDueDedicatedSource.mockReturnValue(null);
  m.runDueSources.mockResolvedValue(OK);
  m.recordSchedulerTick.mockImplementation(async () => spend(2));
  m.processDueSocialPosts.mockResolvedValue(undefined);
  vi.stubEnv("SOCIAL_PUBLISHING_ENABLED", "true");
  m.flushRetailerFetchUsage.mockImplementation(async () => spend(1));
  m.runQueuedManualCollections.mockImplementation(async () => {
    await spend(1);

    return { status: "ok", summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] } };
  });
  m.recoverStaleWebsiteRuns.mockImplementation(async () => {
    await spend(1);

    return { status: "ok", summary: { checked: 0, recovered: 0 } };
  });
  m.runDueDealWatchPages.mockImplementation(async () => {
    await spend(1);

    return { status: "ok", summary: { checked: 0, results: [] } };
  });
  m.runDueWebsiteDealVerifications.mockImplementation(async () => {
    await spend(1);

    return { status: "ok", summary: { checked: 0, results: [] } };
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const tickLine = () => logs.find((line) => line.startsWith("[cron-phase] name=tick")) ?? "";
const actualFromTick = () => Number(/ actualRequests=(\d+)/.exec(tickLine())?.[1]);

describe("hasRequestHeadroom (real meter)", () => {
  it("constants: hard 42, preferred stop 40, tail reserve 6", () => {
    expect(HARD_REQUEST_CEILING).toBe(42);
    expect(PREFERRED_STOP).toBe(40);
    expect(TAIL_RESERVE).toBe(6);
    expect(HARD_REQUEST_CEILING - TAIL_RESERVE).toBeLessThanOrEqual(PREFERRED_STOP);
  });

  it("is permissive outside a meter scope (nothing to measure)", () => {
    expect(hasRequestHeadroom(100)).toBe(true);
  });

  it("exactly 42 is allowed to be reached, 43 is not admitted", async () => {
    await runWithScheduledEnvelope(async () => {
      await spend(10);
      expect(hasRequestHeadroom(26, TAIL_RESERVE)).toBe(true); // 10 + 26 + 6 == 42
      expect(hasRequestHeadroom(27, TAIL_RESERVE)).toBe(false); // would reach 43
      expect(hasRequestHeadroom(32, 0)).toBe(true); // 42 exactly
      expect(hasRequestHeadroom(33, 0)).toBe(false);
    });
  });

  it("an armed meter physically refuses request 43 (it is never sent) while 42 succeed", async () => {
    const fetchSpy = vi.mocked(globalThis.fetch);

    await runWithScheduledEnvelope(async (meter) => {
      meter.arm();

      for (let i = 0; i < 42; i += 1) await meteredFetch("https://db.example.test/x");

      await expect(meteredFetch("https://db.example.test/x")).rejects.toBeInstanceOf(SubrequestBudgetExceededError);
      expect(meter.count).toBe(42);
    });

    expect(fetchSpy).toHaveBeenCalledTimes(42);
  });

  it("the shared reservation budget is also refused when the REAL count leaves no tail room, even if reservations are tiny", async () => {
    await runWithScheduledEnvelope(async () => {
      const budget = createScheduledInvocationBudget();

      await spend(30);

      expect(budget.used).toBe(0);
      expect(budget.canReserve(5)).toBe(true); // 30 + 5 + 6 = 41
      expect(budget.canReserve(7)).toBe(false); // 30 + 7 + 6 = 43 -> refused although used==0 and limit==45
    });
  });
});

describe("product fallback is bounded by live headroom", () => {
  const run = (startAt: number, perCandidate: number | number[]) =>
    runWithScheduledEnvelope(async (meter) => {
      meter.arm();
      await spend(startAt);

      const costs = Array.isArray(perCandidate) ? [...perCandidate] : null;

      m.inspectFilterVerifyAndCreate.mockImplementation(async () => spend(costs ? (costs.shift() ?? 0) : (perCandidate as number)));

      const before = meter.count;
      const result = await runDueProductFallbackTargets(new Date());

      return { result, final: meter.count, spentByPass: meter.count - before };
    });

  it("cheap candidates: all three are processed", async () => {
    const { result, final } = await run(5, 2);

    expect(result.status === "ok" && result.summary.checked).toBe(3);
    expect(result.status === "ok" && result.summary.deferredForHeadroom).toBe(0);
    expect(final).toBeLessThanOrEqual(HARD_REQUEST_CEILING - TAIL_RESERVE);
  });

  it("a candidate that consumes more requests makes the NEXT one skip (deferred, still due) and leaves the tail intact", async () => {
    const { result, final } = await run(8, 15);

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.summary.checked).toBe(1);
    expect(result.summary.deferredForHeadroom).toBe(2);
    expect(final).toBeLessThanOrEqual(HARD_REQUEST_CEILING - TAIL_RESERVE);
  });

  it("never starts a candidate whose worst case would cross the optional ceiling (36)", async () => {
    // 36 - PRODUCT_FALLBACK_CANDIDATE_WORST_CASE is the highest count at which a first candidate may start.
    const edge = HARD_REQUEST_CEILING - TAIL_RESERVE - PRODUCT_FALLBACK_CANDIDATE_WORST_CASE;
    const atEdge = await run(edge - 1, 1); // loadDue spends 1 -> exactly `edge`

    expect(atEdge.result.status === "ok" && atEdge.result.summary.checked).toBeGreaterThan(0);

    const pastEdge = await run(edge, 1);

    expect(pastEdge.result.status === "ok" && pastEdge.result.summary.checked).toBe(0);
    expect(pastEdge.result.status === "ok" && pastEdge.result.summary.deferredForHeadroom).toBe(3);
  });

  it("the pass can never push the invocation above 42, whatever each candidate costs (armed backstop)", async () => {
    for (const cost of [0, 3, 8, 12, 20, 30, 60]) {
      for (const startAt of [0, 5, 12, 20, 30, 38]) {
        const { final } = await run(startAt, cost);

        expect(final).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
      }
    }
  });

  it("learns from measured cost: an expensive first candidate raises the reserve for the next", async () => {
    // First costs 25 (> worst-case estimate of 20). Starting low enough to run it, the next must then be deferred.
    const { result, final } = await run(0, [25, 0, 0]);

    expect(result.status === "ok" && result.summary.checked).toBe(1);
    expect(final).toBeLessThanOrEqual(HARD_REQUEST_CEILING - TAIL_RESERVE);
  });
});

describe("whole foreground tick stays within the real 42 and keeps its tail", () => {
  it("the previously observed shape (variable-cost fallback) now ends <= 42 with health + flush intact", async () => {
    m.runDueDealWatchPages.mockImplementation(async () => {
      await spend(9);

      return { status: "ok", summary: { checked: 1, results: [] } };
    });
    m.inspectFilterVerifyAndCreate.mockImplementation(async () => spend(11));

    await handleCloudflareScheduledEvent(QUIET);

    expect(actualFromTick()).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
    expect(tickLine()).toContain("withinHardLimit=true");
    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
    expect(m.flushRetailerFetchUsage).toHaveBeenCalledTimes(1);
  });

  it("property: for any watcher cost and any fallback candidate cost up to the audited worst case, the tick ends <= 42 AND runs health + flush", async () => {
    for (const watcher of [0, 4, 9, 14, 20, 28]) {
      for (const candidate of [0, 2, 6, 10, 15, PRODUCT_FALLBACK_CANDIDATE_WORST_CASE - 1]) {
        vi.clearAllMocks();
        logs = [];
        m.runDueDealWatchPages.mockImplementation(async () => {
          await spend(watcher);

          return { status: "ok", summary: { checked: 0, results: [] } };
        });
        m.inspectFilterVerifyAndCreate.mockImplementation(async () => spend(candidate));
        m.recordSchedulerTick.mockImplementation(async () => spend(2));
        m.flushRetailerFetchUsage.mockImplementation(async () => spend(1));
        m.loadDueProductFallbackTargets.mockImplementation(async () => {
          await spend(1);

          return [target("1"), target("2"), target("3")];
        });
        m.loadKnownListingPrices.mockImplementation(async () => {
          await spend(1);

          return new Map();
        });
        m.loadCandidateSources.mockResolvedValue([]);
        m.findDueDedicatedSource.mockReturnValue(null);
        m.runDueSources.mockResolvedValue(OK);
        m.runQueuedManualCollections.mockResolvedValue({ status: "ok", summary: { checked: 0, claimed: 0, succeeded: 0, failed: 0, cancelled: 0, errors: 0, results: [] } });
        m.recoverStaleWebsiteRuns.mockResolvedValue({ status: "ok", summary: { checked: 0, recovered: 0 } });
        m.runDueWebsiteDealVerifications.mockResolvedValue({ status: "ok", summary: { checked: 0, results: [] } });
        m.processDueSocialPosts.mockResolvedValue(undefined);

        await handleCloudflareScheduledEvent(QUIET);

        expect(actualFromTick(), `watcher=${watcher} candidate=${candidate}`).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
        expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
        expect(m.flushRetailerFetchUsage).toHaveBeenCalledTimes(1);
      }
    }
  });

  it("an optional phase with no real headroom is skipped deterministically and logged as skipped_request_headroom", async () => {
    m.recoverStaleWebsiteRuns.mockImplementation(async () => {
      await spend(37); // the invocation is already past the optional ceiling

      return { status: "ok", summary: { checked: 0, recovered: 0 } };
    });

    await handleCloudflareScheduledEvent(QUIET);

    expect(logs).toContain("[cron-phase] name=watcher elapsedMs=0 requests=0 outcome=skipped_request_headroom");
    expect(m.runDueDealWatchPages).not.toHaveBeenCalled();
    expect(m.loadDueProductFallbackTargets).not.toHaveBeenCalled();
    expect(tickLine()).toContain("watcher(skipped_request_headroom)");
    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1); // the tail still runs
    expect(actualFromTick()).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
  });

  it("the reservation counter cannot be mistaken for traffic: tick + scheduler lines name them separately", async () => {
    m.inspectFilterVerifyAndCreate.mockImplementation(async () => spend(8));

    await handleCloudflareScheduledEvent(QUIET);

    const reserved = Number(/reservedBudget=(\d+)/.exec(tickLine())?.[1]);

    expect(reserved).toBe(15); // only the two floors were booked ...
    expect(actualFromTick()).toBeGreaterThan(reserved); // ... while real traffic is higher
    expect(logs.find((line) => line.startsWith("[scheduler] reservedBudget="))).toMatch(/\(reservations, not traffic\) actualRequests=\d+ hardLimit=42 actualRemaining=\d+ withinHardLimit=true$/);
    expect(logs.some((line) => line.includes("scheduledSubrequestBudgetUsed"))).toBe(false);
  });
});

describe("Stage 12 marketing planner under the 42-request ceiling (opt-in)", () => {
  const PLANNER_MINUTE = new Date(Date.UTC(2026, 9, 20, 12, 22, 30));

  it("when enabled and admitted, its worst case (12 requests) still leaves the tick within 42", async () => {
    vi.stubEnv("MARKETING_PLANNER_SCHEDULED", "true");
    m.runMarketingPlanner.mockImplementation(async () => spend(12));

    await handleCloudflareScheduledEvent(PLANNER_MINUTE);

    expect(m.runMarketingPlanner).toHaveBeenCalledTimes(1);
    expect(actualFromTick()).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
    expect(m.flushRetailerFetchUsage).toHaveBeenCalledTimes(1);
  });

  it("with no real headroom it is skipped deterministically and logged, and the tail still runs", async () => {
    vi.stubEnv("MARKETING_PLANNER_SCHEDULED", "true");
    m.recoverStaleWebsiteRuns.mockImplementation(async () => {
      await spend(30);

      return { status: "ok", summary: { checked: 0, recovered: 0 } };
    });

    await handleCloudflareScheduledEvent(PLANNER_MINUTE);

    expect(m.runMarketingPlanner).not.toHaveBeenCalled();
    expect(logs).toContain("[cron-phase] name=marketing elapsedMs=0 requests=0 outcome=skipped_request_headroom");
    expect(m.recordSchedulerTick).toHaveBeenCalledTimes(1);
    expect(actualFromTick()).toBeLessThanOrEqual(HARD_REQUEST_CEILING);
  });

  it("disabled (default): zero marketing requests and no planner call", async () => {
    await handleCloudflareScheduledEvent(PLANNER_MINUTE);

    expect(m.runMarketingPlanner).not.toHaveBeenCalled();
  });
});
