import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DiscoveredPageCandidate } from "./types";

interface FakeRow {
  id: string;
  data_source_id: string;
  url: string;
  normalized_url: string;
  page_type: string;
  page_type_confidence: number;
  page_type_reason: string | null;
  discovery_status: string;
  discovery_method: string;
  discovered_from: string | null;
  robots_allowed: boolean | null;
  first_discovered_at: string;
  last_discovered_at: string;
  last_checked_at: string | null;
  next_check_at: string | null;
  created_at: string;
  updated_at: string;
  watch_fingerprint?: string | null;
  watch_last_changed_at?: string | null;
}

const { fromSpy, store } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  store: { rows: [] as FakeRow[], nextId: 1 },
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  getDiscoveredPages,
  markDiscoveryChecked,
  upsertDiscoveredPages,
  upsertManualWatchUrl,
  upsertVerifiedWatchTargets,
} from "./repository";

type Filter = (row: FakeRow) => boolean;

function createQueryBuilder() {
  const filters: Filter[] = [];
  let countOptions: { count?: string; head?: boolean } | null = null;
  let orderField: keyof FakeRow | null = null;
  let orderAscending = true;
  let range: [number, number] | null = null;
  let upsertRows: Array<Record<string, unknown>> | null = null;
  let updatePayload: Record<string, unknown> | null = null;
  let selectAfterUpsert = false;

  const builder = {
    select(_fields: string, options?: { count?: string; head?: boolean }) {
      if (upsertRows) {
        selectAfterUpsert = true;
      } else {
        countOptions = options ?? null;
      }

      return builder;
    },
    eq(column: string, value: unknown) {
      filters.push((row) => (row as unknown as Record<string, unknown>)[column] === value);
      return builder;
    },
    in(column: string, values: unknown[]) {
      const set = new Set(values);
      filters.push((row) => set.has((row as unknown as Record<string, unknown>)[column]));
      return builder;
    },
    ilike(column: string, pattern: string) {
      const needle = pattern.replace(/^%|%$/g, "").replace(/\\([%_])/g, "$1").toLowerCase();

      filters.push((row) => {
        const value = (row as unknown as Record<string, unknown>)[column];

        return typeof value === "string" && value.toLowerCase().includes(needle);
      });

      return builder;
    },
    order(column: keyof FakeRow, options?: { ascending?: boolean }) {
      orderField = column;
      orderAscending = options?.ascending ?? true;
      return builder;
    },
    range(from: number, to: number) {
      range = [from, to];
      return builder;
    },
    upsert(rows: Array<Record<string, unknown>>, _options: { onConflict: string }) {
      upsertRows = rows;
      return builder;
    },
    update(payload: Record<string, unknown>) {
      updatePayload = payload;
      return builder;
    },
    then(resolve: (value: unknown) => void, reject?: (reason: unknown) => void) {
      try {
        resolve(execute());
      } catch (error) {
        if (reject) {
          reject(error);
        } else {
          throw error;
        }
      }
    },
    maybeSingle() {
      const result = execute() as { data?: unknown; error: unknown };
      const rows = Array.isArray(result.data) ? result.data : [];

      return Promise.resolve({ data: rows[0] ?? null, error: result.error ?? null });
    },
    single() {
      const result = execute() as { data?: unknown; error: unknown };
      const rows = Array.isArray(result.data) ? result.data : [];

      return Promise.resolve({ data: rows[0] ?? null, error: result.error ?? null });
    },
  };

  function execute(): unknown {
    if (upsertRows) {
      const affected: FakeRow[] = [];

      for (const row of upsertRows) {
        const existing = store.rows.find(
          (r) => r.data_source_id === row.data_source_id && r.normalized_url === row.normalized_url
        );

        if (existing) {
          Object.assign(existing, row);
          affected.push(existing);
        } else {
          const nowIso = new Date().toISOString();
          const inserted = {
            id: `page-${store.nextId++}`,
            first_discovered_at: nowIso,
            created_at: nowIso,
            last_checked_at: null,
            next_check_at: null,
            ...row,
          } as FakeRow;

          store.rows.push(inserted);
          affected.push(inserted);
        }
      }

      return selectAfterUpsert ? { data: affected, error: null } : { error: null };
    }

    if (updatePayload) {
      for (const row of store.rows) {
        if (filters.every((filter) => filter(row))) {
          Object.assign(row, updatePayload);
        }
      }

      return { error: null };
    }

    let rows = store.rows.filter((row) => filters.every((filter) => filter(row)));

    if (countOptions?.count === "exact" && countOptions.head) {
      return { count: rows.length, error: null };
    }

    if (orderField) {
      const field = orderField;

      rows = [...rows].sort((a, b) => {
        const av = String(a[field]);
        const bv = String(b[field]);

        if (av === bv) return 0;

        return (av < bv ? -1 : 1) * (orderAscending ? 1 : -1);
      });
    }

    if (range) {
      rows = rows.slice(range[0], range[1] + 1);
    }

    return { data: rows, error: null };
  }

  return builder;
}

