/**
 * The SCHEDULED (cron) Apify Shopee run, driven end to end through the real
 * handleCloudflareScheduledEvent() -> loadCandidateSources -> claim -> runRegisteredSource -> runIngestion ->
 * real Apify provider/budget guard -> verification pipeline, with only the network faked
 * (src/test-support/fake-edge.ts). A cron event has no edge proxy and no requireAdmin(), so its overhead is
 * derived here from the real code, NOT assumed equal to Run Now: the whole invocation is one 42-request scope.
 *
 * Not covered: the deployed Workers runtime (see request-meter-wiring.test.ts) and a real cron firing.
 */

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

import { createFakeEdge, type FakeEdge, type FakeEdgeOptions } from "@/test-support/fake-edge";

const SOURCE_ID = "00000000-0000-4000-8000-0000000000aa";
const MARKETPLACE_ID = "00000000-0000-4000-8000-0000000000bb";
const ENVELOPE = 42;
const TITLE = "Razer Barracuda X Wireless Gaming Headset";
// Due one hour ago (relative to the real clock the budget guard also uses); the next slot is exactly one interval later.
const DUE_MS = Math.floor((Date.now() - 3_600_000) / 60_000) * 60_000;
const DUE = new Date(DUE_MS).toISOString();
const NEXT_SLOT = new Date(DUE_MS + 1440 * 60_000).toISOString();

const APIFY_ITEM = {
  item_id: 456,
  shop_id: 123,
  name: TITLE,
  price: 100,
  original_price: 150,
  rating: 4.8,
  rating_count: 90,
  url: "https://shopee.com.my/Razer-Barracuda-X-i.123.456",
  image_url: "https://cf.shopee.com.my/file/x.jpg",
  currency: "MYR",
};
const TAVILY_RESULTS = Array.from({ length: 10 }, (_, i) => ({ title: `Razer Barracuda X ${i}`, url: `https://shop${i}.example.my/p/${i}` }));

interface Scenario extends Partial<FakeEdgeOptions> {
  knownRetailers?: boolean;
  /** Already-spent Apify estimated cost this month, as that many 0.15 USD usage rows. */
  priorApifyRuns?: number;
  /** Apify answers HTTP 500 (the request is still counted by the meter). */
  providerFails?: boolean;
  /** Make the Supabase client bypass the metered fetch (the production bug), via a passthrough mock. */
  unmetered?: boolean;
  /** Run the handler N times concurrently (duplicate cron triggers). */
  concurrentTicks?: number;
  sourceOverrides?: Record<string, unknown>;
  /** Run as a manual Run Now (no scheduler trigger) instead of through the cron handler. */
  manual?: boolean;
  /** Extra environment (e.g. the discovery kill switch). */
  extraEnv?: Record<string, string>;
  /** Run the cron handler once per instant, in order, with the clock set to each (a multi-day lifecycle). */
  ticks?: string[];
  /** Freeze the clock (the discovery planner only runs on a tick whose minute is a multiple of 10). */
  now?: string;
}

interface Outcome {
  edge: FakeEdge;
  apifyCalls: number;
  dataSource: Record<string, unknown>;
  runs: Array<Record<string, unknown>>;
  meterCount: number;
  /** External requests made by each handler invocation (when `ticks` is used). */
  tickRequestCounts: number[];
  /** Keywords sent to Apify, in order. */
  apifyKeywords: string[];
  report: { result: string; activated: number; deferred: number } | null;
}

const summaries: string[] = [];

