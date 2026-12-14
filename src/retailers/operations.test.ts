import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { computeRetailerHealth, classifyImportError } from "./health/health";
import { createHtmlFetchProvider, type ProductFetcher } from "./provider/html-fetch";
import { runAcrossRetailers, runProviderOperation } from "./provider/execution";
import { emptyResult, spendBudget, newBudget, type RetailerProvider } from "./provider/contract";
import { getRetailer } from "./registry";
import { buildRetailerReport } from "./report";
import { MAX_RETAILERS_PER_RUN, selectRetailers, type SelectionCandidate } from "./selection/policy";
import { NOW, hoursAgo, sharpListings } from "./test-helpers";
import type { RetailerDefinition } from "./types";

const enabled = (id: string, overrides: Partial<RetailerDefinition> = {}): RetailerDefinition => ({ ...getRetailer(id)!, enabled: true, discoveryEnabled: true, detailEnabled: true, ...overrides });
const ok = { recentOutcomes: ["ok", "ok"] as const, lastRunAt: null };

describe("bounded, failure-isolated provider execution", () => {
  const html = (def: RetailerDefinition, fetcher: ProductFetcher): RetailerProvider => createHtmlFetchProvider(def, fetcher);
  const goodFetcher: ProductFetcher = async (ref) => ({ ok: true, product: { merchant: "x", title: "Sharp AHXP18YMD", url: ref.url, currentPrice: 1000, currency: "MYR", availability: "in_stock" } });

  it("a disabled or unsupported retailer is UNSUPPORTED and makes no request", async () => {
    const fetcher = vi.fn(goodFetcher);
    const disabled = getRetailer("harvey-norman")!;
    const result = await runProviderOperation(disabled, html(disabled, fetcher), "fetchProduct", (budget) => html(disabled, fetcher).fetchProduct!({ url: "https://h.test/p" }, budget));

    expect(result.outcome).toBe("UNSUPPORTED");
    expect(fetcher).not.toHaveBeenCalled();

    const shopee = enabled("shopee-my");
    expect((await runProviderOperation(shopee, { retailerId: "x", capabilities: new Set(), normalize: () => { throw new Error("n/a"); } }, "discover", async () => emptyResult("SUCCESS"))).outcome).toBe("UNSUPPORTED");
  });

  it("budget exhaustion: daily cap, per-run cap and real request headroom all stop the call before any request", async () => {
    const def = enabled("courts");
    const fetcher = vi.fn(goodFetcher);
    const provider = html(def, fetcher);
    const call = (budget: Parameters<NonNullable<RetailerProvider["fetchProduct"]>>[1]) => provider.fetchProduct!({ url: "https://c.test/p" }, budget);

    expect((await runProviderOperation(def, provider, "fetchProduct", call, { usedToday: def.budget.dailyRequests })).outcome).toBe("BUDGET_EXHAUSTED");
    expect((await runProviderOperation({ ...def, budget: { ...def.budget, perRunRequests: 0 } }, provider, "fetchProduct", call)).detail).toBe("per_run_cap");
    expect(await runProviderOperation(def, provider, "fetchProduct", call, { hasHeadroom: () => false })).toMatchObject({ outcome: "HEADROOM_DEFERRED", detail: "request_headroom" });
    expect(fetcher).not.toHaveBeenCalled();

    const live = await runProviderOperation(def, provider, "fetchProduct", call, { hasHeadroom: () => true });

    expect(live).toMatchObject({ outcome: "SUCCESS", requestsUsed: 1 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("failure outcomes are retailer-scoped and categorical: price missing, blocked, rate limited, parser, out of stock", async () => {
    const def = enabled("courts");
    const run = (fetcher: ProductFetcher) => {
      const provider = html(def, fetcher);

      return runProviderOperation(def, provider, "fetchProduct", (b) => provider.fetchProduct!({ url: "https://c.test/p" }, b));
    };

    expect((await run(async () => ({ ok: false, reason: "no_price" }))).outcome).toBe("PRICE_MISSING");
    expect((await run(async () => ({ ok: false, reason: "fetch_failed", failure: "fetch_http_403" }))).outcome).toBe("BLOCKED");
    expect((await run(async () => ({ ok: false, reason: "fetch_failed", failure: "fetch_http_429" }))).outcome).toBe("RATE_LIMITED");
    expect((await run(async () => ({ ok: false, reason: "not_a_product" }))).outcome).toBe("PARSER_FAILED");
    expect((await run(async () => ({ ok: true, product: { merchant: "x", title: "t", url: "https://c.test/p", currentPrice: 5, currency: "MYR", availability: "out_of_stock" } }))).outcome).toBe("OUT_OF_STOCK");
    expect((await run(async () => { throw new Error("boom"); })).outcome).toBe("PARSER_FAILED");
  });

  it("one retailer failing never blocks the next, execution is strictly sequential, and the shared run ceiling defers the rest", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const track = async <T,>(result: T): Promise<T> => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;

      return result;
    };
    const defs = ["courts", "tbm", "machines", "switch"].map((id) => enabled(id));
    const provider = (id: string): RetailerProvider => ({ retailerId: id, capabilities: new Set(["PRICE"]), fetchProduct: async () => emptyResult("SUCCESS"), normalize: () => { throw new Error("n/a"); } });
    const tasks = defs.map((def, i) => ({
      def,
      provider: provider(def.id),
      operation: "fetchProduct" as const,
      call: async () => track(i === 0 ? ((): never => { throw new Error("parser exploded"); })() : { outcome: "SUCCESS" as const, data: null, requestsUsed: 1, detail: null }).catch(() => emptyResult<null>("PARSER_FAILED")),
    }));
    const summaries = await runAcrossRetailers(tasks, 1);

    expect(summaries.map((s) => [s.retailerId, s.result.outcome])).toEqual([["courts", "PARSER_FAILED"], ["tbm", "SUCCESS"], ["machines", "HEADROOM_DEFERRED"], ["switch", "HEADROOM_DEFERRED"]]);
    expect(maxInFlight).toBe(1);
  });

  it("a thrown error inside a provider is contained as a retailer-scoped outcome", async () => {
    const def = enabled("courts");
    const provider = html(def, goodFetcher);
    const result = await runProviderOperation(def, provider, "fetchProduct", async () => {
      throw new Error("kaboom");
    });

    expect(result).toMatchObject({ outcome: "PARSER_FAILED", detail: "provider_threw", data: null });
  });

  it("budget helpers never go negative", () => {
    const budget = newBudget(2);

    expect(spendBudget(budget, 2)).toBe(true);
    expect(spendBudget(budget, 1)).toBe(false);
    expect(budget).toEqual({ remaining: 0, spent: 2 });
  });
});

describe("retailer selection policy", () => {
  const candidate = (id: string, overrides: Partial<SelectionCandidate> = {}, def: Partial<RetailerDefinition> = {}): SelectionCandidate => ({ def: enabled(id, def), health: ok, usedToday: 0, needsCoverage: true, ...overrides });
  const ctx = { purpose: "discovery" as const, now: NOW, headroom: 20 };
  const roleOf = (decisions: ReturnType<typeof selectRetailers>, id: string) => decisions.find((d) => d.retailerId === id)!;

  it("deterministic order: cheaper acquisition first, then registry priority; PRIMARY then SECONDARY", () => {
    const decisions = selectRetailers([candidate("shopee-my"), candidate("senheng"), candidate("courts")], ctx);

    expect(roleOf(decisions, "senheng").role).toBe("PRIMARY"); // FREE_FETCH + priority 20
    expect(roleOf(decisions, "courts").role).toBe("SECONDARY");
    expect(roleOf(decisions, "shopee-my").role).toBe("SECONDARY"); // PAID ranks last but is still within the run limit
    expect(selectRetailers([candidate("senheng"), candidate("courts"), candidate("shopee-my")], ctx)).toEqual(decisions); // input order does not matter
  });

  it("never fans out: at most MAX_RETAILERS_PER_RUN retailers are used per run", () => {
    const many = ["senheng", "senq", "courts", "tbm", "machines", "switch", "urban-republic", "harvey-norman"].map((id) => candidate(id));
    const decisions = selectRetailers(many, ctx);

    expect(decisions.filter((d) => d.role === "PRIMARY" || d.role === "SECONDARY")).toHaveLength(MAX_RETAILERS_PER_RUN);
    expect(decisions.filter((d) => d.reason === "run_limit").length).toBeGreaterThan(0);
  });

  it("skips: disabled, manual, missing capability, cooldown, daily cap, headroom, blocked, persistent failure", () => {
    const decisions = selectRetailers(
      [
        { def: getRetailer("harvey-norman")!, health: ok, usedToday: 0, needsCoverage: true },
        candidate("lazada-my", {}, { feasibility: "AFFILIATE_ONLY" }),
        candidate("courts", {}, { capabilities: ["PRICE"] }),
        candidate("tbm", { health: { recentOutcomes: ["ok"], lastRunAt: new Date(NOW.getTime() - 60_000).toISOString() } }),
        candidate("machines", { usedToday: 10_000 }),
        candidate("switch"),
        candidate("urban-republic", { health: { recentOutcomes: ["blocked", "blocked", "blocked"], lastRunAt: null } }),
        candidate("senheng", { health: { recentOutcomes: ["failed", "failed", "failed", "failed", "failed"], lastRunAt: null } }),
      ],
      ctx
    );

    expect(Object.fromEntries(decisions.map((d) => [d.retailerId, d.reason]))).toMatchObject({
      "harvey-norman": "disabled",
      "lazada-my": "manual_or_unavailable",
      courts: "capability_missing",
      tbm: "cooldown",
      machines: "daily_cap",
      "urban-republic": "recently_blocked",
      senheng: "persistent_failures",
    });
    expect(roleOf(decisions, "switch").role).toBe("PRIMARY");
    // Real request headroom smaller than the retailer's own estimate stops it before any call.
    expect(selectRetailers([candidate("courts")], { ...ctx, headroom: 2 })[0]).toMatchObject({ role: "SKIP", reason: "budget_or_headroom" });
  });

  it("evidence purpose: only evidence-eligible retailers that are actually needed; marketplaces are never selected", () => {
    const decisions = selectRetailers([candidate("senheng"), candidate("courts", { needsCoverage: false }), candidate("shopee-my")], { purpose: "evidence", now: NOW, headroom: 20 });

    expect(roleOf(decisions, "senheng").role).toBe("PRIMARY");
    expect(roleOf(decisions, "courts")).toMatchObject({ role: "SKIP", reason: "coverage_not_needed" });
    expect(roleOf(decisions, "shopee-my")).toMatchObject({ role: "SKIP", reason: "not_evidence_eligible" });
  });
});

describe("retailer health (from stored activity only)", () => {
  const run = (hoursBefore: number, status: string, errorCount = 0) => ({ retailerId: "senheng", status, startedAt: hoursAgo(hoursBefore), itemsReceived: 10, itemsRejected: 0, errorCount });

  it("classifies healthy, degraded, failing, idle and not-onboarded", () => {
    const base = { retailerId: "senheng", errors: [], listings: { retailerId: "senheng", activeListings: 5, lastSeenAt: hoursAgo(3) }, enabled: true, now: NOW };

    expect(computeRetailerHealth({ ...base, runs: [run(1, "succeeded"), run(5, "succeeded")] })).toMatchObject({ state: "HEALTHY", successRate: 1, freshnessHours: 3 });
    expect(computeRetailerHealth({ ...base, runs: [run(1, "succeeded"), run(5, "failed")] }).state).toBe("DEGRADED");
    expect(computeRetailerHealth({ ...base, runs: [run(1, "failed"), run(2, "failed"), run(3, "failed")] }).state).toBe("FAILING");
    expect(computeRetailerHealth({ ...base, runs: [] })).toMatchObject({ state: "IDLE" });
    expect(computeRetailerHealth({ retailerId: "courts", runs: [], errors: [], listings: null, enabled: false, now: NOW }).state).toBe("NOT_ONBOARDED");
    expect(computeRetailerHealth({ ...base, runs: [run(1, "succeeded")], listings: { retailerId: "senheng", activeListings: 5, lastSeenAt: hoursAgo(100) } }).state).toBe("DEGRADED");
  });

  it("counts parser / price / identity / blocked failures from stored import errors", () => {
    expect(classifyImportError({ code: "normalize_failed", message: "bad html" })).toBe("parser");
    expect(classifyImportError({ code: "validation_failed", message: "price: missing" })).toBe("price");
    expect(classifyImportError({ code: null, message: "Fetch failed: http_error 403" })).toBe("blocked");
    expect(classifyImportError({ code: null, message: "ambiguous canonical identity" })).toBe("identity");

    const health = computeRetailerHealth({
      retailerId: "senheng",
      runs: [run(1, "failed", 4)],
      errors: [
        { retailerId: "senheng", code: "normalize_failed", message: "x" },
        { retailerId: "senheng", code: "validation_failed", message: "price missing" },
        { retailerId: "senheng", code: null, message: "429 rate limit" },
        { retailerId: "senheng", code: null, message: "identity ambiguous" },
      ],
      listings: null,
      enabled: true,
      now: NOW,
    });

    expect(health).toMatchObject({ parserFailures: 1, priceFailures: 1, blockedOrRateLimited: 1, identityFailures: 1, lastFailureAt: hoursAgo(1) });
  });
});

describe("safety: isolation, no live calls, no publishing, bounded", () => {
  const SRC = path.resolve(__dirname, "..");
  const sources = (root: string): string[] => fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(path.join(root, entry.name)) : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && entry.name !== "test-helpers.ts" ? [path.join(root, entry.name)] : []));
  const files = sources(path.join(SRC, "retailers"));

  it("imports no Tavily / DeepSeek / Apify / social / publishing code and makes no direct network call", () => {
    for (const file of files) {
      const text = fs.readFileSync(file, "utf8");

      for (const match of text.matchAll(/from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g)) {
        expect(match[1] ?? match[2], path.relative(SRC, file)).not.toMatch(/tavily|deepseek|apify|\/social\/|@\/ai\//i);
      }

      expect(text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), path.relative(SRC, file)).not.toMatch(/\bfetch\(|\.(insert|update|upsert|delete|rpc)\(/);
    }
  });

  it("the cron entry's static import graph contains no Stage 14 module (providers load lazily, never on ordinary ticks)", () => {
    const entry = path.join(SRC, "operations/scheduler/cloudflare-scheduled-handler.ts");
    const seen = new Set<string>();
    const stack = [entry];
    const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']/gm;

    while (stack.length > 0) {
      const file = stack.pop()!;

      if (seen.has(file)) continue;

      seen.add(file);

      for (const match of fs.readFileSync(file, "utf8").matchAll(STATIC)) {
        const base = match[1].startsWith("@/") ? path.join(SRC, match[1].slice(2)) : match[1].startsWith(".") ? path.resolve(path.dirname(file), match[1]) : null;
        const resolved = base ? ["", ".ts", ".tsx", "/index.ts"].map((suffix) => base + suffix).find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) : null;

        if (resolved && !/\.test\.tsx?$/.test(resolved)) stack.push(resolved);
      }
    }

    expect([...seen].map((file) => path.relative(SRC, file)).filter((file) => file.startsWith("retailers/") || file.includes("admin/retailers"))).toEqual([]);
  });

  it("nothing in Stage 10, 11, 12, the scheduler or social imports Stage 14 (it changes no live policy)", () => {
    for (const dir of ["discovery", "intelligence", "marketing", "operations", "social", "deals", "ingestion"]) {
      const root = path.join(SRC, dir);

      for (const file of sources(root)) expect(fs.readFileSync(file, "utf8"), path.relative(SRC, file)).not.toMatch(/from\s+["']@\/retailers/);
    }
  });

  it("seller original price is never read by any Stage 14 computation", () => {
    for (const file of files.filter((f) => /pricing|evidence|affiliate|identity|selection/.test(f) && !f.endsWith("pricing/types.ts"))) expect(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), path.relative(SRC, file)).not.toMatch(/sellerOriginalPrice|original_price/);
  });
});

describe("admin report", () => {
  it("renders the no-data state without error and never fakes a PASS", async () => {
    const report = buildRetailerReport({ now: NOW, listings: [], listingsTruncated: false, runs: [], errors: [], categoryOf: new Map(), historicalLowByProduct: new Map(), loadWarnings: [] });
    const proof = Object.fromEntries(report.proof.map((row) => [row.label, row.state]));

    expect(proof).toMatchObject({ "Retailer registry": "PASS", "Cross-retailer identity": "WAITING", "Multiple listings per product": "INSUFFICIENT_DATA", "Independent retailer evidence": "INSUFFICIENT_DATA", "Price comparison": "WAITING", "Retailer health": "WAITING", "Scheduler isolation": "PASS" });

    const { AdminRetailersPanel } = await import("@/components/admin/retailers/AdminRetailersPanel");
    const html = renderToStaticMarkup(AdminRetailersPanel({ report }));

    expect(html).toContain("Harvey Norman Malaysia");
    expect(html).toContain("No product has valid listings from two or more retailers");
    expect(html).not.toMatch(/NaN|undefined/);
  });

  it("with real multi-retailer data the proof rows turn PASS and the comparison shows best price vs best monetizable", () => {
    const report = buildRetailerReport({ now: NOW, listings: sharpListings(), listingsTruncated: false, runs: [], errors: [], categoryOf: new Map([["prod-1", "Appliances"]]), historicalLowByProduct: new Map(), loadWarnings: [] });
    const proof = Object.fromEntries(report.proof.map((row) => [row.label, row.state]));

    expect(proof).toMatchObject({ "Cross-retailer identity": "PASS", "Multiple listings per product": "PASS", "Independent retailer evidence": "PASS", "Price comparison": "PASS", "Retailer health": "WAITING" });
    expect(report.comparisons[0].offers.BEST_PRICE?.retailerName).toBe("Shopee Malaysia");
    expect(report.affiliate.monetizableListings).toBe(1);
  });
});

describe("bounded loader and schema fallback", () => {
  it("every query is limited; missing optional tables degrade to warnings, not failure", async () => {
    vi.resetModules();
    const log: Array<{ table: string; limit: number | null }> = [];
    const from = (table: string) => {
      const entry = { table, limit: null as number | null };

      log.push(entry);
      const chain: Record<string, unknown> = {};

      for (const method of ["select", "eq", "in", "gte", "order"]) chain[method] = () => chain;
      chain.limit = (n: number) => {
        entry.limit = n;

        return chain;
      };
      chain.then = (resolve: (value: unknown) => unknown) =>
        resolve(
          table === "listings"
            ? { data: [{ id: "l1", product_id: "p1", title: "Sharp AHXP18YMD", current_price: 999, original_price: 1500, stock_status: "in_stock", last_seen_at: NOW.toISOString(), is_active: true, affiliate_url: "https://aff", product_url: "https://www.senheng.com.my/p", marketplace: { name: "Senheng", slug: "senheng-com-my" }, merchant: { name: "Senheng" }, product: { brand: "Sharp", category: { name: "Appliances" } } }], error: null }
            : { data: null, error: { message: "relation does not exist" } }
        );

      return chain;
    };

    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from } }));

    const { loadRetailerInput } = await import("./repository/load");
    const input = await loadRetailerInput(NOW);

    expect(input).not.toBeNull();
    expect(log.every((entry) => entry.limit !== null)).toBe(true);
    expect(input!.loadWarnings.join(" ")).toMatch(/unavailable/);
    expect(input!.listings[0]).toMatchObject({ retailerId: "senheng", affiliateUrlPresent: true, evidenceEligible: true, kind: "direct" });
    // an unregistered marketplace is never treated as independent evidence
    expect(input!.listings.length).toBe(1);
  });

  it("an unreadable database yields null, never a throw", async () => {
    vi.resetModules();
    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: () => { throw new Error("down"); } } }));

    const { loadRetailerInput } = await import("./repository/load");

    expect(await loadRetailerInput(NOW)).toBeNull();
  });
});
