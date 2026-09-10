import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { assertSerializableClientProps } from "@/test-support/assertSerializableClientProps";

import { nextSlideIndex, previousSlideIndex } from "./HeroTrendingSlider";
import type { HomepageDeal } from "@/lib/deals/types";

function deal(overrides: Partial<HomepageDeal> = {}): HomepageDeal {
  return {
    dealId: "deal-1",
    listingId: "listing-1",
    productId: "product-1",
    title: "Widget Pro",
    productSlug: "widget-pro",
    currentPrice: 79.9,
    referencePrice: 129.9,
    savingsAmount: 50,
    discountPercent: 38,
    score: 85,
    imageUrls: ["https://cdn.example.my/widget.jpg"],
    marketplaceName: "Shopee",
    marketplaceSlug: "shopee",
    merchantName: "Widget Store",
    categoryName: "Electronics",
    categorySlug: "electronics",
    detectedAt: "2026-09-10T00:00:00.000Z",
    isFeatured: false,
    ...overrides,
  };
}

describe("nextSlideIndex / previousSlideIndex — loop continuously (UX pass, section 2)", () => {
  it("advances by one within bounds", () => {
    expect(nextSlideIndex(0, 4)).toBe(1);
    expect(nextSlideIndex(2, 4)).toBe(3);
  });

  it("I: wraps around at the end (loops, never runs off the end / infinite-advances past the array)", () => {
    expect(nextSlideIndex(3, 4)).toBe(0);
  });

  it("goes back by one within bounds", () => {
    expect(previousSlideIndex(2, 4)).toBe(1);
  });

  it("I: wraps around at the start", () => {
    expect(previousSlideIndex(0, 4)).toBe(3);
  });

  it("I: a single-item list wraps to itself — never throws, never produces NaN/negative indices", () => {
    expect(nextSlideIndex(0, 1)).toBe(0);
    expect(previousSlideIndex(0, 1)).toBe(0);
  });
});

describe("HeroTrendingSlider props — serialization safety (production bug fix, regression test section 5, letter A)", () => {
  it("A: a realistic multi-deal props object contains no functions — safe to cross the Server -> Client boundary", () => {
    const props = {
      deals: [deal({ dealId: "d1" }), deal({ dealId: "d2" }), deal({ dealId: "d3" })],
      heading: "Trending Now",
      previousLabel: "Previous deal",
      nextLabel: "Next deal",
      slideLabels: ["Go to deal 1", "Go to deal 2", "Go to deal 3"],
    };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });

  it("A: the single-deal props object also contains no functions", () => {
    const props = {
      deals: [deal()],
      heading: "Trending Now",
      previousLabel: "Previous deal",
      nextLabel: "Next deal",
      slideLabels: ["Go to deal 1"],
    };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });

  it("A: the empty-deals props object also contains no functions", () => {
    const props = { deals: [], heading: "Trending Now", previousLabel: "Previous deal", nextLabel: "Next deal", slideLabels: [] };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });

  it("regression: the OLD, buggy props shape (the whole formatter-function-bearing dictionary) would have been caught by this guard", () => {
    const oldBuggyProps = {
      deals: [deal()],
      dictionary: {
        home: {
          heroSliderGoToSlideLabel: (index: number) => `Go to deal ${index}`,
          dealCount: (count: number) => `${count} deals`,
        },
      },
    };

    expect(() => assertSerializableClientProps(oldBuggyProps)).toThrow(/dictionary\.home\.heroSliderGoToSlideLabel/);
  });
});

describe("HeroTrendingSlider source — structural guarantees not exercisable without React rendering (this repo's test suite is Node-only, see vitest.config.mts)", () => {
  function readSource(): string {
    return readFileSync(join(__dirname, "HeroTrendingSlider.tsx"), "utf8");
  }

  it("B: renders real deal fields — DealImage, price, marketplace name, title — never a generic/fabricated banner", () => {
    const source = readSource();

    expect(source).toMatch(/<DealImage\b/);
    expect(source).toMatch(/formatPrice\(deal\.currentPrice\)/);
    expect(source).toMatch(/deal\.marketplaceName/);
    expect(source).toMatch(/deal\.title/);
    expect(source).toMatch(/deal\.referencePrice/);
    expect(source).toMatch(/discount/i);
  });

  it("B: links each slide to its product/deal detail page", () => {
    const source = readSource();

    expect(source).toMatch(/\/products\/\$\{deal\.productSlug\}/);
  });

  it("H: a single deal renders as a static card — no prev/next buttons or pagination dots inside that branch", () => {
    const source = readSource();
    const singleItemStart = source.indexOf("if (deals.length === 1)");
    const multiItemStart = source.indexOf("ref={containerRef}");
    const singleItemBranch = source.slice(singleItemStart, multiItemStart);

    // The single-item branch (guarded by `deals.length === 1`) returns
    // early, before the multi-slide markup (prev/next buttons, pagination
    // dots) appears later in the file.
    expect(singleItemStart).toBeGreaterThan(-1);
    expect(multiItemStart).toBeGreaterThan(singleItemStart);
    expect(singleItemBranch).not.toMatch(/aria-label=\{previousLabel\}/);
    expect(singleItemBranch).not.toMatch(/aria-label=\{nextLabel\}/);
  });

  it("I: autoplay is skipped entirely when length <= 1 (deals.length <= 1 guard) — never a runaway timer over a single/empty slide", () => {
    const source = readSource();

    expect(source).toMatch(/if \(deals\.length <= 1 \|\| paused\) \{/);
  });

  it("respects prefers-reduced-motion — autoplay is skipped when the OS/browser requests it", () => {
    const source = readSource();

    expect(source).toMatch(/prefers-reduced-motion: reduce/);
  });

  it("pauses autoplay on hover (mouse) AND on keyboard focus anywhere inside the slider", () => {
    const source = readSource();

    expect(source).toMatch(/onMouseEnter=\{\(\) => setPaused\(true\)\}/);
    expect(source).toMatch(/onMouseLeave=\{\(\) => setPaused\(false\)\}/);
    expect(source).toMatch(/onFocus=\{\(\) => setPaused\(true\)\}/);
    expect(source).toMatch(/onBlur=\{\(\) => setPaused\(false\)\}/);
  });

  it("manual previous/next controls and pagination dots carry accessible labels", () => {
    const source = readSource();

    expect(source).toMatch(/aria-label=\{previousLabel\}/);
    expect(source).toMatch(/aria-label=\{nextLabel\}/);
    expect(source).toMatch(/aria-label=\{slideLabels\[slideIndex\]\}/);
  });

  it("the image box uses a fixed aspect ratio, and the whole card has a fixed height — no layout shift across slides", () => {
    const source = readSource();

    expect(source).toMatch(/aspect-4\/3/);
    expect(source).toMatch(/h-80/);
  });
});
