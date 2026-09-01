import { describe, expect, it } from "vitest";

import { buildDealsPageHref } from "./filters";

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
