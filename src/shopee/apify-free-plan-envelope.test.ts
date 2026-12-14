/**
 * Cloudflare Workers Free allows 50 EXTERNAL subrequests per invocation. The
 * Apify Shopee "Run Now" path is held to an envelope of 42 (8 below the hard
 * limit), INCLUDING the admin/auth requests of the same invocation.
 *
 * These tests drive the REAL code end to end — runRegisteredSource → runIngestion
 * → the real Supabase client and repositories → the real Apify provider and
 * budget guard → persistence → the real verification pipeline, bounded market
 * provider and request meter — with only the network at the very bottom faked
 * (src/test-support/fake-edge.ts). Every request is recorded with the service it
 * was addressed to, so `externalSubrequests` below is a real count of fetch
 * calls, not arithmetic.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeEdge, type FakeEdge, type FakeEdgeOptions } from "@/test-support/fake-edge";

const SOURCE_ID = "00000000-0000-4000-8000-0000000000aa";
const MARKETPLACE_ID = "00000000-0000-4000-8000-0000000000bb";
const ENVELOPE = 42;
const PRE_SCOPE = 2; // the edge proxy's auth check, made before any scope can open

const TITLE = "Razer Barracuda X Wireless Gaming Headset";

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
  /** Extra requests already spent in the scope before the run starts (to model a nearly-used envelope). */
  prespend?: number;
  maxProducts?: number;
  /** Register the first two Tavily result hosts as Cheapskit's known (trusted) retailers, so pages fetched from them are credible INDEPENDENT evidence. */
  knownRetailers?: boolean;
}

interface ScenarioResult {
  edge: FakeEdge;
  externalSubrequests: number;
  meterCount: number;
  run: unknown;
  report: { result: string; counts: Record<string, number>; budget: { used: number; limit: number } | null; activated: number; deferred: number } | null;
  runRow: Record<string, unknown> | undefined;
}

const summaries: string[] = [];

