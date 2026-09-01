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

function mockTables(config: { discoveredPages: Array<{ data_source_id: string; last_checked_at: string | null }> }) {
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
        select: () => ({
          eq: () => ({
            eq: () => Promise.resolve({ data: config.discoveredPages, error: null }),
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
        { data_source_id: "source-1", last_checked_at: "2026-01-01T00:00:00.000Z" },
        { data_source_id: "source-1", last_checked_at: "2026-01-02T00:00:00.000Z" },
        { data_source_id: "source-1", last_checked_at: null },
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
        return { select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: "boom" } }) }) }) };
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