beforeEach(() => {
  vi.clearAllMocks();
  store.rows = [];
  store.nextId = 1;
  fromSpy.mockImplementation((table: string) => {
    if (table !== "discovered_pages") {
      throw new Error(`unexpected table: ${table}`);
    }

    return createQueryBuilder();
  });
});

function candidate(overrides: Partial<DiscoveredPageCandidate> = {}): DiscoveredPageCandidate {
  const normalizedUrl = overrides.normalizedUrl ?? "https://www.example.com/product/1";

  return {
    rawUrl: normalizedUrl,
    normalizedUrl,
    hostname: "www.example.com",
    classification: { pageType: "product", confidence: 0.8, reason: "Matched path segment" },
    discoveryMethod: "sitemap",
    discoveredFrom: "https://www.example.com/sitemap.xml",
    robotsAllowed: true,
    discoveryStatus: "discovered",
    ...overrides,
  };
}

describe("upsertDiscoveredPages", () => {
  it("inserts new candidates and reports them as inserted", async () => {
    const result = await upsertDiscoveredPages("source-1", [
      candidate({ normalizedUrl: "https://www.example.com/product/1" }),
      candidate({ normalizedUrl: "https://www.example.com/product/2" }),
    ]);

    expect(result).toEqual({ inserted: 2, updated: 0 });
    expect(store.rows).toHaveLength(2);
  });

  it("is idempotent: re-upserting the same URL updates the existing row instead of duplicating it", async () => {
    await upsertDiscoveredPages("source-1", [candidate()]);
    const result = await upsertDiscoveredPages("source-1", [candidate()]);

    expect(result).toEqual({ inserted: 0, updated: 1 });
    expect(store.rows).toHaveLength(1);
  });

  it("bumps last_discovered_at on a repeat discovery without touching first_discovered_at", async () => {
    await upsertDiscoveredPages("source-1", [candidate()]);
    const firstSeenAt = store.rows[0].first_discovered_at;
    const firstLastDiscoveredAt = store.rows[0].last_discovered_at;

    await new Promise((resolve) => setTimeout(resolve, 5));
    await upsertDiscoveredPages("source-1", [candidate()]);

    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].first_discovered_at).toBe(firstSeenAt);
    expect(store.rows[0].last_discovered_at).not.toBe(firstLastDiscoveredAt);
  });

  it("keeps the same normalized URL isolated per data source", async () => {
    await upsertDiscoveredPages("source-1", [candidate()]);
    await upsertDiscoveredPages("source-2", [candidate()]);

    expect(store.rows).toHaveLength(2);
    expect(new Set(store.rows.map((row) => row.data_source_id))).toEqual(new Set(["source-1", "source-2"]));
  });

  it("returns zero counts for an empty candidate list without querying the database", async () => {
    const result = await upsertDiscoveredPages("source-1", []);

    expect(result).toEqual({ inserted: 0, updated: 0 });
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("getDiscoveredPages", () => {
  it("only returns pages for the requested source", async () => {
    await upsertDiscoveredPages("source-1", [candidate({ normalizedUrl: "https://www.example.com/a" })]);
    await upsertDiscoveredPages("source-2", [candidate({ normalizedUrl: "https://www.example.com/b" })]);

    const result = await getDiscoveredPages({ dataSourceId: "source-1", page: 1, pageSize: 25 });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.total).toBe(1);
      expect(result.pages).toHaveLength(1);
      expect(result.pages[0].url).toBe("https://www.example.com/a");
    }
  });

  it("paginates results", async () => {
    const candidates = Array.from({ length: 5 }, (_, i) => candidate({ normalizedUrl: `https://www.example.com/p${i}` }));

    await upsertDiscoveredPages("source-1", candidates);

    const firstPage = await getDiscoveredPages({ dataSourceId: "source-1", page: 1, pageSize: 2 });
    const secondPage = await getDiscoveredPages({ dataSourceId: "source-1", page: 2, pageSize: 2 });

    expect(firstPage.status === "ok" && firstPage.pages).toHaveLength(2);
    expect(secondPage.status === "ok" && secondPage.pages).toHaveLength(2);
    expect(firstPage.status === "ok" && firstPage.total).toBe(5);
  });

  it("filters by pageType when requested", async () => {
    await upsertDiscoveredPages("source-1", [
      candidate({ normalizedUrl: "https://www.example.com/product/1", classification: { pageType: "product", confidence: 0.8, reason: "x" } }),
      candidate({ normalizedUrl: "https://www.example.com/sitemap.xml", classification: { pageType: "sitemap", confidence: 0.9, reason: "x" } }),
    ]);

    const result = await getDiscoveredPages({ dataSourceId: "source-1", page: 1, pageSize: 25, pageType: "product" });

    expect(result.status === "ok" && result.pages).toHaveLength(1);
    expect(result.status === "ok" && result.pages[0].pageType).toBe("product");
  });

  it("filters by discoveryStatus when requested", async () => {
    await upsertDiscoveredPages("source-1", [
      candidate({ normalizedUrl: "https://www.example.com/product/1", discoveryStatus: "discovered" }),
      candidate({ normalizedUrl: "https://www.example.com/product/2", discoveryStatus: "blocked" }),
    ]);

    const result = await getDiscoveredPages({ dataSourceId: "source-1", page: 1, pageSize: 25, discoveryStatus: "discovered" });

    expect(result.status === "ok" && result.pages).toHaveLength(1);
    expect(result.status === "ok" && result.pages[0].discoveryStatus).toBe("discovered");
  });

  it("filters by discoveredFromContains (case-insensitive substring) when requested", async () => {
    await upsertDiscoveredPages("source-1", [
      candidate({ normalizedUrl: "https://www.example.com/a", discoveredFrom: "https://www.example.com/product-sitemap.xml" }),
      candidate({ normalizedUrl: "https://www.example.com/b", discoveredFrom: "https://www.example.com/post-sitemap.xml" }),
    ]);

    const result = await getDiscoveredPages({
      dataSourceId: "source-1",
      page: 1,
      pageSize: 25,
      discoveredFromContains: "PRODUCT",
    });

    expect(result.status === "ok" && result.pages).toHaveLength(1);
    expect(result.status === "ok" && result.pages[0].url).toBe("https://www.example.com/a");
  });
});

