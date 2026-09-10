import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase", () => ({ supabase: { from: fromSpy } }));

import { getPublicProductSitemapEntries } from "./public-product";

/** Records every `.eq()`/`.not()`/`.limit()` call so the test can assert exactly which filters the sitemap query applies, without a live database. */
function chainableQuery(result: { data: unknown; error: unknown }) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const chain: Record<string, unknown> = { __calls: calls };

  for (const method of ["select", "eq", "not", "limit"]) {
    chain[method] = (...args: unknown[]) => {
      calls.push({ method, args });

      return chain;
    };
  }

  chain.then = (resolve: (value: unknown) => unknown) => resolve(result);

  return chain;
}

beforeEach(() => {
  fromSpy.mockReset();
});

describe("getPublicProductSitemapEntries — hidden/archived exclusion (SEO/organic-discovery readiness task, section 2/12)", () => {
  it("filters products by status = 'active' — a hidden or archived product is never eligible for the sitemap", async () => {
    const chain = chainableQuery({ data: [], error: null });

    fromSpy.mockReturnValue(chain);

    await getPublicProductSitemapEntries();

    const calls = (chain as { __calls: Array<{ method: string; args: unknown[] }> }).__calls;
    const statusFilter = calls.find((call) => call.method === "eq" && call.args[0] === "status");

    expect(statusFilter).toBeDefined();
    expect(statusFilter?.args[1]).toBe("active");
  });

  it("filters listings by is_active = true — a product with only inactive listings is never eligible", async () => {
    const chain = chainableQuery({ data: [], error: null });

    fromSpy.mockReturnValue(chain);

    await getPublicProductSitemapEntries();

    const calls = (chain as { __calls: Array<{ method: string; args: unknown[] }> }).__calls;
    const activeListingFilter = calls.find((call) => call.method === "eq" && call.args[0] === "listings.is_active");

    expect(activeListingFilter).toBeDefined();
    expect(activeListingFilter?.args[1]).toBe(true);
  });

  it("excludes products with no slug — a product with no public route can never be sitemap-eligible", async () => {
    const chain = chainableQuery({ data: [], error: null });

    fromSpy.mockReturnValue(chain);

    await getPublicProductSitemapEntries();

    const calls = (chain as { __calls: Array<{ method: string; args: unknown[] }> }).__calls;
    const slugFilter = calls.find((call) => call.method === "not" && call.args[0] === "slug");

    expect(slugFilter).toBeDefined();
    expect(slugFilter?.args[1]).toBe("is");
    expect(slugFilter?.args[2]).toBeNull();
  });

  it("never throws and returns an empty array on a query failure", async () => {
    const chain = chainableQuery({ data: null, error: { message: "db down" } });

    fromSpy.mockReturnValue(chain);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const entries = await getPublicProductSitemapEntries();

    expect(entries).toEqual([]);

    consoleErrorSpy.mockRestore();
  });
});
