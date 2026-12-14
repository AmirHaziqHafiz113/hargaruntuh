import { describe, expect, it } from "vitest";

import { computeHistoryStats } from "./history";
import { buildProductHistory, chooseBestHistory } from "./product-history";
import { dailySeries, NOW } from "./test-helpers";

const sibling = (listingId: string, title: string, price: number, days = 60) => ({ listingId, title, points: dailySeries(days, () => price) });

describe("product-level history", () => {
  it("merges safe-variant siblings into a cheapest-per-day series with its own stats", () => {
    const result = buildProductHistory("l1", "Anker 20000mAh Power Bank", [sibling("l1", "Anker 20000mAh Power Bank", 250, 8), sibling("l2", "Anker PowerCore 20000mAh", 240, 60)], 250, NOW);

    expect(result.includedListingIds).toEqual(["l1", "l2"]);
    expect(result.stats?.sampleCount).toBe(60); // one point per day, the cheapest across listings
    expect(result.stats?.quality).toBe("meaningful");
  });

  it("does NOT merge a different capacity or an ambiguous multi-variant page — they are excluded and reported", () => {
    const result = buildProductHistory(
      "l1",
      "Anker 20000mAh Power Bank",
      [sibling("l1", "Anker 20000mAh Power Bank", 250), sibling("l2", "Anker 10000mAh Power Bank", 120), sibling("l3", "Anker Power Bank 10000mAh/20000mAh", 110), sibling("l4", "Anker Power Bank", 150)],
      250,
      NOW
    );

    expect(result.includedListingIds).toEqual(["l1"]);
    expect(result.excluded.map((item) => item.verdict).sort()).toEqual(["ambiguous_variant", "ambiguous_variant", "mismatched_variant"]);
    expect(result.stats).toBeNull(); // nothing to add over the listing's own history
  });

  it("chooseBestHistory prefers the better-quality series; ties stay with the more direct listing series", () => {
    const meaningful = computeHistoryStats(dailySeries(60, () => 100), 100, NOW);
    const thin = computeHistoryStats(dailySeries(2, () => 100), 100, NOW);

    expect(chooseBestHistory(thin, meaningful).scope).toBe("product");
    expect(chooseBestHistory(meaningful, meaningful).scope).toBe("listing");
    expect(chooseBestHistory(null, null).scope).toBe("none");
    expect(chooseBestHistory(meaningful, null).scope).toBe("listing");
  });
});