describe("upsertManualWatchUrl — Add Watch URL registration/promotion (task items 3/4)", () => {
  it("creates a new page_type='sale' row, discovery_method='manual', for a URL not seen before", async () => {
    const outcome = await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });

    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;

    expect(outcome.result.created).toBe(true);
    expect(outcome.result.promoted).toBe(false);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0]).toMatchObject({
      page_type: "sale",
      discovery_status: "discovered",
      discovery_method: "manual",
      watch_fingerprint: null,
      watch_last_changed_at: null,
    });
  });

  it("promotes an existing page_type='other' row back to 'sale' instead of duplicating it", async () => {
    await upsertDiscoveredPages("source-1", [
      candidate({
        normalizedUrl: "https://www.example.com/hot-deals/",
        classification: { pageType: "other", confidence: 0.4, reason: "no clear signal" },
      }),
    ]);
    expect(store.rows).toHaveLength(1);

    const outcome = await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });

    expect(outcome.status).toBe("ok");
    if (outcome.status !== "ok") return;

    expect(outcome.result.created).toBe(false);
    expect(outcome.result.promoted).toBe(true);
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].page_type).toBe("sale");
  });

  it("resets a stale watch_fingerprint/watch_last_changed_at from a prior registration to null", async () => {
    await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });
    store.rows[0].watch_fingerprint = "stale-fingerprint";
    store.rows[0].watch_last_changed_at = "2026-01-01T00:00:00.000Z";

    const outcome = await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });

    expect(outcome.status).toBe("ok");
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].watch_fingerprint).toBeNull();
    expect(store.rows[0].watch_last_changed_at).toBeNull();
  });

  it("is idempotent: registering the same URL twice never produces a duplicate row", async () => {
    await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });
    const secondOutcome = await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });

    expect(secondOutcome.status).toBe("ok");
    if (secondOutcome.status !== "ok") return;

    expect(secondOutcome.result.created).toBe(false);
    expect(secondOutcome.result.promoted).toBe(false);
    expect(store.rows).toHaveLength(1);
  });

  it("never writes to products/merchants/listings/price_history", async () => {
    await upsertManualWatchUrl({
      dataSourceId: "source-1",
      rawUrl: "https://www.example.com/hot-deals/",
      normalizedUrl: "https://www.example.com/hot-deals/",
    });

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("discovered_pages");
    }
  });
});