async function runScheduled(label: string, scenario: Scenario = {}): Promise<Outcome> {
  vi.resetModules();
  vi.unstubAllEnvs();

  const nowIso = new Date().toISOString();
  const edge = createFakeEdge({
    apifyItems: [APIFY_ITEM],
    tavilyResults: TAVILY_RESULTS,
    ...scenario,
    seed: {
      data_sources: [
        {
          id: SOURCE_ID,
          slug: "shopee-my",
          name: "Shopee Malaysia",
          marketplace_id: MARKETPLACE_ID,
          source_type: "api",
          is_active: true,
          configuration: {},
          schedule_enabled: true,
          schedule_interval_minutes: 1440,
          next_run_at: DUE,
          ...scenario.sourceOverrides,
        },
        ...(scenario.knownRetailers
          ? [0, 1].map((i) => ({ id: `00000000-0000-4000-8000-0000000001${i}0`, slug: `shop${i}`, name: `Shop ${i}`, marketplace_id: null, source_type: "web-crawl", is_active: true, configuration: { version: 1, rootUrl: `https://shop${i}.example.my/`, hostname: `shop${i}.example.my` } }))
          : []),
      ],
      marketplaces: [{ id: MARKETPLACE_ID, slug: "shopee", name: "Shopee Malaysia" }],
      categories: [{ id: "c-gaming", slug: "gaming" }, { id: "c-electronics", slug: "electronics" }],
      service_usage_events: Array.from({ length: scenario.priorApifyRuns ?? 0 }, (_, i) => ({
        id: 1000 + i,
        service: "apify",
        status: "ok",
        event_count: 1,
        occurred_at: nowIso,
        metadata: { estimatedCostUsd: 0.15 },
      })),
      ...scenario.seed,
    },
  });

  let apifyCalls = 0;
  const apifyKeywords: string[] = [];

  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const host = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).host;

    if (host === "api.apify.com") {
      apifyCalls += 1;

      try {
        apifyKeywords.push(String((JSON.parse(String(init?.body ?? "{}")) as { keyword?: unknown }).keyword));
      } catch {
        apifyKeywords.push("<unparseable>");
      }

      if (scenario.providerFails) {
        return new Response("apify down", { status: 500 });
      }
    }

    return edge.fetch(input, init);
  });
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fake.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "fake-service-key");
  vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
  vi.stubEnv("APIFY_API_TOKEN", "fake-apify-token");
  vi.stubEnv("APIFY_SEARCH_KEYWORD", "gaming headset");
  vi.stubEnv("APIFY_MAX_PRODUCTS", "1");
  vi.stubEnv("SHOPEE_AFFILIATE_ID", "123456");
  vi.stubEnv("DEEPSEEK_API_KEY", "fake-deepseek-key");
  vi.stubEnv("TAVILY_API_KEY", "fake-tavily-key");
  vi.stubEnv("AUTOMATIC_SOCIAL_GENERATION_ENABLED", "");
  for (const [name, value] of Object.entries(scenario.extraEnv ?? {})) {
    vi.stubEnv(name, value);
  }

  const sink = process.env.DUMP_LOGS === "1" ? (...args: unknown[]) => void process.stdout.write(`LOG ${args.map(String).join(" ")}\n`) : () => undefined;

  vi.spyOn(console, "log").mockImplementation(sink);
  vi.spyOn(console, "warn").mockImplementation(sink);
  vi.spyOn(console, "error").mockImplementation(sink);

  if (scenario.unmetered) {
    vi.doMock("@/lib/observability/request-meter", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@/lib/observability/request-meter")>()),
      meteredFetch: (input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init),
    }));
  }

  const { handleCloudflareScheduledEvent } = await import("@/operations/scheduler/cloudflare-scheduled-handler");
  const tickRequestCounts: number[] = [];

  if (scenario.ticks) {
    vi.useFakeTimers({ toFake: ["Date"] });

    for (const instant of scenario.ticks) {
      vi.setSystemTime(new Date(instant));

      const before = edge.count();

      await handleCloudflareScheduledEvent();
      tickRequestCounts.push(edge.count() - before);
    }
  } else if (scenario.manual) {
    const { runWithFreePlanEnvelope } = await import("@/lib/observability/request-meter");
    const { runRegisteredSource } = await import("@/operations/imports/run-source");

    await runWithFreePlanEnvelope(async () => runRegisteredSource(SOURCE_ID));
  } else {
    if (scenario.now) {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date(scenario.now));
    }

    await Promise.all(Array.from({ length: scenario.concurrentTicks ?? 1 }, () => handleCloudflareScheduledEvent()));
  }

  vi.useRealTimers();

  const meterCount = edge.count();

  const runs = (edge.tables.import_runs ?? []) as Array<Record<string, unknown>>;
  const metadata = runs[0]?.metadata as { apifyShopeeVerification?: Outcome["report"] } | undefined;

  summaries.push(
    `${label.padEnd(62)} total=${String(meterCount).padStart(2)} | supabase=${edge.count("supabase") + edge.count("supabase_auth")} apify=${apifyCalls} tavily=${edge.count("tavily")} retailer=${edge.count("retailer")} deepseek=${edge.count("deepseek")} | result=${metadata?.apifyShopeeVerification?.result ?? "n/a"}`
  );

  if (process.env.DUMP_TRAIL === "1") {
    process.stdout.write(`\n--- ${label}\n${edge.requests.map((r, i) => `${String(i + 1).padStart(2)} ${r.service.padEnd(13)} ${r.method.padEnd(5)} ${r.detail}`).join("\n")}\n`);
  }

  return {
    edge,
    apifyCalls,
    tickRequestCounts,
    apifyKeywords,
    dataSource: (edge.tables.data_sources ?? []).find((row) => row.id === SOURCE_ID) as Record<string, unknown>,
    runs,
    meterCount,
    report: metadata?.apifyShopeeVerification ?? null,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("@/lib/observability/request-meter");
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(() => {
  process.stdout.write(`\nSCHEDULED APIFY ENVELOPE (limit ${ENVELOPE}; cron has no proxy/requireAdmin overhead)\n${summaries.join("\n")}\n`);
});

describe("one scheduled Apify Shopee run (cron path)", () => {
  it("activated path: within 42 INCLUDING the candidate load and claim, marked scheduled, observable, social off", async () => {
    const o = await runScheduled("scheduled, credible evidence, ACTIVATED", { knownRetailers: true, retailerPageTitle: TITLE, judgeVerdict: { verdict: "STRONG_DEAL", score: 90, reason: "Great." } });

    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
    expect(o.apifyCalls).toBe(1);
    expect(o.runs).toHaveLength(1);
    expect(o.runs[0]).toMatchObject({ status: "succeeded", items_created: 1 });
    expect((o.runs[0].metadata as Record<string, unknown>).trigger).toBe("scheduled");
    expect(o.report).toMatchObject({ result: "activated", activated: 1 });
    expect(o.edge.tables.deals).toHaveLength(1);
    expect(o.edge.tables.deals[0]).toMatchObject({ status: "active", management_source: "automated" });
    expect(o.edge.tables.social_posts ?? []).toHaveLength(0);
    expect(o.dataSource.next_run_at).toBe(NEXT_SLOT); // advanced one day, BEFORE the run
    expect(o.dataSource.last_scheduled_at).toBeTruthy();
  });

  it("no independent evidence: within 42, listing kept, NO deal, verification block still observable", async () => {
    const o = await runScheduled("scheduled, no independent evidence", { retailerPageTitle: "Logitech G Pro X Headset", judgeVerdict: { verdict: "STRONG_DEAL", score: 95, reason: "x" } });

    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
    expect(o.report).toMatchObject({ result: "insufficient_market_evidence", activated: 0 });
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
    expect(o.edge.tables.listings).toHaveLength(1);
    expect(o.runs[0]).toMatchObject({ status: "succeeded" });
  });

  it("a dedicated tick does nothing else: no watcher/verification/social/other work shares the envelope", async () => {
    const o = await runScheduled("scheduled, dedicated tick isolation", { retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.edge.requests.some((r) => /discovered_pages|social_posts|deal_watch/.test(r.detail))).toBe(false);
  });
});

describe("overlap and duplicate protection", () => {
  it("TWO concurrent cron ticks for the same due occurrence: exactly ONE claim wins, ONE import run, ONE Apify call", async () => {
    const o = await runScheduled("two concurrent ticks", { concurrentTicks: 2, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyCalls).toBe(1);
    expect(o.runs).toHaveLength(1);
  });

  it("an import still running for the source: the scheduled run is 'busy', Apify is NOT called, the day's slot is consumed (no retry loop)", async () => {
    const o = await runScheduled("source already running", {
      seed: { import_runs: [{ id: "run-inflight", data_source_id: SOURCE_ID, status: "running", started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString(), metadata: null }] },
    });

    expect(o.apifyCalls).toBe(0);
    expect(o.runs).toHaveLength(1); // only the pre-existing in-flight row
    expect(o.dataSource.next_run_at).toBe(NEXT_SLOT);
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
  });
});

describe("automatic stale-run recovery before the daily run", () => {
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const runningRow = (heartbeatMinutesAgo: number) => ({
    id: "run-stale",
    data_source_id: SOURCE_ID,
    status: "running",
    started_at: minutesAgo(heartbeatMinutesAgo + 5),
    heartbeat_at: minutesAgo(heartbeatMinutesAgo),
    completed_at: null,
    cancellation_requested_at: null,
    metadata: null,
  });
  const EVIDENCE = { knownRetailers: true, retailerPageTitle: TITLE, judgeVerdict: { verdict: "STRONG_DEAL" as const, score: 90, reason: "Great." } };

  it("a running import stale for >30 min is recovered (cancelled, like the admin button), the due occurrence then runs ONCE, all within 42", async () => {
    const o = await runScheduled("stale run recovered, then daily run", { ...EVIDENCE, seed: { import_runs: [runningRow(45)] } });
    const stale = o.runs.find((r) => r.id === "run-stale");
    const fresh = o.runs.find((r) => r.id !== "run-stale");

    expect(stale).toMatchObject({ status: "cancelled" });
    expect(stale?.completed_at).toBeTruthy();
    expect(stale?.cancellation_requested_at).toBeTruthy();
    expect(fresh).toMatchObject({ status: "succeeded" });
    expect(o.runs.filter((r) => r.status === "running")).toHaveLength(0);
    expect(o.apifyCalls).toBe(1);
    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
    expect(o.dataSource.next_run_at).toBe(NEXT_SLOT); // exactly one slot — recovery never moves or re-queues the schedule

    const freshMetadata = fresh?.metadata as { apifyShopeeVerification?: { result: string } } | undefined;

    const report = freshMetadata?.apifyShopeeVerification as { result: string; activated: number; budget: { used: number; limit: number } } | undefined;

    // Recovery spends ~3 extra requests on this day; the meter-aware verifier answers by trimming OPTIONAL market
    // evidence (never the mandatory tail), so this day may legitimately end insufficient_market_evidence. Whatever
    // it concludes must be consistent: no deal without independent evidence, and never beyond the limit.
    expect(["activated", "insufficient_market_evidence"]).toContain(report?.result);
    expect(report?.budget.used).toBeLessThanOrEqual(report?.budget.limit ?? 0);
    expect((o.edge.tables.deals ?? []).length).toBe(report?.activated);
  });

  it("the recovery is observable: a source_recovered event naming the run, the threshold, and the scheduler as trigger", async () => {
    const o = await runScheduled("stale recovery observable", { seed: { import_runs: [runningRow(45)] }, retailerPageTitle: "Logitech G Pro X Headset" });
    const events = (o.edge.tables.operational_events ?? []).filter((e) => e.event_type === "source_recovered");

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ import_run_id: "run-stale", source_id: SOURCE_ID });
    expect(JSON.stringify(events[0])).toMatch(/scheduler/);
    expect(events[0].metadata).toMatchObject({ trigger: "scheduler", recoveredRunId: "run-stale", staleThresholdMinutes: 30 });
  });

  it("a FRESH running import (heartbeat 10 min ago) is NOT touched: busy, no Apify call, still exactly one running row", async () => {
    const o = await runScheduled("fresh run stays busy", { seed: { import_runs: [runningRow(10)] } });

    expect(o.runs).toHaveLength(1);
    expect(o.runs[0]).toMatchObject({ id: "run-stale", status: "running" });
    expect(o.apifyCalls).toBe(0);
    expect((o.edge.tables.operational_events ?? []).filter((e) => e.event_type === "source_recovered")).toHaveLength(0);
  });

  it("recovery does not retry outside the schedule: a stale run on a source that is NOT due is left alone (no tick, no Apify call)", async () => {
    const o = await runScheduled("stale run, source not due", { sourceOverrides: { next_run_at: new Date(Date.now() + 3_600_000).toISOString() }, seed: { import_runs: [runningRow(45)] } });

    expect(o.apifyCalls).toBe(0);
    expect(o.runs).toHaveLength(1); // no replacement run was created
    // (The fake PostgREST ignores the embedded source_type join, so the unrelated web-crawl recovery pass of a
    // normal tick can touch this row here; in production it is restricted to web-crawl sources. What matters:
    // the dedicated scheduler recovery did not run, and nothing was started.)
    expect((o.edge.tables.operational_events ?? []).filter((e) => (e.metadata as Record<string, unknown> | null)?.trigger === "scheduler")).toHaveLength(0);
  });

  it("TWO concurrent ticks with a stale run: recovered once, ONE new run, ONE Apify call, never two running rows", async () => {
    const o = await runScheduled("two ticks + stale run", { concurrentTicks: 2, seed: { import_runs: [runningRow(45)] }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyCalls).toBe(1);
    expect(o.runs.filter((r) => r.id !== "run-stale")).toHaveLength(1);
    expect(o.runs.filter((r) => r.status === "running")).toHaveLength(0);
    expect((o.edge.tables.operational_events ?? []).filter((e) => e.event_type === "source_recovered")).toHaveLength(1);
  });
});

describe("monthly Apify budget ($4.50, $0.15 per run) still guards scheduled runs", () => {
  it("29 runs already this month (4.35): the 30th scheduled run is allowed", async () => {
    const o = await runScheduled("30th run of the month", { priorApifyRuns: 29, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyCalls).toBe(1);
  });

  it("30 runs already this month (4.50): the 31st run is BLOCKED — no Apify call, no listing, no deal, no immediate retry", async () => {
    const o = await runScheduled("31st run of the month (budget reached)", { priorApifyRuns: 30 });

    expect(o.apifyCalls).toBe(0);
    expect(o.edge.tables.listings ?? []).toHaveLength(0);
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
    expect(o.runs[0]).toMatchObject({ status: "failed" });
    expect(o.dataSource.next_run_at).toBe(NEXT_SLOT);
  });
});

describe("failing safe", () => {
  it("request_meter_blind: when the Supabase client does not go through the meter, the run fails closed BEFORE any Apify call", async () => {
    const o = await runScheduled("meter blind (unmetered client)", { unmetered: true });

    expect(o.apifyCalls).toBe(0);
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
    expect(o.edge.tables.listings ?? []).toHaveLength(0);
    expect(o.runs[0]).toMatchObject({ status: "failed" });
    expect(JSON.stringify(o.edge.tables.import_errors ?? [])).toMatch(/request_meter_blind/);
  });

  it("provider failure: run fails, no listing/deal, social off, schedule advanced (no retry before the next slot)", async () => {
    const o = await runScheduled("Apify provider failure", { providerFails: true });

    expect(o.apifyCalls).toBeLessThanOrEqual(2); // bounded by the provider's own retry policy, never a loop
    expect(o.runs[0]).toMatchObject({ status: "failed" });
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
    expect(o.edge.tables.social_posts ?? []).toHaveLength(0);
    expect(o.dataSource.next_run_at).toBe(NEXT_SLOT);
  });

  it("schedule disabled (the current production state): the tick makes no Apify call and starts no run", async () => {
    const o = await runScheduled("schedule_enabled=false", { sourceOverrides: { schedule_enabled: false } });

    expect(o.apifyCalls).toBe(0);
    expect(o.runs).toHaveLength(0);
  });
});


// ---------------------------------------------------------------------------------------------------------------
// Smart Discovery: the scheduled run hunts the PLANNED target; planning happens on ordinary ticks, never here.
// ---------------------------------------------------------------------------------------------------------------

const TARGET_ID = "00000000-0000-4000-8000-0000000000c1";
const OTHER_TARGET_ID = "00000000-0000-4000-8000-0000000000c2";
const SELECTION_ID = "00000000-0000-4000-8000-0000000000d1";

const discoveryTargets = (overrides: Record<string, unknown> = {}) => [
  { id: TARGET_ID, keyword: "ssd", category: "storage", enabled: true, priority: 50, exploration_weight: 1, source: "seed", created_at: DUE, updated_at: DUE, ...overrides },
  { id: OTHER_TARGET_ID, keyword: "air fryer", category: "home_appliances", enabled: true, priority: 50, exploration_weight: 1, source: "seed", created_at: DUE, updated_at: DUE },
];
const plannedSelection = (overrides: Record<string, unknown> = {}) => ({
  id: SELECTION_ID,
  target_id: TARGET_ID,
  keyword: "ssd",
  category: "storage",
  status: "planned",
  selection_mode: "ai",
  reason: "Explore an under-tested category.",
  strategy: "exploration",
  deterministic_score: 30,
  ranking: [],
  planned_at: DUE,
  consumed_at: null,
  import_run_id: null,
  outcome: null,
  ...overrides,
});
const EVIDENCE_RUN = { knownRetailers: true, retailerPageTitle: TITLE, judgeVerdict: { verdict: "STRONG_DEAL" as const, score: 90, reason: "Great." } };

describe("Smart Discovery — the scheduled acquisition", () => {
  it("hunts the planned target (not APIFY_SEARCH_KEYWORD), records the outcome against the selection and the import run, and stays within 42 — even on the tightest (activated) path", async () => {
    const o = await runScheduled("discovery: planned target, ACTIVATED", { ...EVIDENCE_RUN, seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection()] } });
    const selection = (o.edge.tables.discovery_selections ?? [])[0];

    expect(o.apifyKeywords).toEqual(["ssd"]);
    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
    expect(selection).toMatchObject({ status: "consumed", import_run_id: o.runs[0].id });
    expect(selection.outcome).toMatchObject({ kind: "evaluated", result: "activated", activated: 1 });
    expect(o.edge.tables.deals).toHaveLength(1);
    expect(o.edge.tables.deals[0]).toMatchObject({ status: "active", management_source: "automated" });
    expect(o.edge.tables.social_posts ?? []).toHaveLength(0);
  });

  it("the discovery keyword is what the Apify usage ledger records too (observable: what was searched today)", async () => {
    const o = await runScheduled("discovery: ledger keyword", { seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection()] }, retailerPageTitle: "Logitech G Pro X Headset" });
    const ledger = (o.edge.tables.service_usage_events ?? []).filter((row) => row.service === "apify");

    expect(JSON.stringify(ledger)).toContain("ssd");
  });

  it("static env fallback: with nothing planned the run uses APIFY_SEARCH_KEYWORD and writes nothing to discovery", async () => {
    const o = await runScheduled("discovery: nothing planned", { seed: { discovery_targets: discoveryTargets() }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyKeywords).toEqual(["gaming headset"]);
    expect(o.edge.tables.discovery_selections ?? []).toHaveLength(0);
    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
  });

  it("a planned target that was disabled is ignored: the configured keyword is used and the selection is left alone", async () => {
    const o = await runScheduled("discovery: planned target disabled", { seed: { discovery_targets: discoveryTargets({ enabled: false }), discovery_selections: [plannedSelection()] }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyKeywords).toEqual(["gaming headset"]);
  });

  it("kill switch DISCOVERY_ENGINE_DISABLED=true: the plan is ignored, not read", async () => {
    const o = await runScheduled("discovery: kill switch", { extraEnv: { DISCOVERY_ENGINE_DISABLED: "true" }, seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection()] }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyKeywords).toEqual(["gaming headset"]);
    expect(o.edge.countSupabase("discovery_selections")).toBe(0);
  });

  it("manual Run Now keeps using APIFY_SEARCH_KEYWORD and never consumes the plan", async () => {
    const o = await runScheduled("discovery: manual Run Now", { manual: true, seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection({ selection_mode: "manual" })] }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyKeywords).toEqual(["gaming headset"]);
    expect((o.edge.tables.discovery_selections ?? [])[0]).toMatchObject({ status: "planned" });
    expect(o.edge.countSupabase("discovery_selections")).toBe(0);
  });

  it("a one-time manual override applies once: consumed by its run, so the next lookup finds nothing planned", async () => {
    const o = await runScheduled("discovery: one-time manual override", { seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection({ selection_mode: "manual", reason: "Chosen by an admin (one-time override)." })] }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(o.apifyKeywords).toEqual(["ssd"]);
    expect((o.edge.tables.discovery_selections ?? []).filter((row) => row.status === "planned")).toHaveLength(0);
  });

  it("an operational failure (provider down) leaves the plan unconsumed: it neither rewards nor punishes the target", async () => {
    const o = await runScheduled("discovery: provider failure", { providerFails: true, seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection()] } });

    expect((o.edge.tables.discovery_selections ?? [])[0]).toMatchObject({ status: "planned", outcome: null });
  });

  it("deferred budget in the run is recorded as OPERATIONAL, never as weakness of the target", async () => {
    const o = await runScheduled("discovery: deferred budget run", { seed: { discovery_targets: discoveryTargets(), discovery_selections: [plannedSelection()] }, retailerPageTitle: "Logitech G Pro X Headset" });
    const outcome = (o.edge.tables.discovery_selections ?? [])[0]?.outcome as { kind: string; operational: number; weakOrRejected: number } | null;

    expect(outcome).not.toBeNull();
    if (outcome!.operational > 0) expect(outcome!.kind === "operational" || outcome!.weakOrRejected === 0).toBe(true);
  });
});

