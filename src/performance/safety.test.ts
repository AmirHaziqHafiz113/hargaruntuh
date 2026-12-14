import fs from "node:fs";
import path from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { aggregateBy } from "./clicks/aggregate";
import { attributeAll } from "./attribution/graph";
import { LIMITS } from "./policies/thresholds";
import { buildPerformanceReport } from "./report";
import { click, listing, makeInput, NOW, scenario } from "./test-helpers";

const SRC = path.resolve(__dirname, "..");
const PERF = path.join(SRC, "performance");

function sourceFiles(root: string, includeTests = false): string[] {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(root, entry.name);

    if (entry.isDirectory()) return sourceFiles(full, includeTests);

    return /\.tsx?$/.test(entry.name) && (includeTests || !/\.test\.tsx?$/.test(entry.name) || entry.name === "test-helpers.ts") ? [full] : [];
  });
}

const performanceSource = sourceFiles(PERF).filter((file) => !file.endsWith("test-helpers.ts"));

describe("zero external calls and read-only by construction", () => {
  it("no provider / network / social / AI import anywhere in src/performance", () => {
    for (const file of performanceSource) {
      const imports = [...fs.readFileSync(file, "utf8").matchAll(/from\s+["']([^"']+)["']/g)].map((match) => match[1]);

      for (const spec of imports) {
        expect(spec, `${path.relative(SRC, file)} imports ${spec}`).not.toMatch(/tavily|deepseek|apify|social\/providers|social\/publishing|@\/ai\/|shopee\/market|ingestion|watcher/i);
      }
    }
  });

  it("never writes: no insert / update / upsert / delete / rpc and no fetch call", () => {
    for (const file of performanceSource) {
      const text = fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

      expect(text, path.relative(SRC, file)).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(|\bfetch\(|meteredFetch/);
    }
  });

  it("seller prices are never read: no original_price / reference_price / sellerOriginalPrice (Stage 11 evidence rules stay untouched)", () => {
    for (const file of performanceSource) {
      expect(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, ""), path.relative(SRC, file)).not.toMatch(/original_price|reference_price|sellerOriginalPrice|referencePrice/);
    }
  });

  it("nothing in Stage 10, 11, 12, the scheduler, deals or the click path imports Stage 13 (providers are not wired anywhere)", () => {
    for (const dir of ["discovery", "marketing", "intelligence", "operations", "deals", "lib/go", "social", "ingestion", "watcher", "shopee"]) {
      const root = path.join(SRC, dir);

      if (!fs.existsSync(root)) continue;

      for (const file of sourceFiles(root, true)) {
        expect(fs.readFileSync(file, "utf8"), path.relative(SRC, file)).not.toMatch(/from\s+["']@\/performance/);
      }
    }
  });

  it("the cron entry's static import graph contains no Stage 13 module (no scheduled analytics, no extra CPU on ticks)", () => {
    const entry = path.join(SRC, "operations/scheduler/cloudflare-scheduled-handler.ts");
    const seen = new Set<string>();
    const stack = [entry];
    const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^'"]*?\sfrom\s+)?["']([^"']+)["']/gm;

    while (stack.length > 0) {
      const file = stack.pop()!;

      if (seen.has(file)) continue;

      seen.add(file);

      for (const match of fs.readFileSync(file, "utf8").matchAll(STATIC)) {
        const spec = match[1];
        const base = spec.startsWith("@/") ? path.join(SRC, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : null;
        const resolved = base ? ["", ".ts", ".tsx", "/index.ts"].map((suffix) => base + suffix).find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) : null;

        if (resolved && !/\.test\.tsx?$/.test(resolved)) stack.push(resolved);
      }
    }

    expect([...seen].map((file) => path.relative(SRC, file)).filter((file) => file.startsWith("performance/") || file.includes("admin/performance"))).toEqual([]);
  });
});

describe("no invented metrics", () => {
  it("the report exposes no impression / CTR / conversion / sales / revenue / EPC / ROI / commission numbers", () => {
    const s = scenario([{ seed: 1, posts: 8, clicksPerPost: 5 }]);
    const report = buildPerformanceReport(makeInput({ posts: s.posts, clicks: s.clicks, deals: s.deals, listings: s.listings }));
    const forbidden = /impression|^ctr$|conversion|^sales?$|revenue|^epc$|^roi$|commission|reach/i;
    const offenders: string[] = [];
    const walk = (value: unknown, keyPath: string) => {
      if (Array.isArray(value)) value.forEach((item, i) => walk(item, `${keyPath}[${i}]`));
      else if (value && typeof value === "object") {
        for (const [key, inner] of Object.entries(value)) {
          if (forbidden.test(key) && (typeof inner === "number" || typeof inner === "string")) offenders.push(`${keyPath}.${key}`);

          walk(inner, `${keyPath}.${key}`);
        }
      }
    };

    walk(report, "report");

    expect(offenders).toEqual([]);
    expect(report.affiliate.label).toBe("CLICK INTELLIGENCE");
    expect(report.affiliate.revenue).toMatchObject({ available: false });
    expect(report.notMeasured.join(" ")).toMatch(/Impressions/);
    expect(report.notMeasured.join(" ")).toMatch(/Purchases, conversions/);
  });
});

describe("bounded output (pagination)", () => {
  it("dimension tables are capped to the top N, ordered by clicks with a deterministic tie-break", () => {
    const clicks = Array.from({ length: 40 }, (_, i) => click(i + 1, { listingId: `l${i}` }));
    const attributed = attributeAll(makeInput({ clicks, listings: new Map(clicks.map((c, i) => [c.listingId, listing(i)])) }));
    const rows = aggregateBy(attributed, "listing");

    expect(rows).toHaveLength(LIMITS.TOP_N);
    expect(rows.map((row) => row.key)).toEqual([...rows.map((row) => row.key)].sort());
    expect(aggregateBy(attributed, "listing", 3)).toHaveLength(3);
  });
});

describe("bounded queries and schema fallback", () => {
  function mockSupabase(options: { failColumns?: RegExp; tables?: Record<string, unknown[]> }) {
    const log: Array<{ table: string; select: string; head: boolean; limit: number | null; calls: string[] }> = [];
    const from = (table: string) => {
      const entry = { table, select: "", head: false, limit: null as number | null, calls: [] as string[] };

      log.push(entry);

      const chain: Record<string, unknown> = {};

      for (const method of ["eq", "in", "gte", "lt", "lte", "order", "not", "is"]) chain[method] = (...args: unknown[]) => (entry.calls.push(`${method}(${args.map(String).join(",")})`), chain);

      chain.select = (columns: string, opts?: { head?: boolean }) => {
        entry.select = columns;
        entry.head = opts?.head === true;

        return chain;
      };
      chain.limit = (n: number) => {
        entry.limit = n;

        return chain;
      };
      chain.then = (resolve: (value: unknown) => unknown) => {
        const failing = options.failColumns?.test(entry.select) ?? false;
        const rows = options.tables?.[table] ?? [];

        return resolve(failing ? { data: null, error: { message: "column does not exist" }, count: null } : { data: entry.head ? null : rows, error: null, count: entry.head ? rows.length : null });
      };

      return chain;
    };

    return { from, log };
  }

  async function load(options: Parameters<typeof mockSupabase>[0]) {
    vi.resetModules();
    const sb = mockSupabase(options);

    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: sb.from } }));
    vi.doMock("@/discovery/repository", () => ({ loadSelectionsSince: async () => [] }));

    const { loadPerformanceInput } = await import("./repository/load");
    const input = await loadPerformanceInput(NOW);

    return { input, log: sb.log };
  }

  it("every query is a head-count or carries a hard LIMIT — nothing scans a table in JavaScript", async () => {
    const { input, log } = await load({
      tables: {
        affiliate_clicks: [{ id: 1, listing_id: "l1", deal_id: "d1", product_id: "p1", marketplace_id: "m1", campaign: null, source: null, placement: null, clicked_at: NOW.toISOString() }],
        deals: [{ id: "d1", status: "active", listing_id: "l1", detected_at: NOW.toISOString() }],
        listings: [{ id: "l1", product_id: "p1", is_active: true, marketplace: { id: "m1", name: "Shopee" }, merchant: { name: "Senheng" }, product: { id: "p1", name: "X", slug: "x", category: { name: "Audio" } } }],
      },
    });

    expect(input).not.toBeNull();
    expect(log.length).toBeLessThanOrEqual(16);

    for (const query of log) expect(query.head || query.limit !== null || query.calls.some((call) => call.startsWith("in(")), `${query.table} ${query.select}`).toBe(true);

    expect(log.filter((query) => query.table === "affiliate_clicks" && !query.head).every((query) => query.limit === LIMITS.CLICK_ROWS)).toBe(true);
    expect(log.filter((query) => query.table === "social_posts").every((query) => query.limit === LIMITS.POST_ROWS)).toBe(true);
    expect(input!.windowCounts).toEqual({ c7: 1, p7: 1, c30: 1, p30: 1, c90: 1 });
    expect(input!.listings.get("l1")).toMatchObject({ category: "Audio", merchantName: "Senheng" });
  });

  it("falls back safely when optional columns are missing (migration 0027 / 0034 not applied)", async () => {
    const { input } = await load({ failColumns: /product_id, marketplace_id, campaign, source|marketing_angle/, tables: { affiliate_clicks: [{ id: 1, listing_id: "l1", deal_id: null, marketplace_id: "m1", campaign: null, placement: null, clicked_at: NOW.toISOString() }], social_posts: [] } });

    expect(input).not.toBeNull();
    expect(input!.capabilities).toEqual({ marketingColumns: false, productOnClicks: false });
    expect(input!.loadWarnings.join(" ")).toMatch(/unavailable/);
    expect(input!.clicks[0].productId).toBeNull();

    const report = buildPerformanceReport(input!);

    expect(report.quality.notes.join(" ")).toMatch(/migration 0034/);
    expect(report.quality.notes.join(" ")).toMatch(/migration 0027/);
  });

  it("an unavailable database yields null, never a thrown error", async () => {
    vi.resetModules();
    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: () => { throw new Error("down"); } } }));
    vi.doMock("@/discovery/repository", () => ({ loadSelectionsSince: async () => null }));

    const { loadPerformanceInput } = await import("./repository/load");

    expect(await loadPerformanceInput(NOW)).toBeNull();
  });
});

