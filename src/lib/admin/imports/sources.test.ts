import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { getAdminSources } from "./sources";

const WEB_CRAWL_SOURCE = {
  id: "source-1",
  name: "ASUS Malaysia",
  slug: "asus-my-site",
  source_type: "web-crawl",
  is_active: true,
  last_success_at: null,
  marketplace: { name: "ASUS Malaysia", slug: "asus-my" },
  schedule_enabled: false,
  schedule_interval_minutes: null,
  next_run_at: null,
  last_scheduled_at: null,
};

interface DiscoveredPageRow {
  data_source_id: string;
  page_type: string;
  discovery_status: string;
  last_checked_at: string | null;
  last_discovered_at: string;
}

interface DiscoveryFailureEventRow {
  source_id: string | null;
  occurred_at: string;
}

function watchTargetRow(overrides: Partial<DiscoveredPageRow> = {}): DiscoveredPageRow {
  return {
    data_source_id: "source-1",
    page_type: "sale",
    discovery_status: "discovered",
    last_checked_at: null,
    last_discovered_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function mockTables(config: { discoveredPages: DiscoveredPageRow[]; discoveryFailureEvents?: DiscoveryFailureEventRow[] }) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") {
      return {
        select: () => ({
          order: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
          eq: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
        }),
      };
    }

    if (table === "import_runs") {
      return {
        select: () => ({
          order: () => ({
            limit: () => Promise.resolve({ data: [], error: null }),
          }),
        }),
      };
    }

    if (table === "discovered_pages") {
      return {
        select: () => Promise.resolve({ data: config.discoveredPages, error: null }),
      };
    }

    if (table === "operational_events") {
      return {
        select: () => ({
          eq: () => ({
            not: () => Promise.resolve({ data: config.discoveryFailureEvents ?? [], error: null }),
          }),
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getAdminSources — dealPageCount / lastWatchCheckedAt (Step 0 Part 5/18)", () => {
  it("counts current watch targets and picks the most recent last_checked_at", async () => {
    mockTables({
      discoveredPages: [
        watchTargetRow({ last_checked_at: "2026-01-01T00:00:00.000Z" }),
        watchTargetRow({ last_checked_at: "2026-01-02T00:00:00.000Z" }),
        watchTargetRow({ last_checked_at: null }),
      ],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(3);
      expect(result.sources[0].lastWatchCheckedAt).toBe("2026-01-02T00:00:00.000Z");
    }
  });

  it("defaults to 0 / null for a source with zero current watch targets", async () => {
    mockTables({ discoveredPages: [] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].lastWatchCheckedAt).toBeNull();
      expect(result.sources[0].hasDiscoveryActivity).toBe(false);
    }
  });

  it("degrades to 0/null (never throws/errors the whole page) when the watch-summary query fails", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "data_sources") {
        return {
          select: () => ({
            order: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
            eq: () => Promise.resolve({ data: [WEB_CRAWL_SOURCE], error: null }),
          }),
        };
      }

      if (table === "import_runs") {
        return { select: () => ({ order: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
      }

      if (table === "discovered_pages") {
        return { select: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
      }

      throw new Error(`unexpected table: ${table}`);
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
    }
  });
});

describe("getAdminSources — hasDiscoveryActivity / lastAnyActivityAt (Scan Now 'Needs Attention' fix)", () => {
  it("D: a source with non-sale discovered_pages rows (a scan ran, found pages, but none qualified as deal hubs) has hasDiscoveryActivity=true even though dealPageCount stays 0", async () => {
    mockTables({
      discoveredPages: [
        watchTargetRow({ page_type: "product", discovery_status: "discovered", last_discovered_at: "2026-01-03T00:00:00.000Z" }),
        watchTargetRow({ page_type: "category", discovery_status: "discovered", last_discovered_at: "2026-01-04T00:00:00.000Z" }),
      ],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].hasDiscoveryActivity).toBe(true);
      expect(result.sources[0].lastAnyActivityAt).toBe("2026-01-04T00:00:00.000Z");
    }
  });

  it("a genuinely never-scanned source (0 discovered_pages rows, 0 discovery-failure events) has hasDiscoveryActivity=false", async () => {
    mockTables({ discoveredPages: [], discoveryFailureEvents: [] });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].hasDiscoveryActivity).toBe(false);
      expect(result.sources[0].lastAnyActivityAt).toBeNull();
    }
  });

  it("a source with 0 discovered_pages rows but a recorded retailer_discovery_failed event (robots.txt itself was unreachable) still has hasDiscoveryActivity=true", async () => {
    mockTables({
      discoveredPages: [],
      discoveryFailureEvents: [{ source_id: "source-1", occurred_at: "2026-01-05T00:00:00.000Z" }],
    });

    const result = await getAdminSources();

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.sources[0].dealPageCount).toBe(0);
      expect(result.sources[0].hasDiscoveryActivity).toBe(true);
      expect(result.sources[0].lastAnyActivityAt).toBe("2026-01-05T00:00:00.000Z");
    }
  });
});