describe("Smart Discovery — planning on ordinary ticks", () => {
  const SEEDED = { discovery_targets: discoveryTargets() };
  const idleSource = { next_run_at: "2030-01-01T00:00:00.000Z" }; // not due: ticks are standard ticks
  const tenPast = "2026-10-20T03:10:00.000Z";

  it("on a standard tick whose minute is a multiple of 10 the planner picks the next target (AI-selected), without any Apify call", async () => {
    const o = await runScheduled("planner tick (AI)", { ticks: [tenPast], sourceOverrides: idleSource, seed: SEEDED });
    const planned = (o.edge.tables.discovery_selections ?? []).filter((row) => row.status === "planned");

    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ selection_mode: "ai", strategy: "exploration" });
    expect(["ssd", "air fryer"]).toContain(planned[0].keyword);
    expect(o.edge.countDeepseek("discovery")).toBe(1);
    expect(o.apifyCalls).toBe(0);
    expect(o.tickRequestCounts[0]).toBeLessThanOrEqual(ENVELOPE);
  });

  it("on a tick whose minute is not a multiple of 10 nothing is planned (one cheap check in ten ticks)", async () => {
    const o = await runScheduled("planner tick gate", { ticks: ["2026-10-20T03:07:00.000Z"], sourceOverrides: idleSource, seed: SEEDED });

    expect(o.edge.tables.discovery_selections ?? []).toHaveLength(0);
    expect(o.edge.countDeepseek("discovery")).toBe(0);
  });

  it.each([
    ["DeepSeek HTTP failure", { discoveryHttpFailure: 500 }],
    ["malformed AI output", { discoveryAnswer: () => "definitely not json" }],
    ["AI names a target outside the pool", { discoveryAnswer: () => ({ targetId: "00000000-0000-4000-8000-00000000dead", reason: "x", strategy: "performance" }) }],
  ])("%s -> planning still succeeds with the deterministic leader", async (_name, extra) => {
    const o = await runScheduled("planner fallback", { ticks: [tenPast], sourceOverrides: idleSource, seed: SEEDED, ...extra });
    const planned = (o.edge.tables.discovery_selections ?? []).filter((row) => row.status === "planned");

    expect(planned).toHaveLength(1);
    expect(planned[0]).toMatchObject({ selection_mode: "deterministic" });
    expect(["ssd", "air fryer"]).toContain(planned[0].keyword);
  });

  it("no DeepSeek key: the deterministic leader is planned without calling AI", async () => {
    const o = await runScheduled("planner no AI key", { ticks: [tenPast], sourceOverrides: idleSource, seed: SEEDED, extraEnv: { DEEPSEEK_API_KEY: "" } });

    expect(o.edge.countDeepseek("discovery")).toBe(0);
    expect((o.edge.tables.discovery_selections ?? []).filter((row) => row.status === "planned")[0]).toMatchObject({ selection_mode: "deterministic" });
  });

  it("an already planned target is left alone (one decision per day, no repeat AI call)", async () => {
    const o = await runScheduled("planner already planned", { ticks: [tenPast], sourceOverrides: idleSource, seed: { ...SEEDED, discovery_selections: [plannedSelection()] } });

    expect(o.edge.countDeepseek("discovery")).toBe(0);
    expect((o.edge.tables.discovery_selections ?? []).filter((row) => row.status === "planned")).toHaveLength(1);
  });

  it("the kill switch disables planning", async () => {
    const o = await runScheduled("planner kill switch", { ticks: [tenPast], sourceOverrides: idleSource, seed: SEEDED, extraEnv: { DISCOVERY_ENGINE_DISABLED: "true" } });

    expect(o.edge.tables.discovery_selections ?? []).toHaveLength(0);
  });
});