describe("no-data state", () => {
  const empty = buildPerformanceReport(makeInput());

  it("every section computes; proof never fakes a PASS the data does not support", () => {
    const proof = Object.fromEntries(empty.proof.map((row) => [row.label, row.state]));

    expect(proof["Attribution graph"]).toBe("INSUFFICIENT_DATA");
    expect(proof["Affiliate clicks"]).toBe("WAITING");
    expect(proof["Platform learning"]).toBe("WAITING");
    expect(proof["Angle learning"]).toBe("WAITING");
    expect(proof["Category learning"]).toBe("WAITING");
    expect(proof["Recommendations"]).toBe("INSUFFICIENT_DATA");
    expect(proof["Discovery feedback"]).toBe("WAITING");
    expect(proof["Marketing feedback"]).toBe("WAITING");
    expect(proof["Data quality"]).toBe("INSUFFICIENT_DATA");
    expect(proof["Zero external analytics calls"]).toBe("PASS");
    expect(empty.signals.every((signal) => signal.type === "INSUFFICIENT_DATA")).toBe(true);
    expect(empty.overview.quality).toBe("INSUFFICIENT_DATA");
  });

  it("the admin panel renders the no-data report without error", async () => {
    const { AdminPerformancePanel } = await import("@/components/admin/performance/AdminPerformancePanel");
    const html = renderToStaticMarkup(AdminPerformancePanel({ report: empty }));

    expect(html).toContain("CLICK INTELLIGENCE");
    expect(html).toContain("UNSUPPORTED");
    expect(html).toContain("Not measured");
    expect(html).not.toMatch(/NaN|undefined/);
  });
});
