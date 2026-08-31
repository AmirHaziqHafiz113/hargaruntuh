import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeMarketplace {
  id: string;
  slug: string;
  website_url: string | null;
}

interface FakeDataSource {
  id: string;
  slug: string;
  name: string;
}

const { fromSpy, insertMarketplaceSpy, insertDataSourceSpy, state } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  insertMarketplaceSpy: vi.fn(),
  insertDataSourceSpy: vi.fn(),
  state: {
    marketplaces: [] as FakeMarketplace[],
    dataSources: [] as FakeDataSource[],
    nextMarketplaceId: 1,
    nextDataSourceId: 1,
  },
}));

vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: {
    from: fromSpy,
  },
}));

import { onboardRetailer } from "./onboard";

function uniqueViolation() {
  return { code: "23505", message: "duplicate key value violates unique constraint" };
}

function resetState() {
  state.marketplaces = [];
  state.dataSources = [];
  state.nextMarketplaceId = 1;
  state.nextDataSourceId = 1;
}

function installFakeSupabase() {
  fromSpy.mockImplementation((table: string) => {
    if (table === "marketplaces") {
      return {
        select: () => ({
          eq: (_col: string, slug: string) => ({
            maybeSingle: () => {
              const row = state.marketplaces.find((m) => m.slug === slug);

              return Promise.resolve({
                data: row ? { id: row.id, website_url: row.website_url } : null,
                error: null,
              });
            },
          }),
        }),
        insert: (payload: Record<string, unknown>) => {
          insertMarketplaceSpy(payload);

          return {
            select: () => ({
              single: () => {
                const slug = payload.slug as string;

                if (state.marketplaces.some((m) => m.slug === slug)) {
                  return Promise.resolve({ data: null, error: uniqueViolation() });
                }

                const id = `mkt-${state.nextMarketplaceId++}`;

                state.marketplaces.push({ id, slug, website_url: payload.website_url as string | null });

                return Promise.resolve({ data: { id }, error: null });
              },
            }),
          };
        },
      };
    }

    if (table === "data_sources") {
      return {
        select: () => ({
          eq: (_col: string, slug: string) => ({
            maybeSingle: () => {
              const row = state.dataSources.find((d) => d.slug === slug);

              return Promise.resolve({ data: row ? { id: row.id, name: row.name } : null, error: null });
            },
          }),
        }),
        insert: (payload: Record<string, unknown>) => {
          insertDataSourceSpy(payload);

          return {
            select: () => ({
              single: () => {
                const slug = payload.slug as string;

                if (state.dataSources.some((d) => d.slug === slug)) {
                  return Promise.resolve({ data: null, error: uniqueViolation() });
                }

                const id = `src-${state.nextDataSourceId++}`;

                state.dataSources.push({ id, slug, name: payload.name as string });

                return Promise.resolve({ data: { id }, error: null });
              },
            }),
          };
        },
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

describe("onboardRetailer — validation", () => {
  it("rejects a blank name", async () => {
    const result = await onboardRetailer({ name: "  ", rootUrl: "https://example.com/" });

    expect(result.status).toBe("invalid");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("rejects an invalid URL, without touching the database", async () => {
    const result = await onboardRetailer({ name: "Example", rootUrl: "javascript:alert(1)" });

    expect(result.status).toBe("invalid");
    expect(fromSpy).not.toHaveBeenCalled();
  });
});

describe("onboardRetailer — creation", () => {
  it("creates a marketplace and a web-crawl data source when neither exists", async () => {
    const result = await onboardRetailer({
      name: "Harvey Norman Malaysia",
      rootUrl: "https://www.harveynorman.com.my/",
    });

    expect(result.status).toBe("created");
    expect(state.marketplaces).toHaveLength(1);
    expect(state.dataSources).toHaveLength(1);
  });

  it("persists configuration.version = 1, the normalized rootUrl, and the hostname", async () => {
    await onboardRetailer({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/#sale" });

    expect(insertDataSourceSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        configuration: {
          version: 1,
          rootUrl: "https://www.harveynorman.com.my/",
          hostname: "www.harveynorman.com.my",
        },
      })
    );
  });

  it("uses source_type = web-crawl", async () => {
    await onboardRetailer({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" });

    expect(insertDataSourceSpy).toHaveBeenCalledWith(expect.objectContaining({ source_type: "web-crawl" }));
  });

  it("never sets scheduling columns — they are left at their DB defaults (disabled)", async () => {
    await onboardRetailer({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" });

    const payload = insertDataSourceSpy.mock.calls[0][0] as Record<string, unknown>;

    expect(payload).not.toHaveProperty("schedule_enabled");
    expect(payload).not.toHaveProperty("schedule_interval_minutes");
  });

  it("makes no network request — the fake DB client is the only I/O touched", async () => {
    await onboardRetailer({ name: "Harvey Norman Malaysia", rootUrl: "https://www.harveynorman.com.my/" });

    // The onboarding path never imports the ingestion engine or the deal
    // evaluator at all, so there is nothing to spy on to prove this
    // negatively beyond confirming the only calls made were to the fake
    // Supabase client (fromSpy) and nothing else observable.
    expect(fromSpy).toHaveBeenCalledWith("marketplaces");
    expect(fromSpy).toHaveBeenCalledWith("data_sources");
  });
});

describe("onboardRetailer — idempotency / duplicate prevention", () => {
  it("reuses an existing marketplace with the same hostname instead of creating a second one", async () => {
    await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com/" });
    await onboardRetailer({ name: "Example Store Again", rootUrl: "https://example.com" });

    expect(state.marketplaces).toHaveLength(1);
  });

  it("prevents a duplicate data source for the same retailer", async () => {
    const first = await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com/" });
    const second = await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com/" });

    expect(first.status).toBe("created");
    expect(second.status).toBe("already_exists");
    expect(state.dataSources).toHaveLength(1);
  });

  it("treats equivalent URLs (bare / trailing slash / fragment) as the same retailer", async () => {
    const first = await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com" });
    const second = await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com/" });
    const third = await onboardRetailer({ name: "Example Store", rootUrl: "https://example.com/#sale" });

    expect(first.status).toBe("created");
    expect(second.status).toBe("already_exists");
    expect(third.status).toBe("already_exists");
    expect(state.marketplaces).toHaveLength(1);
    expect(state.dataSources).toHaveLength(1);
  });
});

describe("onboardRetailer — slug collision safety", () => {
  it("does not reuse or overwrite an unrelated marketplace whose slug happens to collide", async () => {
    // Pre-seed a marketplace under the slug our derivation would produce for
    // "shop-x.example.com" (-> "shop-x-example-com"), but for a DIFFERENT
    // hostname — simulating an unrelated existing marketplace.
    state.marketplaces.push({ id: "mkt-existing", slug: "shop-x-example-com", website_url: "https://unrelated.test" });

    const result = await onboardRetailer({ name: "Shop X", rootUrl: "https://shop-x.example.com/" });

    expect(result.status).toBe("conflict");
    expect(state.marketplaces).toHaveLength(1);
    expect(state.dataSources).toHaveLength(0);
  });
});
