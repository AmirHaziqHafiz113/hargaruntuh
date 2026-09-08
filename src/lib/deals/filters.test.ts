import { describe, expect, it } from "vitest";

import { buildDealsPageHref, parseDealFilters, resolveDealCatalogueView } from "./filters";

describe("buildDealsPageHref — params preserved across pagination", () => {
  it("carries q/filter/sort/pageSize forward onto the next page's link", () => {
    const href = buildDealsPageHref(
      { q: "phone", sort: "lowest-price", marketplace: "shopee", pageSize: "50" },
      2,
      "/admin/products"
    );

    expect(href).toBe("/admin/products?q=phone&sort=lowest-price&marketplace=shopee&pageSize=50&page=2");
  });

  it("omits page=1 (the default) rather than writing it explicitly", () => {
    const href = buildDealsPageHref({ q: "phone", pageSize: "50" }, 1, "/admin/products");

    expect(href).toBe("/admin/products?q=phone&pageSize=50");
  });

  it("drops empty-string params instead of round-tripping them", () => {
    const href = buildDealsPageHref({ q: "", marketplace: "shopee" }, 2, "/admin/imports");

    expect(href).toBe("/admin/imports?marketplace=shopee&page=2");
  });
});

describe("parseDealFilters — sort defaulting (task section 3: '/deals should default to newest-first')", () => {
  it("I: defaults to newest when no sort param is present at all", () => {
    expect(parseDealFilters({}).sort).toBe("newest");
  });

  it("J: sort=newest is accepted as-is", () => {
    expect(parseDealFilters({ sort: "newest" }).sort).toBe("newest");
  });

  it("K: sort=trending is accepted as-is", () => {
    expect(parseDealFilters({ sort: "trending" }).sort).toBe("trending");
  });

  it("L: sort=price-drop is accepted as-is", () => {
    expect(parseDealFilters({ sort: "price-drop" }).sort).toBe("price-drop");
  });

  it("M: an invalid/garbage sort value falls back to newest, never errors", () => {
    expect(parseDealFilters({ sort: "randomgarbage" }).sort).toBe("newest");
  });
});

describe("resolveDealCatalogueView (task section 4: named catalogue views must self-canonicalize)", () => {
  it("bare /deals (no params at all) resolves to the newest view", () => {
    const filters = parseDealFilters({});

    expect(resolveDealCatalogueView(filters, {})).toBe("newest");
  });

  it("N: ?sort=trending alone resolves to the trending view", () => {
    const raw = { sort: "trending" };
    const filters = parseDealFilters(raw);

    expect(resolveDealCatalogueView(filters, raw)).toBe("trending");
  });

  it("O: ?sort=price-drop alone resolves to the price-drop view", () => {
    const raw = { sort: "price-drop" };
    const filters = parseDealFilters(raw);

    expect(resolveDealCatalogueView(filters, raw)).toBe("price-drop");
  });

  it("?sort=newest alone resolves to the newest view", () => {
    const raw = { sort: "newest" };
    const filters = parseDealFilters(raw);

    expect(resolveDealCatalogueView(filters, raw)).toBe("newest");
  });

  it("M: an invalid sort normalizes to newest at the filter level, so it resolves to the SAME newest view as a genuine ?sort=newest request — never an error, never a fake fourth view", () => {
    const raw = { sort: "randomgarbage" };
    const filters = parseDealFilters(raw);

    expect(filters.sort).toBe("newest");
    expect(resolveDealCatalogueView(filters, raw)).toBe("newest");
  });

  it("a named sort combined with ANY other param (filter or page) is never treated as the canonical named view", () => {
    const raw = { sort: "trending", marketplace: "shopee" };
    const filters = parseDealFilters(raw);

    expect(resolveDealCatalogueView(filters, raw)).toBe("default");

    const rawWithPage = { sort: "trending", page: "2" };
    const filtersWithPage = parseDealFilters(rawWithPage);

    expect(resolveDealCatalogueView(filtersWithPage, rawWithPage)).toBe("default");
  });

  it("lowest-price/highest-price sorts are never treated as one of the three named views", () => {
    const raw = { sort: "lowest-price" };
    const filters = parseDealFilters(raw);

    expect(resolveDealCatalogueView(filters, raw)).toBe("default");
  });
});
