import { describe, expect, it } from "vitest";

import { HOMEPAGE_SECTION_GRID_CLASS, HOMEPAGE_SECTION_MAX_CARDS, selectHomepageSectionDeals } from "./homepage-sections";

function fakeDeals(count: number): { dealId: string }[] {
  return Array.from({ length: count }, (_, index) => ({ dealId: `deal-${index}` }));
}

describe("selectHomepageSectionDeals (task section 1: 'maximum 8 visible cards per section')", () => {
  it("A: caps at HOMEPAGE_SECTION_MAX_CARDS (8) when more are available", () => {
    const result = selectHomepageSectionDeals(fakeDeals(20));

    expect(result).toHaveLength(HOMEPAGE_SECTION_MAX_CARDS);
    expect(HOMEPAGE_SECTION_MAX_CARDS).toBe(8);
  });

  it("C: never pads the result — fewer than 8 available renders exactly what exists, no placeholder entries", () => {
    const result = selectHomepageSectionDeals(fakeDeals(3));

    expect(result).toHaveLength(3);
    expect(result.every((deal) => deal !== null && deal !== undefined)).toBe(true);
  });

  it("returns an empty array unchanged when there are zero deals — never fabricates any", () => {
    expect(selectHomepageSectionDeals([])).toEqual([]);
  });

  it("preserves the caller's existing order — never re-sorts (score/discount/detected_at ranking is the caller's job)", () => {
    const deals = fakeDeals(10);

    expect(selectHomepageSectionDeals(deals)).toEqual(deals.slice(0, 8));
  });

  it("exactly 8 available deals renders all 8, none dropped", () => {
    const result = selectHomepageSectionDeals(fakeDeals(8));

    expect(result).toHaveLength(8);
  });
});

describe("HOMEPAGE_SECTION_GRID_CLASS (task section 1: '4 columns on laptop... do NOT use an auto-fit rule')", () => {
  it("B: uses an explicit lg:grid-cols-4 breakpoint — 4 columns on laptop/desktop", () => {
    expect(HOMEPAGE_SECTION_GRID_CLASS).toContain("lg:grid-cols-4");
  });

  it("never uses an auto-fit/auto-fill rule, which produces unpredictable column counts", () => {
    expect(HOMEPAGE_SECTION_GRID_CLASS).not.toContain("auto-fit");
    expect(HOMEPAGE_SECTION_GRID_CLASS).not.toContain("auto-fill");
  });

  it("provides a usable compact mobile layout and a tablet step, not just mobile->desktop", () => {
    expect(HOMEPAGE_SECTION_GRID_CLASS).toContain("grid-cols-2");
    expect(HOMEPAGE_SECTION_GRID_CLASS).toContain("sm:grid-cols-3");
  });
});
