import { describe, expect, it } from "vitest";

import { categories } from "@/config/categories";

import { RELATED_CATEGORIES_LIMIT, selectRelatedCategories } from "./related";

describe("selectRelatedCategories", () => {
  it("excludes the current category", () => {
    const related = selectRelatedCategories(categories[0].slug);

    expect(related.some((category) => category.slug === categories[0].slug)).toBe(false);
  });

  it("caps at RELATED_CATEGORIES_LIMIT by default", () => {
    const related = selectRelatedCategories(categories[0].slug);

    expect(related.length).toBeLessThanOrEqual(RELATED_CATEGORIES_LIMIT);
  });

  it("respects a custom limit", () => {
    expect(selectRelatedCategories(categories[0].slug, 2)).toHaveLength(2);
  });

  it("returns every other category (deterministic, no ranking) when unknown slug is given", () => {
    const related = selectRelatedCategories("not-a-real-category", 100);

    expect(related).toHaveLength(categories.length);
  });

  it("preserves config order", () => {
    const related = selectRelatedCategories(categories[0].slug, 100);

    expect(related.map((c) => c.slug)).toEqual(categories.slice(1).map((c) => c.slug));
  });
});
