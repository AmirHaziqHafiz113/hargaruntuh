import { describe, expect, it } from "vitest";

import { categories } from "@/config/categories";

import { buildCategoryNavItems } from "./nav-items";

describe("buildCategoryNavItems (cleanup task: Categories navbar dropdown)", () => {
  it("A: uses the real canonical categories from src/config/categories.ts — never a second hardcoded list", () => {
    const items = buildCategoryNavItems(categories, {});

    expect(items).toHaveLength(categories.length);
    expect(items.map((item) => item.slug)).toEqual(categories.map((category) => category.slug));
  });

  it("B: every item links to /category/{slug} — the existing public category route", () => {
    const items = buildCategoryNavItems(categories, {});

    for (const item of items) {
      expect(item.href).toBe(`/category/${item.slug}`);
    }
  });

  it("prefers the localized dictionary name when available", () => {
    const items = buildCategoryNavItems([categories[0]], { [categories[0].slug]: { name: "Localized Name" } });

    expect(items[0].name).toBe("Localized Name");
  });

  it("falls back to the static config name when no localized entry exists", () => {
    const items = buildCategoryNavItems([categories[0]], {});

    expect(items[0].name).toBe(categories[0].name);
  });

  it("returns an empty array for an empty category list", () => {
    expect(buildCategoryNavItems([], {})).toEqual([]);
  });
});