describe("Smart Discovery — the full lifecycle through the real cron handler", () => {
  it("day 1 run (nothing planned -> env keyword) -> tick plans -> day 2 run hunts the plan and records it -> tick plans a DIFFERENT target; every Apify tick <= 42", async () => {
    const day1 = DUE_MS + 2 * 3_600_000; // the source is due and runs
    const align = (ms: number) => new Date(Math.ceil(ms / 600_000) * 600_000).toISOString();
    const o = await runScheduled("lifecycle", {
      knownRetailers: true,
      retailerPageTitle: TITLE,
      judgeVerdict: { verdict: "STRONG_DEAL", score: 90, reason: "Great." },
      seed: { discovery_targets: discoveryTargets() },
      // The model agrees with the ranking here (picks its top candidate); the engine, not the model, keeps a just-searched target cooling down.
      discoveryAnswer: (ids) => ({ targetId: ids[0], reason: "Best-ranked candidate.", strategy: "performance" }),
      ticks: [
        new Date(day1).toISOString(), //                       dedicated tick, nothing planned -> configured keyword
        align(day1 + 600_000), //                              standard tick -> plans target #1
        new Date(day1 + 1440 * 60_000 + 60_000).toISOString(), // day 2: the source is due again -> hunts the plan
        align(day1 + 1440 * 60_000 + 11 * 60_000), //          standard tick -> plans target #2
      ],
    });
    const selections = (o.edge.tables.discovery_selections ?? []) as Array<Record<string, unknown>>;
    const consumedRows = selections.filter((row) => row.status === "consumed");
    const planned = selections.filter((row) => row.status === "planned");

    expect(o.apifyKeywords).toHaveLength(2);
    expect(o.apifyKeywords[0]).toBe("gaming headset");
    expect(["ssd", "air fryer"]).toContain(o.apifyKeywords[1]);
    expect(consumedRows).toHaveLength(1);
    expect(consumedRows[0].keyword).toBe(o.apifyKeywords[1]);
    expect(consumedRows[0].import_run_id).toBeTruthy();
    expect(planned).toHaveLength(1);
    expect(planned[0].keyword).not.toBe(consumedRows[0].keyword); // the recently searched target is cooling down
    expect(o.tickRequestCounts[0]).toBeLessThanOrEqual(ENVELOPE);
    expect(o.tickRequestCounts[2]).toBeLessThanOrEqual(ENVELOPE);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Price & Market Intelligence: cached evidence in the acquisition, and the metered intelligence refresh job.
// ---------------------------------------------------------------------------------------------------------------

import { buildQueryKey } from "@/intelligence/query-key";
import { extractShopeeProductIdentity } from "@/shopee/product-identity";

const IDENTITY_KEY = buildQueryKey(extractShopeeProductIdentity(TITLE))!;
const cachedRow = (host: string, price: number, overrides: Record<string, unknown> = {}) => ({
  id: Math.floor(Math.random() * 1e9),
  query_key: IDENTITY_KEY,
  product_id: null,
  listing_id: null,
  hostname: host,
  merchant_name: host,
  source_type: "ESTABLISHED_RETAILER",
  product_title: TITLE,
  price,
  currency: "MYR",
  url: `https://${host}/p`,
  availability: "in_stock",
  identity_confidence: "HIGH",
  variant_safety: "likely_same_variant",
  evidence_quality: "MEDIUM",
  is_official_rrp: false,
  evidence_source: "retail_acquisition",
  observed_at: new Date().toISOString(),
  observed_day: new Date().toISOString().slice(0, 10),
  expires_at: new Date(Date.now() + 14 * 86_400_000).toISOString(),
  ...overrides,
});

describe("Price intelligence in the scheduled Shopee acquisition", () => {
  it("accepted live evidence is PERSISTED for the next run (provenance, quality, variant safety) — one optional write", async () => {
    const o = await runScheduled("intelligence: live evidence persisted", { ...EVIDENCE_RUN });
    const rows = (o.edge.tables.market_price_observations ?? []) as Array<Record<string, unknown>>;

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows[0]).toMatchObject({ query_key: IDENTITY_KEY, evidence_source: "retail_acquisition", currency: "MYR" });
    expect(o.edge.countSupabase("market_price_observations", "POST")).toBe(1);
    expect(o.meterCount).toBeLessThanOrEqual(ENVELOPE);
  });

  it("FRESH CACHED observations (collected on earlier days) satisfy the independent-evidence requirement: no Tavily search, no retailer fetch, activated, well inside 42", async () => {
    const o = await runScheduled("intelligence: cached evidence reused", {
      judgeVerdict: { verdict: "STRONG_DEAL", score: 90, reason: "Great." },
      seed: { market_price_observations: [cachedRow("shop-a.example.my", 285), cachedRow("shop-b.example.my", 290), cachedRow("shop-c.example.my", 295)] },
    });

    expect(o.edge.count("tavily")).toBe(0);
    expect(o.edge.count("retailer")).toBe(0);
    expect(o.report).toMatchObject({ result: "activated", activated: 1 });
    expect(o.edge.tables.deals[0]).toMatchObject({ status: "active", management_source: "automated" });
    expect((o.edge.tables.deals[0].reason as Record<string, unknown>).priceIntelligence).toMatchObject({ safeForAutomatedActivation: true, marketRetailerCount: 3 });
    expect(o.meterCount).toBeLessThan(40);
  });

  it("STALE cached observations do not count (and the run falls back to its normal live behaviour)", async () => {
    const stale = (host: string, price: number) => cachedRow(host, price, { observed_at: new Date(Date.now() - 40 * 86_400_000).toISOString(), observed_day: new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10) });
    const o = await runScheduled("intelligence: stale cache ignored", { retailerPageTitle: "Logitech G Pro X Headset", seed: { market_price_observations: [stale("shop-a.example.my", 285), stale("shop-b.example.my", 290), stale("shop-c.example.my", 295)] } });

    expect(o.report?.result).not.toBe("activated");
    expect(o.edge.count("tavily")).toBe(1);
  });

  it("cached evidence for a DIFFERENT variant is not reused", async () => {
    const o = await runScheduled("intelligence: other-variant cache ignored", {
      retailerPageTitle: "Logitech G Pro X Headset",
      seed: { market_price_observations: ["a", "b", "c"].map((h, i) => cachedRow(`shop-${h}.example.my`, 285 + i, { product_title: "Razer Barracuda X Wireless Gaming Headset 2TB" })) },
    });

    expect(o.report?.result).not.toBe("activated");
  });

  it("seller original price + NO market evidence + no history still cannot activate (the Cheapskit rule survives Stage 11)", async () => {
    const o = await runScheduled("intelligence: seller price only", { apifyItems: [{ ...APIFY_ITEM, price: 50, original_price: 159 }], tavilyResults: [], judgeVerdict: { verdict: "STRONG_DEAL", score: 100, reason: "69% off!" } });

    expect(o.edge.tables.deals ?? []).toHaveLength(0);
    expect(o.edge.count("deepseek")).toBe(0);
    expect(o.report).toMatchObject({ result: "insufficient_market_evidence" });
  });

  it("every acquisition's diagnostics (reference source, confidence, safety, observation counts) are in the stored verification report", async () => {
    const o = await runScheduled("intelligence: diagnostics recorded", { retailerPageTitle: "Logitech G Pro X Headset" });
    const candidate = (o.report as unknown as { candidates: Array<{ intelligence?: Record<string, unknown> }> }).candidates[0];

    expect(candidate.intelligence).toMatchObject({ safeForAutomatedActivation: false, referenceSource: expect.any(String), historyQuality: "insufficient" });
  });
});

describe("Price intelligence refresh job (scheduled, metered)", () => {
  const tick = "2026-10-20T10:07:00.000Z"; // minute 07 of a 30-minute cycle
  const seeds = () => ({
    products: [{ id: "prod-1", name: TITLE, brand: "razer" }],
    listings: [{ id: "listing-seed", product_id: "prod-1", first_seen_at: "2026-10-18T00:00:00.000Z", is_active: true, title: TITLE }],
  });
  const idle = { next_run_at: "2030-01-01T00:00:00.000Z" };

  it("refreshes ONE product's retailer observations on an ordinary tick, persists them, records the attempt — and the whole invocation stays within 42", async () => {
    const o = await runScheduled("intelligence job tick", { ticks: [tick], sourceOverrides: idle, knownRetailers: true, retailerPageTitle: TITLE, seed: seeds() });

    expect(o.tickRequestCounts[0]).toBeLessThanOrEqual(ENVELOPE);
    expect(o.edge.count("tavily")).toBe(1);
    expect((o.edge.tables.market_price_observations ?? []).length).toBeGreaterThanOrEqual(2);
    const stateRow = (o.edge.tables.market_intelligence_state ?? [])[0] as { product_id: string; last_result: string };

    expect(stateRow.product_id).toBe("prod-1");
    // The run summary rides on the same single attempt upsert (no extra request) and records the metered request count.
    const { parseRunDiagnostics } = await import("@/intelligence/run-diagnostics");

    expect(parseRunDiagnostics(stateRow.last_result)).toMatchObject({ outcome: "observations_written", withinHardLimit: true, accepted: 3 });
    expect(o.apifyCalls).toBe(0);
  });

  it("does not run on other ticks, and never when the kill switch is set", async () => {
    const off = await runScheduled("intelligence job gate", { ticks: ["2026-10-20T10:08:00.000Z"], sourceOverrides: idle, seed: seeds() });
    const killed = await runScheduled("intelligence job kill switch", { ticks: [tick], sourceOverrides: idle, seed: seeds(), extraEnv: { MARKET_INTELLIGENCE_DISABLED: "true" } });

    expect(off.edge.count("tavily")).toBe(0);
    expect(killed.edge.count("tavily")).toBe(0);
  });

  it("an acquisition outage records a failed attempt (back-off) and changes no deal", async () => {
    const o = await runScheduled("intelligence job outage", { ticks: [tick], sourceOverrides: idle, tavilyResults: [], retailerPageTitle: "Logitech G Pro X Headset", seed: seeds() });

    expect((o.edge.tables.market_intelligence_state ?? [])[0]).toMatchObject({ product_id: "prod-1", consecutive_failures: 1 });
    expect(o.edge.tables.deals ?? []).toHaveLength(0);
  });
});
