import { describe, expect, it } from "vitest";

import { generateCaption, type CaptionFacts } from "./caption";

function facts(overrides: Partial<CaptionFacts> = {}): CaptionFacts {
  return {
    productTitle: 'Samsung 27" Gaming Monitor',
    currentPrice: 649,
    referencePrice: 899,
    discountPercent: 27.8,
    savingsAmount: 250,
    marketplaceName: "Shopee",
    destinationUrl: "https://cheapskit.com/products/samsung-27-gaming-monitor",
    ...overrides,
  };
}

describe("generateCaption — price drop formatting", () => {
  it("includes the PRICE DROP headline, was/now/save lines, and the destination URL", () => {
    const caption = generateCaption(facts(), "facebook");

    expect(caption).toContain("PRICE DROP");
    expect(caption).toContain('Samsung 27" Gaming Monitor');
    expect(caption).toContain("Was RM 899.00");
    expect(caption).toContain("Now RM 649.00");
    expect(caption).toContain("Save RM 250.00 (28% off)");
    expect(caption).toContain("https://cheapskit.com/products/samsung-27-gaming-monitor");
  });

  it("mentions the marketplace as a plain fact, never as an endorsement claim", () => {
    const caption = generateCaption(facts(), "facebook");

    expect(caption).toContain("Via Shopee · Cheapskit");
    expect(caption).not.toMatch(/endorse/i);
    expect(caption).not.toMatch(/recommended by Shopee/i);
  });
});

describe("generateCaption — RM price formatting", () => {
  it("reuses the site's canonical RM formatter (comma grouping, 2 decimals)", () => {
    const caption = generateCaption(facts({ currentPrice: 1299.9, referencePrice: 1599 }), "facebook");

    expect(caption).toContain("Now RM 1,299.90");
  });
});

describe("generateCaption — missing previous price", () => {
  it("falls back to DEAL SPOTLIGHT and omits Was/Save lines entirely when there is no reference price", () => {
    const caption = generateCaption(
      facts({ referencePrice: null, discountPercent: null, savingsAmount: null }),
      "facebook"
    );

    expect(caption).toContain("DEAL SPOTLIGHT");
    expect(caption).not.toContain("PRICE DROP");
    expect(caption).not.toContain("Was ");
    expect(caption).not.toContain("Save ");
    expect(caption).toContain("Now RM 649.00");
  });

  it("also falls back when referencePrice is not actually higher than currentPrice (never a fake drop)", () => {
    const caption = generateCaption(facts({ referencePrice: 500 }), "facebook");

    expect(caption).toContain("DEAL SPOTLIGHT");
    expect(caption).not.toContain("Was ");
  });

  it("falls back when referencePrice is present but savingsAmount/discountPercent are not", () => {
    const caption = generateCaption(facts({ savingsAmount: null }), "facebook");

    expect(caption).toContain("DEAL SPOTLIGHT");
  });
});

describe("generateCaption — never fabricates disallowed claims", () => {
  it("never mentions urgency, stock, or 'lowest ever'", () => {
    const caption = generateCaption(facts(), "facebook");

    expect(caption).not.toMatch(/hurry|limited time|today only/i);
    expect(caption).not.toMatch(/limited stock|in stock|available now/i);
    expect(caption).not.toMatch(/lowest ever|all[- ]time low/i);
    expect(caption).not.toMatch(/rating|sold/i);
  });
});

describe("generateCaption — channel-aware formatting", () => {
  it("appends a hashtag footer for instagram/tiktok/x", () => {
    for (const platform of ["instagram", "tiktok", "x"] as const) {
      const caption = generateCaption(facts(), platform);

      expect(caption).toContain("#Cheapskit");
      expect(caption).toContain("#Shopee");
    }
  });

  it("does not append hashtags for facebook or telegram", () => {
    for (const platform of ["facebook", "telegram"] as const) {
      const caption = generateCaption(facts(), platform);

      expect(caption).not.toContain("#Cheapskit");
    }
  });

  it("produces a deterministic, purely alphanumeric hashtag fragment from the marketplace name", () => {
    const caption = generateCaption(facts({ marketplaceName: "Lazada MY" }), "x");

    expect(caption).toContain("#LazadaMY");
  });
});

describe("generateCaption — long titles stay bounded", () => {
  it("truncates an unreasonably long product title", () => {
    const longTitle = "A".repeat(300);
    const caption = generateCaption(facts({ productTitle: longTitle }), "facebook");
    const titleLine = caption.split("\n")[2];

    expect(titleLine.length).toBeLessThan(300);
    expect(titleLine.endsWith("…")).toBe(true);
  });
});