async function runRunNow(label: string, scenario: Scenario = {}): Promise<ScenarioResult> {
  vi.resetModules();

  const edge = createFakeEdge({
    apifyItems: [APIFY_ITEM],
    tavilyResults: TAVILY_RESULTS,
    ...scenario,
    seed: {
      data_sources: [
        { id: SOURCE_ID, slug: "shopee-my", name: "Shopee Malaysia", marketplace_id: MARKETPLACE_ID, source_type: "api", is_active: true, configuration: {} },
        ...(scenario.knownRetailers
          ? [0, 1].map((i) => ({ id: `00000000-0000-4000-8000-0000000001${i}0`, slug: `shop${i}`, name: `Shop ${i}`, marketplace_id: null, source_type: "web-crawl", is_active: true, configuration: { version: 1, rootUrl: `https://shop${i}.example.my/`, hostname: `shop${i}.example.my` } }))
          : []),
      ],
      marketplaces: [{ id: MARKETPLACE_ID, slug: "shopee", name: "Shopee Malaysia" }],
      categories: [{ id: "c-gaming", slug: "gaming" }, { id: "c-electronics", slug: "electronics" }],
      ...scenario.seed,
    },
  });

  vi.stubGlobal("fetch", edge.fetch);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fake.supabase.co");
  vi.stubEnv("SUPABASE_SECRET_KEY", "fake-service-key");
  vi.stubEnv("SHOPEE_MY_PROVIDER", "apify");
  vi.stubEnv("APIFY_API_TOKEN", "fake-apify-token");
  vi.stubEnv("APIFY_SEARCH_KEYWORD", "gaming headset");
  vi.stubEnv("APIFY_MAX_PRODUCTS", String(scenario.maxProducts ?? 1));
  vi.stubEnv("SHOPEE_AFFILIATE_ID", "123456");
  vi.stubEnv("DEEPSEEK_API_KEY", "fake-deepseek-key");
  vi.stubEnv("TAVILY_API_KEY", "fake-tavily-key");
  vi.stubEnv("AUTOMATIC_SOCIAL_GENERATION_ENABLED", "");
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);

  const meterModule = await import("@/lib/observability/request-meter");

  const { runRegisteredSource } = await import("@/operations/imports/run-source");
  let meterCount = 0;

  const run = await meterModule.runWithFreePlanEnvelope(async (meter) => {
    // requireAdmin(): supabase.auth.getUser() + the admin_users lookup — two real external requests, counted by the meter.
    await meterModule.meteredFetch("https://fake.supabase.co/auth/v1/user");
    await meterModule.meteredFetch("https://fake.supabase.co/rest/v1/admin_users?select=role,is_active&user_id=eq.admin-user");

    for (let i = 0; i < (scenario.prespend ?? 0); i += 1) {
      await meterModule.meteredFetch("https://fake.supabase.co/rest/v1/prespend");
    }

    const result = await runRegisteredSource(SOURCE_ID);

    if (process.env.DUMP_TRAIL === "1") process.stdout.write(`RUN RESULT ${JSON.stringify(result)}\n`);

    meterCount = meter.count;

    return result;
  });

  const runRow = edge.tables.import_runs?.[0];
  const metadata = runRow?.metadata as { apifyShopeeVerification?: ScenarioResult["report"] } | undefined;
  const externalSubrequests = edge.count() + PRE_SCOPE;

  summaries.push(
    `${label.padEnd(58)} total=${String(externalSubrequests).padStart(2)} | supabase=${edge.count("supabase") + edge.count("supabase_auth")} apify=${edge.count("apify")} tavily=${edge.count("tavily")} retailer=${edge.count("retailer")} deepseek=${edge.count("deepseek")} (identity=${edge.countDeepseek("identity")} match=${edge.countDeepseek("match")} judge=${edge.countDeepseek("judge")}) | result=${metadata?.apifyShopeeVerification?.result ?? "n/a"}`
  );

  if (process.env.DUMP_TRAIL === "1") {
    process.stdout.write(`\n--- ${label}\n${edge.requests.map((r, i) => `${String(i + 1).padStart(2)} ${r.service.padEnd(13)} ${r.method.padEnd(5)} ${r.detail}`).join("\n")}\n`);
  }

  return { edge, externalSubrequests, meterCount, run, report: metadata?.apifyShopeeVerification ?? null, runRow };
}

