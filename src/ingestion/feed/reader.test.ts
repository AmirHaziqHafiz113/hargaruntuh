import { describe, expect, it } from "vitest";

import { detectFeedFormat, readFeedText } from "./reader";

describe("detectFeedFormat", () => {
  it("recognizes each supported extension", () => {
    expect(detectFeedFormat("feed.csv")).toBe("csv");
    expect(detectFeedFormat("feed.tsv")).toBe("tsv");
    expect(detectFeedFormat("feed.json")).toBe("json");
    expect(detectFeedFormat("feed.ndjson")).toBe("ndjson");
    expect(detectFeedFormat("feed.jsonl")).toBe("ndjson");
  });

  it("is case-insensitive", () => {
    expect(detectFeedFormat("FEED.CSV")).toBe("csv");
  });

  it("returns null for an unrecognized or missing extension, never a guessed default", () => {
    expect(detectFeedFormat("feed.xlsx")).toBeNull();
    expect(detectFeedFormat("feed.txt")).toBeNull();
    expect(detectFeedFormat("feed")).toBeNull();
  });
});

describe("readFeedText", () => {
  it("dispatches to the CSV parser", () => {
    const result = readFeedText("a,b\n1,2\n", "csv", 100);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.feed.format).toBe("csv");
      expect(result.feed.rows[0].fields).toEqual({ a: "1", b: "2" });
    }
  });

  it("dispatches to the JSON parser", () => {
    const result = readFeedText('[{"a":1}]', "json", 100);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.feed.rows[0].fields).toEqual({ a: 1 });
    }
  });

  it("returns a typed error rather than throwing for a broken JSON document", () => {
    const result = readFeedText("not json", "json", 100);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.feed.errors.length).toBeGreaterThan(0);
    }
  });
});
