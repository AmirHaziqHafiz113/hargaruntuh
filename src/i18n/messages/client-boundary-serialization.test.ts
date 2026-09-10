import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { assertSerializableClientProps } from "@/test-support/assertSerializableClientProps";

import { en } from "./en";

/**
 * Regression suite for the production homepage 500: "Functions cannot be
 * passed directly to Client Components unless you explicitly expose it by
 * marking it with 'use server'." Root cause was HeroTrendingSlider.tsx
 * (a "use client" component) accepting `dictionary: Dictionary` — the
 * WHOLE translation dictionary, which contains formatter functions in
 * every section (home.dealCount, deals.resultCount, search.resultCount,
 * productDetail.priceOptionsDescription, and more) — not just `.home`.
 * That single prop crashed the entire homepage render.
 *
 * This file uses the REAL, production `en` dictionary (not a hand-rolled
 * fixture) so a regression here would be caught even if a future edit adds
 * a new formatter function to a section these tests already cover.
 */

describe("Client component prop shapes stay serializable (regression: production homepage 500, section 5, letters D/E/F)", () => {
  it("D: /deals — MobileFilterSheet's actual props (dictionary.common.filters/closeFilters, resolved to strings) are serializable", () => {
    const props = {
      triggerLabel: en.common.filters,
      closeLabel: en.common.closeFilters,
      activeCount: 2,
    };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });

  it("E: /search has NO client-component boundary at all — verified by import audit, not by constructing safe props for a component that doesn't exist there", () => {
    // src/app/(public)/search/page.tsx renders ProductSearchForm and
    // SearchBrowseSuggestions, both plain Server Components (no "use
    // client", confirmed by reading their source directly) — /search is
    // therefore structurally immune to this entire bug class today. This
    // test locks that in with a real source check rather than assuming it.
    const searchPageSource = readFileSync(
      join(__dirname, "..", "..", "app", "(public)", "search", "page.tsx"),
      "utf8"
    );
    const importedComponentFiles = [
      join(__dirname, "..", "..", "components", "products", "ProductSearchForm.tsx"),
      join(__dirname, "..", "..", "components", "products", "SearchBrowseSuggestions.tsx"),
    ];

    expect(searchPageSource).not.toMatch(/"use client"/);

    for (const file of importedComponentFiles) {
      expect(readFileSync(file, "utf8")).not.toMatch(/"use client"/);
    }
  });

  it("F: /products/[slug] — PriceAlertTrigger/ConfirmAlertForm's actual props (the REAL dictionary.priceAlert slice) are serializable", () => {
    expect(() => assertSerializableClientProps(en.priceAlert)).not.toThrow();
  });

  it("F: the hero slider's actual resolved props (built the same way HeroSection.tsx builds them) are serializable", () => {
    const deals = [{ dealId: "d1", title: "Widget" }];
    const props = {
      deals,
      heading: en.home.heroSliderHeading,
      previousLabel: en.home.heroSliderPreviousLabel,
      nextLabel: en.home.heroSliderNextLabel,
      slideLabels: deals.map((_, i) => en.home.heroSliderGoToSlideLabel(i + 1)),
    };

    expect(() => assertSerializableClientProps(props)).not.toThrow();
  });

  it("regression: passing the RAW dictionary sections (the old, buggy shape) is correctly rejected by the guard — proves the guard would have caught this bug", () => {
    expect(() => assertSerializableClientProps({ home: en.home })).toThrow(/function/);
    expect(() => assertSerializableClientProps({ deals: en.deals })).toThrow(/function/);
    expect(() => assertSerializableClientProps({ search: en.search })).toThrow(/function/);
    expect(() => assertSerializableClientProps({ productDetail: en.productDetail })).toThrow(/function/);
  });
});

describe("Translation formatter functions remain fully intact and callable SERVER-SIDE (section 5, letter G)", () => {
  it("G: home.dealCount / home.emptyDeals / home.howItWorksTitle still work", () => {
    expect(en.home.dealCount(5)).toBeTypeOf("string");
    expect(en.home.emptyDeals("Cheapskit")).toBeTypeOf("string");
    expect(en.home.howItWorksTitle("Cheapskit")).toBeTypeOf("string");
  });

  it("G: deals.resultCount / products.resultCount still work", () => {
    expect(en.deals.resultCount(1, 24, 100)).toBeTypeOf("string");
    expect(en.products.resultCount(1, 24, 100)).toBeTypeOf("string");
  });

  it("G: search.promptWithQuery / resultCount / noResults / metaDescriptionDefault / metaTitleWithQuery / metaDescriptionWithQuery still work", () => {
    expect(en.search.promptWithQuery("earbuds")).toBeTypeOf("string");
    expect(en.search.resultCount(1, 24, 100)).toBeTypeOf("string");
    expect(en.search.noResults("earbuds")).toBeTypeOf("string");
    expect(en.search.metaDescriptionDefault("Cheapskit")).toBeTypeOf("string");
    expect(en.search.metaTitleWithQuery("earbuds")).toBeTypeOf("string");
    expect(en.search.metaDescriptionWithQuery("earbuds", "Cheapskit")).toBeTypeOf("string");
  });

  it("G: productDetail's formatter functions (priceOptionsDescription, noHistory, ratingCount, descriptionByBrand/NoBrand, descriptionAvailableAt, descriptionTracksHistory, viewDealCta, priceChartSummary, marketComparison*) still work", () => {
    expect(en.productDetail.priceOptionsDescription("Cheapskit")).toBeTypeOf("string");
    expect(en.productDetail.noHistory("Cheapskit")).toBeTypeOf("string");
    expect(en.productDetail.ratingCount(120)).toBeTypeOf("string");
    expect(en.productDetail.descriptionByBrand("Widget Pro", "Aureus")).toBeTypeOf("string");
    expect(en.productDetail.descriptionNoBrand("Widget Pro")).toBeTypeOf("string");
    expect(en.productDetail.descriptionAvailableAt("Shopee, Lazada")).toBeTypeOf("string");
    expect(en.productDetail.descriptionTracksHistory("Cheapskit")).toBeTypeOf("string");
    expect(en.productDetail.viewDealCta("Shopee")).toBeTypeOf("string");
    expect(en.productDetail.priceChartSummary("RM 79.90", "RM 129.90", "RM 99.90")).toBeTypeOf("string");
    expect(en.productDetail.marketComparisonCheaperElsewhereDetail("RM 69.90")).toBeTypeOf("string");
    expect(en.productDetail.marketComparisonVerifiedAsOf("2026-09-11")).toBeTypeOf("string");
  });

  it("G: hero slider's own formatter function (heroSliderGoToSlideLabel) still works", () => {
    expect(en.home.heroSliderGoToSlideLabel(1)).toBeTypeOf("string");
    expect(en.home.heroSliderGoToSlideLabel(3)).toContain("3");
  });
});