describe("upsertVerifiedWatchTargets — bulk AI Scout registration (Step 0 Part 5/7): O(1) round trips regardless of batch size", () => {
  it("returns zero counts and never queries the database for an empty target list", async () => {
    const result = await upsertVerifiedWatchTargets("source-1", []);

    expect(result).toEqual({ status: "ok", result: { created: 0, promoted: 0, unchanged: 0 } });
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("registers several brand-new targets in exactly one existence read plus one bulk upsert — never one round trip per target", async () => {
    const targets = [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
      { rawUrl: "https://www.example.com/clearance/", normalizedUrl: "https://www.example.com/clearance/" },
      { rawUrl: "https://www.example.com/warehouse-sale/", normalizedUrl: "https://www.example.com/warehouse-sale/" },
    ];

    const result = await upsertVerifiedWatchTargets("source-1", targets);

    expect(result).toEqual({ status: "ok", result: { created: 3, promoted: 0, unchanged: 0 } });
    expect(store.rows).toHaveLength(3);
    expect(store.rows.every((row) => row.page_type === "sale" && row.discovery_method === "manual" && row.watch_fingerprint === null)).toBe(true);
    // Exactly one query for the existence check plus one for the upsert —
    // the N+1 pattern this function replaces did one SELECT + one upsert
    // PER target (6 calls for 3 targets), not 2 total.
    expect(fromSpy).toHaveBeenCalledTimes(2);
  });

  it("promotes an existing non-sale row and reports it as promoted, not created", async () => {
    await upsertDiscoveredPages("source-1", [
      candidate({ normalizedUrl: "https://www.example.com/hot-deals/", classification: { pageType: "other", confidence: 0.4, reason: "x" } }),
    ]);

    const result = await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);

    expect(result).toEqual({ status: "ok", result: { created: 0, promoted: 1, unchanged: 0 } });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].page_type).toBe("sale");
  });

  it("does NOT write to an already page_type='sale' row — reports it unchanged and preserves its existing watch_fingerprint (Part 19: repeated Scan Now must not force a watcher re-baseline)", async () => {
    await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);
    store.rows[0].watch_fingerprint = "already-baselined-fingerprint";
    store.rows[0].watch_last_changed_at = "2026-01-01T00:00:00.000Z";

    const result = await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);

    expect(result).toEqual({ status: "ok", result: { created: 0, promoted: 0, unchanged: 1 } });
    expect(store.rows).toHaveLength(1);
    expect(store.rows[0].watch_fingerprint).toBe("already-baselined-fingerprint");
    expect(store.rows[0].watch_last_changed_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("dedupes repeated normalizedUrl entries within the same call", async () => {
    const result = await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);

    expect(result).toEqual({ status: "ok", result: { created: 1, promoted: 0, unchanged: 0 } });
    expect(store.rows).toHaveLength(1);
  });

  it("keeps identity isolated per data source, same (data_source_id, normalized_url) uniqueness as upsertManualWatchUrl", async () => {
    await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);
    await upsertVerifiedWatchTargets("source-2", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);

    expect(store.rows).toHaveLength(2);
    expect(new Set(store.rows.map((row) => row.data_source_id))).toEqual(new Set(["source-1", "source-2"]));
  });

  it("never writes to products/merchants/listings/price_history", async () => {
    await upsertVerifiedWatchTargets("source-1", [
      { rawUrl: "https://www.example.com/hot-deals/", normalizedUrl: "https://www.example.com/hot-deals/" },
    ]);

    for (const call of fromSpy.mock.calls) {
      expect(call[0]).toBe("discovered_pages");
    }
  });
});

describe("markDiscoveryChecked", () => {
  it("updates discovery_status and stamps last_checked_at for the given page", async () => {
    await upsertDiscoveredPages("source-1", [candidate()]);
    const id = store.rows[0].id;

    const success = await markDiscoveryChecked(id, { discoveryStatus: "error" });

    expect(success).toBe(true);
    expect(store.rows[0].discovery_status).toBe("error");
    expect(store.rows[0].last_checked_at).not.toBeNull();
  });
});
