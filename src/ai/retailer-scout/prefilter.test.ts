import { describe, expect, it } from "vitest";

import type { DiscoveredPageRow } from "@/ingestion/adapters/web-crawl/discovery/repository";

import { MAX_AI_SCOUT_CANDIDATES } from "./config";
import { prefilterScoutCandidates } from "./prefilter";

const HOSTNAME = "www.example.com";

function row(overrides: Partial<DiscoveredPageRow> & { url: string }): DiscoveredPageRow {
  return {
    id: overrides.url,
    normalizedUrl: overrides.url,
    pageType: "other",
    pageTypeConfidence: 0.5,
    pageTypeReason: null,
    discoveryStatus: "discovered",
    discoveryMethod: "root",
    discoveredFrom: null,
    robotsAllowed: true,
    firstDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastDiscoveredAt: "2026-01-01T00:00:00.000Z",
    lastCheckedAt: null,
    nextCheckAt: null,
    watchLastChangedAt: null,
    ...overrides,
  };
}

describe("prefilterScoutCandidates — obvious junk removed (Part F)", () => {
  it("rejects informational/utility pages by URL token", () => {
    const rows = [
      row({ url: `https://${HOSTNAME}/terms/` }),
      row({ url: `https://${HOSTNAME}/privacy/` }),
      row({ url: `https://${HOSTNAME}/faq/` }),
      row({ url: `https://${HOSTNAME}/login/` }),
      row({ url: `https://${HOSTNAME}/account/` }),
      row({ url: `https://${HOSTNAME}/cart/` }),
      row({ url: `https://${HOSTNAME}/checkout/` }),
      row({ url: `https://${HOSTNAME}/support/` }),
      row({ url: `https://${HOSTNAME}/contact/` }),
      row({ url: `https://${HOSTNAME}/warranty/` }),
      row({ url: `https://${HOSTNAME}/careers/` }),
      row({ url: `https://${HOSTNAME}/press/` }),
      row({ url: `https://${HOSTNAME}/blog/some-article/` }),
    ];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result).toEqual([]);
  });

  it("rejects a cross-domain URL", () => {
    const rows = [row({ url: "https://another-domain.example/hot-deals/" })];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result).toEqual([]);
  });

  it("rejects an unsafe URL (private IP literal)", () => {
    const rows = [row({ url: "https://127.0.0.1/hot-deals/" })];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result).toEqual([]);
  });
});

describe("prefilterScoutCandidates — plausible deal pages pass through and are ranked (Part F)", () => {
  it("keeps sale/clearance/promo pages and ranks them ahead of category/other pages", () => {
    const category = row({ url: `https://${HOSTNAME}/collections/tvs/`, pageType: "category" });
    const other = row({ url: `https://${HOSTNAME}/some-page/`, pageType: "other" });
    const sale = row({ url: `https://${HOSTNAME}/hot-deals/`, pageType: "sale" });

    const result = prefilterScoutCandidates({ rows: [category, other, sale], sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result.map((r) => r.url)).toEqual([sale.url, category.url, other.url]);
  });
});

describe("prefilterScoutCandidates — retailer root-path scope (Part A/D)", () => {
  it("keeps everything on the hostname when the configured root is '/'", () => {
    const rows = [
      row({ url: `https://${HOSTNAME}/hot-deals/`, pageType: "sale" }),
      row({ url: `https://${HOSTNAME}/anything/`, pageType: "other" }),
    ];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result.map((r) => r.url)).toEqual(rows.map((r) => r.url));
  });

  it("keeps descendants of a meaningful root path and rejects sibling locale sections", () => {
    const inScope = [
      row({ url: `https://${HOSTNAME}/my/deals/`, pageType: "sale" }),
      row({ url: `https://${HOSTNAME}/my/products/foo`, pageType: "product" }),
    ];
    const outOfScope = [
      row({ url: `https://${HOSTNAME}/fr/deals/`, pageType: "sale" }),
      row({ url: `https://${HOSTNAME}/us/deals/`, pageType: "sale" }),
      row({ url: `https://${HOSTNAME}/africa-fr/deals/`, pageType: "sale" }),
    ];

    const result = prefilterScoutCandidates({ rows: [...inScope, ...outOfScope], sourceHostname: HOSTNAME, rootPathname: "/my/" });

    expect(result.map((r) => r.url)).toEqual(inScope.map((r) => r.url));
  });

  it("does not reject a legitimate descendant just below the root itself", () => {
    const rows = [row({ url: `https://${HOSTNAME}/my`, pageType: "sale" })];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/my/" });

    expect(result.map((r) => r.url)).toEqual(rows.map((r) => r.url));
  });

  it("normalizes a root path without a trailing slash the same way", () => {
    const inScope = row({ url: `https://${HOSTNAME}/my/deals/`, pageType: "sale" });
    const outOfScope = row({ url: `https://${HOSTNAME}/fr/deals/`, pageType: "sale" });

    const result = prefilterScoutCandidates({ rows: [inScope, outOfScope], sourceHostname: HOSTNAME, rootPathname: "/my" });

    expect(result.map((r) => r.url)).toEqual([inScope.url]);
  });

  it("same hostname alone is no longer sufficient once a meaningful root path is configured", () => {
    const rows = [row({ url: `https://${HOSTNAME}/networking-iot/deals/`, pageType: "sale" })];

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/my/" });

    expect(result).toEqual([]);
  });
});

describe("prefilterScoutCandidates — bounded at MAX_AI_SCOUT_CANDIDATES (Part E)", () => {
  it("caps the result at 20 even when more candidates survive the junk filter", () => {
    const rows = Array.from({ length: 30 }, (_, index) => row({ url: `https://${HOSTNAME}/deals/${index}/`, pageType: "sale" }));

    const result = prefilterScoutCandidates({ rows, sourceHostname: HOSTNAME, rootPathname: "/" });

    expect(result.length).toBe(MAX_AI_SCOUT_CANDIDATES);
  });
});
