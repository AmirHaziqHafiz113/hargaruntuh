import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeDataSource {
  id: string;
  name?: string;
  source_type: string;
  configuration: Record<string, unknown>;
  is_active: boolean;
}

interface FakeDiscoveredPage {
  id: string;
  data_source_id: string;
  normalized_url: string;
  page_type: string;
}

const { fromSpy, state } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  state: {
    dataSources: [] as FakeDataSource[],
    discoveredPages: [] as FakeDiscoveredPage[],
  },
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { setRetailerActive, updateRetailer } from "./update";

function resetState() {
  state.dataSources = [
    {
      id: "source-1",
      source_type: "web-crawl",
      configuration: { version: 1, rootUrl: "https://www.example.com/", hostname: "www.example.com" },
      is_active: true,
    },
  ];
  state.discoveredPages = [];
}

function installFakeSupabase() {
  fromSpy.mockImplementation((table: string) => {
    if (table === "data_sources") {
      return {
        select: () => ({
          eq: (_col: string, id: string) => ({
            maybeSingle: () => {
              const row = state.dataSources.find((s) => s.id === id);

              return Promise.resolve({ data: row ?? null, error: null });
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            const row = state.dataSources.find((s) => s.id === id);

            if (!row) {
              return Promise.resolve({ error: { message: "not found" } });
            }

            Object.assign(row, payload);

            return Promise.resolve({ error: null });
          },
        }),
      };
    }

    if (table === "discovered_pages") {
      return {
        select: () => ({
          eq: (_col1: string, dataSourceId: string) => ({
            eq: (_col2: string, pageType: string) => {
              const rows = state.discoveredPages.filter((p) => p.data_source_id === dataSourceId && p.page_type === pageType);

              return Promise.resolve({ data: rows, error: null });
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            const row = state.discoveredPages.find((p) => p.id === id);

            if (!row) {
              return Promise.resolve({ error: { message: "not found" } });
            }

            Object.assign(row, payload);

            return Promise.resolve({ error: null });
          },
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetState();
  installFakeSupabase();
});

describe("updateRetailer — rename", () => {
  it("updates the name and leaves the configuration untouched", async () => {
    const result = await updateRetailer({ dataSourceId: "source-1", name: "New Name" });

    expect(result).toEqual({ status: "ok", demotedWatchTargets: 0 });
    expect(state.dataSources[0].name).toBe("New Name");
    expect(state.dataSources[0].configuration).toEqual({
      version: 1,
      rootUrl: "https://www.example.com/",
      hostname: "www.example.com",
    });
  });

  it("rejects a blank name", async () => {
    const result = await updateRetailer({ dataSourceId: "source-1", name: "   " });

    expect(result.status).toBe("invalid");
  });
});

describe("updateRetailer — root URL update", () => {
  it("normalizes and persists a new root URL", async () => {
    const result = await updateRetailer({ dataSourceId: "source-1", rootUrl: "https://www.example.com/my" });

    expect(result.status).toBe("ok");
    expect(state.dataSources[0].configuration).toEqual({
      version: 1,
      rootUrl: "https://www.example.com/my",
      hostname: "www.example.com",
    });
  });

  it("rejects an unsafe URL (private IP literal) without writing anything", async () => {
    const result = await updateRetailer({ dataSourceId: "source-1", rootUrl: "https://127.0.0.1/" });

    expect(result.status).toBe("invalid");
    expect(state.dataSources[0].configuration.rootUrl).toBe("https://www.example.com/");
  });

  it("rejects a javascript: URL", async () => {
    const result = await updateRetailer({ dataSourceId: "source-1", rootUrl: "javascript:alert(1)" });

    expect(result.status).toBe("invalid");
  });
});

describe("updateRetailer — root-path scope narrowing demotes out-of-scope watch targets, never deletes history", () => {
  it("demotes a now-out-of-scope 'sale' row to 'other' and leaves an in-scope one alone", async () => {
    state.discoveredPages = [
      { id: "page-my", data_source_id: "source-1", normalized_url: "https://www.example.com/my/hot-deals/", page_type: "sale" },
      { id: "page-fr", data_source_id: "source-1", normalized_url: "https://www.example.com/fr/hot-deals/", page_type: "sale" },
    ];

    const result = await updateRetailer({ dataSourceId: "source-1", rootUrl: "https://www.example.com/my/" });

    expect(result).toEqual({ status: "ok", demotedWatchTargets: 1 });
    expect(state.discoveredPages.find((p) => p.id === "page-my")?.page_type).toBe("sale");
    expect(state.discoveredPages.find((p) => p.id === "page-fr")?.page_type).toBe("other");
    // The row itself is never removed from state — only page_type changes.
    expect(state.discoveredPages).toHaveLength(2);
  });

  it("demotes nothing when the root widens back to '/'", async () => {
    state.dataSources[0].configuration = { version: 1, rootUrl: "https://www.example.com/my/", hostname: "www.example.com" };
    state.discoveredPages = [
      { id: "page-fr", data_source_id: "source-1", normalized_url: "https://www.example.com/fr/hot-deals/", page_type: "sale" },
    ];

    const result = await updateRetailer({ dataSourceId: "source-1", rootUrl: "https://www.example.com/" });

    expect(result).toEqual({ status: "ok", demotedWatchTargets: 0 });
    expect(state.discoveredPages[0].page_type).toBe("sale");
  });
});

describe("updateRetailer — source eligibility", () => {
  it("returns not_found for an unknown source", async () => {
    const result = await updateRetailer({ dataSourceId: "missing", name: "X" });

    expect(result).toEqual({ status: "not_found" });
  });

  it("returns not_web_crawl for a non-web-crawl source", async () => {
    state.dataSources[0].source_type = "feed";

    const result = await updateRetailer({ dataSourceId: "source-1", name: "X" });

    expect(result).toEqual({ status: "not_web_crawl" });
  });
});

describe("setRetailerActive — deactivate/reactivate", () => {
  it("deactivates without touching discovered_pages", async () => {
    const result = await setRetailerActive("source-1", false);

    expect(result).toEqual({ status: "ok" });
    expect(state.dataSources[0].is_active).toBe(false);
    expect(fromSpy).not.toHaveBeenCalledWith("discovered_pages");
  });

  it("reactivates", async () => {
    state.dataSources[0].is_active = false;

    const result = await setRetailerActive("source-1", true);

    expect(result).toEqual({ status: "ok" });
    expect(state.dataSources[0].is_active).toBe(true);
  });

  it("returns not_found for an unknown source", async () => {
    const result = await setRetailerActive("missing", false);

    expect(result).toEqual({ status: "not_found" });
  });
});
