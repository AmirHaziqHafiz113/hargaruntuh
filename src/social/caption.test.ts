import { describe, expect, it } from "vitest";

import { CAPTION_VARIANT_COUNT, generateCaption, normalizeCaptionVariant, type CaptionFacts } from "./caption";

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

describe("generateCaption — X (compact, length-bounded)", () => {
  it("stays within X's practical 280-character limit for realistic facts", () => {
    const caption = generateCaption(facts(), "x");

    expect(caption.length).toBeLessThanOrEqual(280);
  });

  it("stays within 280 characters even with a very long title, marketplace name, and URL", () => {
    const caption = generateCaption(
      facts({
        productTitle: "A".repeat(300),
        marketplaceName: "An Unusually Long Marketplace Name Pte Ltd",
        destinationUrl: `https://cheapskit.com/products/${"x".repeat(150)}`,
      }),
      "x"
    );

    expect(caption.length).toBeLessThanOrEqual(280);
  });

  it("includes the real current/previous price, discount, and savings on one compact line", () => {
    const caption = generateCaption(facts(), "x");

    expect(caption).toContain("Was RM 899.00 → Now RM 649.00");
    expect(caption).toContain("28% off");
    expect(caption).toContain("save RM 250.00");
  });

  it("includes the product title and the Cheapskit destination URL", () => {
    const caption = generateCaption(facts(), "x");

    expect(caption).toContain('Samsung 27" Gaming Monitor');
    expect(caption).toContain("https://cheapskit.com/products/samsung-27-gaming-monitor");
  });

  it("includes a restrained hashtag footer — Cheapskit plus the marketplace only, never a long tag list", () => {
    const caption = generateCaption(facts(), "x");
    const hashtagCount = (caption.match(/#/g) ?? []).length;

    expect(caption).toContain("#Cheapskit");
    expect(caption).toContain("#Shopee");
    expect(hashtagCount).toBe(2);
  });

  it("falls back to a single 'Now' price line when there is no genuine drop, never a fabricated Was/Save", () => {
    const caption = generateCaption(facts({ referencePrice: null, discountPercent: null, savingsAmount: null }), "x");

    expect(caption).toContain("Now RM 649.00");
    expect(caption).not.toContain("Was ");
    expect(caption).not.toContain("→");
  });

  it("never fabricates urgency, stock, 'lowest ever', or endorsement claims", () => {
    const caption = generateCaption(facts(), "x");

    expect(caption).not.toMatch(/hurry|limited time|today only/i);
    expect(caption).not.toMatch(/limited stock|in stock|available now/i);
    expect(caption).not.toMatch(/lowest ever|all[- ]time low/i);
    expect(caption).not.toMatch(/endorse|recommended by/i);
  });
});

describe("generateCaption — Threads (conversational, length-bounded)", () => {
  it("stays within Threads' 500-character limit for realistic facts", () => {
    const caption = generateCaption(facts(), "threads");

    expect(caption.length).toBeLessThanOrEqual(500);
  });

  it("stays within 500 characters even with unusually long facts", () => {
    const caption = generateCaption(
      facts({
        productTitle: "B".repeat(300),
        marketplaceName: "An Unusually Long Marketplace Name Pte Ltd",
        destinationUrl: `https://cheapskit.com/products/${"y".repeat(150)}`,
      }),
      "threads"
    );

    expect(caption.length).toBeLessThanOrEqual(500);
  });

  it("has more room than X's compact form for the same realistic facts", () => {
    const xCaption = generateCaption(facts(), "x");
    const threadsCaption = generateCaption(facts(), "threads");

    expect(threadsCaption.length).toBeGreaterThan(xCaption.length);
  });

  it("shares the same factual body/price lines as the generic channels (Was/Now/Save), not X's one-line compact form", () => {
    const caption = generateCaption(facts(), "threads");

    expect(caption).toContain("Was RM 899.00");
    expect(caption).toContain("Now RM 649.00");
    expect(caption).toContain("Save RM 250.00 (28% off)");
  });

  it("includes a hashtag footer", () => {
    const caption = generateCaption(facts(), "threads");

    expect(caption).toContain("#Cheapskit");
    expect(caption).toContain("#Shopee");
    expect(caption).toContain("#Deals");
  });

  it("never fabricates urgency, stock, 'lowest ever', or endorsement claims", () => {
    const caption = generateCaption(facts(), "threads");

    expect(caption).not.toMatch(/hurry|limited time|today only/i);
    expect(caption).not.toMatch(/limited stock|in stock|available now/i);
    expect(caption).not.toMatch(/lowest ever|all[- ]time low/i);
    expect(caption).not.toMatch(/endorse|recommended by/i);
  });
});

describe("normalizeCaptionVariant", () => {
  it("wraps any integer into [0, CAPTION_VARIANT_COUNT)", () => {
    expect(normalizeCaptionVariant(0)).toBe(0);
    expect(normalizeCaptionVariant(1)).toBe(1);
    expect(normalizeCaptionVariant(CAPTION_VARIANT_COUNT)).toBe(0);
    expect(normalizeCaptionVariant(CAPTION_VARIANT_COUNT + 1)).toBe(1);
    expect(normalizeCaptionVariant(-1)).toBe(CAPTION_VARIANT_COUNT - 1);
  });
});

describe("generateCaption — template variants (Social Publishing Queue, task section 6/7)", () => {
  it("variant 0 (the default) is byte-for-byte identical to calling generateCaption with no third argument at all", () => {
    for (const platform of ["facebook", "x", "threads"] as const) {
      expect(generateCaption(facts(), platform, 0)).toBe(generateCaption(facts(), platform));
    }
  });

  it("different variants produce visibly different opening structure on the generic body (facebook)", () => {
    const variant0 = generateCaption(facts(), "facebook", 0);
    const variant1 = generateCaption(facts(), "facebook", 1);
    const variant2 = generateCaption(facts(), "facebook", 2);

    expect(variant0).toContain("PRICE DROP");
    expect(variant1).toContain("DEAL FOUND");
    expect(variant2).toContain("WORTH CHECKING");
    expect(new Set([variant0, variant1, variant2]).size).toBe(3);
  });

  it("different variants produce visibly different opening structure on X too", () => {
    const variant0 = generateCaption(facts(), "x", 0);
    const variant1 = generateCaption(facts(), "x", 1);
    const variant2 = generateCaption(facts(), "x", 2);

    expect(variant0).not.toContain("Deal found:");
    expect(variant0).not.toContain("Worth checking:");
    expect(variant1).toContain("Deal found:");
    expect(variant2).toContain("Worth checking:");
  });

  it("every variant still never fabricates a comparison claim when there is no genuine drop (facts absent)", () => {
    const noEvidence = facts({ referencePrice: null, discountPercent: null, savingsAmount: null });

    for (let variant = 0; variant < CAPTION_VARIANT_COUNT; variant += 1) {
      const caption = generateCaption(noEvidence, "facebook", variant);

      expect(caption).not.toMatch(/was RM|% off|save RM/i);
    }
  });

  it("out-of-range variant numbers wrap deterministically rather than throwing", () => {
    expect(() => generateCaption(facts(), "facebook", 99)).not.toThrow();
    expect(generateCaption(facts(), "facebook", 99)).toBe(generateCaption(facts(), "facebook", normalizeCaptionVariant(99)));
  });

  it("I: is fully synchronous and 100% deterministic for identical inputs — no DeepSeek/AI call of any kind is possible", () => {
    // generateCaption returns a plain string, never a Promise — there is no
    // way for this function to have made a network/AI call and still
    // returned synchronously.
    const result = generateCaption(facts(), "x", 1);

    expect(result).not.toBeInstanceOf(Promise);
    expect(typeof result).toBe("string");
    // Calling it again with the exact same inputs produces the exact same
    // output, every time — a real AI call would not guarantee this.
    expect(generateCaption(facts(), "x", 1)).toBe(result);
    expect(generateCaption(facts(), "x", 1)).toBe(result);
  });
});
