import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, getDiscoveredPagesMock, upsertManualWatchUrlMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  getDiscoveredPagesMock: vi.fn(),
  upsertManualWatchUrlMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/repository", () => ({
  getDiscoveredPages: getDiscoveredPagesMock,
  upsertManualWatchUrl: upsertManualWatchUrlMock,
}));

import { disableWatchTarget, listWatchTargets, reactivateWatchTarget } from "./watch-target-admin";

const OWNED_PAGE = { id: "page-1", url: "https://www.example.com/hot-deals/", normalized_url: "https://www.example.com/hot-deals/" };

function mockPageLookup(row: unknown) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "discovered_pages") {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: row, error: null }),
            }),
          }),
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: () => {
            updatePayloads.push(payload);

            return Promise.resolve({ error: null });
          },
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

let updatePayloads: Record<string, unknown>[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  updatePayloads = [];
  mockPageLookup(OWNED_PAGE);
});

describe("listWatchTargets — READ (Part D)", () => {
  it("lists only page_type='sale' rows for the source", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "ok", pages: [{ id: "page-1" }], total: 1 });

    const result = await listWatchTargets("source-1");

    expect(result).toEqual({ status: "ok", targets: [{ id: "page-1" }] });
    expect(getDiscoveredPagesMock).toHaveBeenCalledWith(expect.objectContaining({ dataSourceId: "source-1", pageType: "sale" }));
  });

  it("returns error when the underlying read fails", async () => {
    getDiscoveredPagesMock.mockResolvedValue({ status: "error" });

    const result = await listWatchTargets("source-1");

    expect(result).toEqual({ status: "error" });
  });
});

describe("disableWatchTarget — 'Stop Watching' never deletes the row (Part D)", () => {
  it("demotes page_type to 'other' via an UPDATE, never a delete", async () => {
    const result = await disableWatchTarget("source-1", "page-1");

    expect(result).toEqual({ status: "ok" });
    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toEqual(
      expect.objectContaining({ page_type: "other", page_type_reason: expect.stringContaining("disabled") })
    );
  });

  it("returns not_found for a page that does not belong to this source", async () => {
    mockPageLookup(null);

    const result = await disableWatchTarget("source-1", "page-missing");

    expect(result).toEqual({ status: "not_found" });
    expect(updatePayloads).toHaveLength(0);
  });
});

describe("reactivateWatchTarget — re-enable, no duplicates (Part D)", () => {
  it("reuses upsertManualWatchUrl for a clean re-baseline", async () => {
    upsertManualWatchUrlMock.mockResolvedValue({ status: "ok", result: { id: "page-1", created: false, promoted: true } });

    const result = await reactivateWatchTarget("source-1", "page-1");

    expect(result).toEqual({ status: "ok" });
    expect(upsertManualWatchUrlMock).toHaveBeenCalledWith({
      dataSourceId: "source-1",
      rawUrl: OWNED_PAGE.url,
      normalizedUrl: OWNED_PAGE.normalized_url,
    });
    expect(upsertManualWatchUrlMock).toHaveBeenCalledTimes(1);
  });

  it("returns not_found for an unowned page", async () => {
    mockPageLookup(null);

    const result = await reactivateWatchTarget("source-1", "page-missing");

    expect(result).toEqual({ status: "not_found" });
    expect(upsertManualWatchUrlMock).not.toHaveBeenCalled();
  });

  it("returns error when the repository upsert fails", async () => {
    upsertManualWatchUrlMock.mockResolvedValue({ status: "error" });

    const result = await reactivateWatchTarget("source-1", "page-1");

    expect(result).toEqual({ status: "error" });
  });
});
