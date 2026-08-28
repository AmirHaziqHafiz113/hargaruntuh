import { describe, expect, it } from "vitest";

import { toSitemapProductEntries } from "./sitemap";

describe("toSitemapProductEntries", () => {
  it("uses the most recent active listing's updated_at as lastModified", () => {
    const entries = toSitemapProductEntries([
      {
        slug: "wireless-earbuds",
        createdAt: "2026-01-01T00:00:00.000Z",
        activeListingUpdatedAts: ["2026-03-01T00:00:00.000Z", "2026-05-01T00:00:00.000Z"],
      },
    ]);

    expect(entries).toEqual([{ slug: "wireless-earbuds", lastModified: "2026-05-01T00:00:00.000Z" }]);
  });

  it("falls back to createdAt when no listing timestamp is more recent", () => {
    const entries = toSitemapProductEntries([
      {
        slug: "old-product",
        createdAt: "2026-06-01T00:00:00.000Z",
        activeListingUpdatedAts: ["2026-01-01T00:00:00.000Z"],
      },
    ]);

    expect(entries[0].lastModified).toBe("2026-06-01T00:00:00.000Z");
  });

  it("drops a product with no slug — no public canonical route exists", () => {
    const entries = toSitemapProductEntries([
      { slug: null, createdAt: "2026-01-01T00:00:00.000Z", activeListingUpdatedAts: ["2026-01-01T00:00:00.000Z"] },
    ]);

    expect(entries).toEqual([]);
  });

  it("drops a product with no active listings — nothing worth indexing, and no real timestamp to trust", () => {
    const entries = toSitemapProductEntries([
      { slug: "no-active-listings", createdAt: "2026-01-01T00:00:00.000Z", activeListingUpdatedAts: [] },
    ]);

    expect(entries).toEqual([]);
  });

  it("never fabricates a timestamp — every emitted lastModified traces back to a real input value", () => {
    const entries = toSitemapProductEntries([
      {
        slug: "product-a",
        createdAt: "2026-02-01T00:00:00.000Z",
        activeListingUpdatedAts: ["2026-02-15T00:00:00.000Z"],
      },
    ]);

    expect(["2026-02-01T00:00:00.000Z", "2026-02-15T00:00:00.000Z"]).toContain(entries[0].lastModified);
  });

  it("maps multiple products independently, preserving order", () => {
    const entries = toSitemapProductEntries([
      { slug: "a", createdAt: "2026-01-01T00:00:00.000Z", activeListingUpdatedAts: ["2026-01-02T00:00:00.000Z"] },
      { slug: "b", createdAt: "2026-01-05T00:00:00.000Z", activeListingUpdatedAts: ["2026-01-06T00:00:00.000Z"] },
    ]);

    expect(entries.map((entry) => entry.slug)).toEqual(["a", "b"]);
  });
});
