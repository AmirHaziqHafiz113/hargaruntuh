import { describe, expect, it } from "vitest";

import { extractKnownRetailerUrls } from "./known-retailer-urls";

describe("extractKnownRetailerUrls", () => {
  it("extracts url/merchantName/productTitle/aiOutcome/sourceIdentityFingerprint from a stored marketBenchmark", () => {
    const reason = {
      marketBenchmark: {
        observations: [
          { merchantName: "Machines", url: "https://machines.com.my/p", price: 319, identityConfidence: "HIGH" },
          {
            merchantName: "CoolGadgets",
            url: "https://coolgadgets.com.my/product/p",
            price: 329,
            identityConfidence: "MEDIUM",
            productTitle: "Razer Barracuda X",
            aiOutcome: "SAME_PRODUCT",
            sourceIdentityFingerprint: "abc123",
          },
        ],
      },
    };

    const result = extractKnownRetailerUrls(reason);

    expect(result).toEqual([
      { url: "https://machines.com.my/p", merchantName: "Machines" },
      {
        url: "https://coolgadgets.com.my/product/p",
        merchantName: "CoolGadgets",
        productTitle: "Razer Barracuda X",
        aiOutcome: "SAME_PRODUCT",
        sourceIdentityFingerprint: "abc123",
      },
    ]);
  });

  it("dedupes by URL, first occurrence wins", () => {
    const reason = {
      marketBenchmark: {
        observations: [
          { merchantName: "First", url: "https://machines.com.my/p", price: 319, identityConfidence: "HIGH" },
          { merchantName: "Second", url: "https://machines.com.my/p", price: 329, identityConfidence: "HIGH" },
        ],
      },
    };

    expect(extractKnownRetailerUrls(reason)).toEqual([{ url: "https://machines.com.my/p", merchantName: "First" }]);
  });

  it("skips an entry with a blank/missing url", () => {
    const reason = { marketBenchmark: { observations: [{ merchantName: "No URL", url: "", price: 319, identityConfidence: "HIGH" }] } };

    expect(extractKnownRetailerUrls(reason)).toEqual([]);
  });

  it("never throws on malformed/absent reason", () => {
    expect(extractKnownRetailerUrls(null)).toEqual([]);
    expect(extractKnownRetailerUrls(undefined)).toEqual([]);
    expect(extractKnownRetailerUrls("not an object")).toEqual([]);
    expect(extractKnownRetailerUrls({})).toEqual([]);
    expect(extractKnownRetailerUrls({ marketBenchmark: null })).toEqual([]);
    expect(extractKnownRetailerUrls({ marketBenchmark: { observations: "not an array" } })).toEqual([]);
    expect(extractKnownRetailerUrls({ marketBenchmark: { observations: [null, 42, "x"] } })).toEqual([]);
  });
});