beforeEach(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(() => {
  process.stdout.write(`\nFREE-PLAN ENVELOPE (limit ${ENVELOPE}, hard Cloudflare limit 50)\n${summaries.join("\n")}\n`);
});

const AMBIGUOUS_EXISTING_PRODUCTS = [
  { id: "p-existing-1", name: "Razer Barracuda X Wireless Headset", brand: "razer", status: "active" },
  { id: "p-existing-2", name: "Razer Barracuda X Headset", brand: "razer", status: "active" },
  { id: "p-existing-3", name: "Razer Barracuda X Gaming Headset 2022 Edition", brand: "razer", status: "active" },
];

describe("Workers Free envelope: the complete one-candidate Run Now path", () => {
  it("1. no independent market evidence (unknown retailers, identity LOW): within 42, optional evidence reduced, NOT activated, judge not needed, import succeeds and is observable", async () => {
    const r = await runRunNow("1 no independent evidence (optional cap reached)", { retailerPageTitle: "Logitech G Pro X Headset", judgeVerdict: { verdict: "STRONG_DEAL", score: 95, reason: "x" } });

    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.edge.countDeepseek("identity")).toBe(0);
    expect(r.runRow).toMatchObject({ status: "succeeded", items_created: 1 });
    expect(r.report).toMatchObject({ result: "insufficient_market_evidence", activated: 0, deferred: 0 });
    expect(r.report?.counts.optionalEvidenceCapped).toBe(1);
    expect(r.edge.count("retailer")).toBeLessThan(10);
    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.edge.countDeepseek("judge")).toBe(0); // seller-only evidence never reaches the judge, so the tail's judge capacity stays unspent
  });

  it("1b. credible independent evidence + weak verdict: the DeepSeek judge IS reached and the weak verdict stands, within 42", async () => {
    const r = await runRunNow("1b credible evidence, weak verdict", { knownRetailers: true, retailerPageTitle: TITLE, judgeVerdict: { verdict: "WATCH", score: 40, reason: "meh" } });

    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.edge.countDeepseek("judge")).toBe(1);
    expect(r.report).toMatchObject({ result: "weak_or_rejected", activated: 0, deferred: 0 });
    expect(r.edge.tables.deals ?? []).toHaveLength(0);
  });

  it("2. credible independent evidence + strong discount + STRONG verdict: an active AUTOMATED deal is written, still within 42", async () => {
    const r = await runRunNow("2 credible evidence, ACTIVATED", { knownRetailers: true, retailerPageTitle: TITLE, judgeVerdict: { verdict: "STRONG_DEAL", score: 90, reason: "Great." } });

    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.edge.countDeepseek("judge")).toBe(1);
    expect(r.report).toMatchObject({ result: "activated", activated: 1, deferred: 0 });
    expect(r.edge.tables.deals).toHaveLength(1);
    expect(r.edge.tables.deals[0]).toMatchObject({ status: "active", management_source: "automated" });
    expect(r.edge.countSupabase("deals", "POST")).toBe(1);
    expect(r.edge.tables.social_posts ?? []).toHaveLength(0);
    expect(r.runRow).toMatchObject({ status: "succeeded" });
  });

  it("2b. CHEAPSKIT RULE: RM50 vs a seller strike-through of RM159, no external evidence, no history -> NEVER active, whatever the judge would say", async () => {
    const r = await runRunNow("2b seller RM159 vs RM50, no evidence", {
      apifyItems: [{ ...APIFY_ITEM, price: 50, original_price: 159 }],
      tavilyResults: [],
      judgeVerdict: { verdict: "STRONG_DEAL", score: 100, reason: "69% off!" },
    });

    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.edge.countSupabase("deals", "POST")).toBe(0);
    expect(r.edge.countDeepseek("judge")).toBe(0);
    expect(r.report).toMatchObject({ result: "insufficient_market_evidence", activated: 0 });
    expect(r.edge.tables.listings).toHaveLength(1); // listing and history are kept
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("2c. seller price + only WEAK external evidence (one trusted retailer) -> never active", async () => {
    const r = await runRunNow("2c seller price + 1 retailer (weak)", {
      knownRetailers: true,
      retailerPageTitle: TITLE,
      tavilyResults: TAVILY_RESULTS.slice(0, 1),
      judgeVerdict: { verdict: "STRONG_DEAL", score: 100, reason: "x" },
    });

    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.report?.result).toBe("insufficient_market_evidence");
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("3. AMBIGUOUS product identity: DeepSeek identity match runs (capped) and optional evidence shrinks to pay for it; nothing is activated, within 42", async () => {
    const r = await runRunNow("3 ambiguous identity (1 candidate)", {
      seed: { products: [AMBIGUOUS_EXISTING_PRODUCTS[0]] },
      retailerPageTitle: "Logitech G Pro X Headset",
      judgeVerdict: { verdict: "STRONG_DEAL", score: 95, reason: "x" },
    });

    expect(r.edge.countDeepseek("identity")).toBeGreaterThanOrEqual(1);
    expect(r.edge.countDeepseek("identity")).toBeLessThanOrEqual(2);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.report?.result).not.toBe("deferred_budget");
    expect(r.report?.activated).toBe(0);
    expect(r.runRow).toMatchObject({ status: "succeeded", items_created: 1 });
  });

  it("3b. identity checks are CAPPED even with three ambiguous candidates, and optional market evidence shrinks to pay for them", async () => {
    const normal = await runRunNow("3b-ref no ambiguity (reference)", { retailerPageTitle: "Logitech G Pro X Headset" });
    const r = await runRunNow("3b ambiguous identity (3 candidates)", { seed: { products: AMBIGUOUS_EXISTING_PRODUCTS }, retailerPageTitle: "Logitech G Pro X Headset" });

    expect(r.edge.countDeepseek("identity")).toBeLessThanOrEqual(2);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.edge.count("retailer") + r.edge.count("tavily")).toBeLessThan(normal.edge.count("retailer") + normal.edge.count("tavily"));
    expect(r.edge.countSupabase("products", "POST")).toBe(1); // still creates the product (fails closed, mergeable later)
  });

  it("4. redirecting retailer pages: each hop is a counted request and the run stays within 42", async () => {
    const r = await runRunNow("4 redirecting retailer pages", { knownRetailers: true, retailerRedirects: true, retailerPageTitle: TITLE });
    const hops = r.edge.requests.filter((request) => request.service === "retailer");

    expect(hops.length).toBeGreaterThanOrEqual(2); // at least one page took two hops
    expect(hops.some((request) => request.url.includes("final=1"))).toBe(true);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.runRow).toMatchObject({ status: "succeeded" });
    expect(r.edge.tables.deals ?? []).toHaveLength(0); // redirects cost enough that only one trusted observation fit: weak evidence, never active
  });

  it("5. optional evidence cap reached: evidence stops, nothing mandatory is sacrificed, and it is not a deferral", async () => {
    const r = await runRunNow("5 optional evidence cap reached", { retailerPageTitle: "Logitech G Pro X Headset" });

    expect(r.report?.counts.optionalEvidenceCapped).toBe(1);
    expect(r.report?.result).toBe("insufficient_market_evidence");
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("6. no market evidence at all (Tavily empty): insufficient evidence, not activated, within 42", async () => {
    const r = await runRunNow("6 no market evidence (Tavily empty)", { tavilyResults: [] });

    expect(r.edge.count("retailer")).toBe(0);
    expect(r.report?.result).toBe("insufficient_market_evidence");
    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("6b. a nearly-used envelope: optional evidence is skipped first (no Tavily, no retailer) and it is still not a deferral", async () => {
    const r = await runRunNow("6b tight envelope (prespend 4): evidence skipped", { prespend: 4 });

    expect(r.edge.count("tavily")).toBe(0);
    expect(r.edge.count("retailer")).toBe(0);
    expect(r.report).toMatchObject({ deferred: 0, result: "insufficient_market_evidence" });
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("7. GENUINE low budget: not enough REQUIRED capacity -> deferred_budget, no judge, no market work, no deal, import still succeeded and observable", async () => {
    const r = await runRunNow("7 genuine shortage (prespend 8): deferred", { prespend: 8 });

    expect(r.report).toMatchObject({ result: "deferred_budget", deferred: 1, activated: 0 });
    expect(r.edge.countDeepseek("judge")).toBe(0);
    expect(r.edge.count("tavily")).toBe(0);
    expect(r.edge.count("retailer")).toBe(0);
    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.runRow).toMatchObject({ status: "succeeded", items_created: 1 });
    expect(r.edge.tables.listings).toHaveLength(1);
    expect(r.edge.tables.price_history).toHaveLength(1);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
  });

  it("8. the HARD CAP holds even when mandatory work is starved: never more than the scope limit leaves the Worker", async () => {
    const r = await runRunNow("8 hard cap, envelope starved (prespend 24)", { prespend: 24 });

    expect(r.edge.count()).toBeLessThanOrEqual(ENVELOPE - PRE_SCOPE);
    expect(r.externalSubrequests).toBeLessThanOrEqual(ENVELOPE);
    expect(r.meterCount).toBeLessThanOrEqual(ENVELOPE - PRE_SCOPE);
    expect(r.runRow?.status).not.toBe("succeeded");
  }, 40_000);

  it("9. ambiguous identity + a STRONG judge verdict is still never activated without independent evidence, and the margin to Cloudflare's 50 is at least 8", async () => {
    const r = await runRunNow("9 ambiguous identity + strong judge, no evidence", {
      seed: { products: AMBIGUOUS_EXISTING_PRODUCTS },
      retailerPageTitle: TITLE,
      judgeVerdict: { verdict: "STRONG_DEAL", score: 90, reason: "Great." },
    });

    expect(r.edge.tables.deals ?? []).toHaveLength(0);
    expect(r.report?.activated).toBe(0);
    expect(50 - r.externalSubrequests).toBeGreaterThanOrEqual(8);
  });
});
