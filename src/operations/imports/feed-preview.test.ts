import { describe, expect, it } from "vitest";

import { MAX_FEED_FILE_BYTES } from "@/ingestion/feed/limits";

import { detectFeedHeaders, runFeedPreview } from "./feed-preview";

const GOOD_CSV = "item_id,shop_id,title,shop_name,price\n1,10,Wireless Earbuds,Aureus Audio,99.90\n";

const FULL_MAPPING = {
  itemId: "item_id",
  shopId: "shop_id",
  title: "title",
  shopName: "shop_name",
  currentPrice: "price",
};

describe("detectFeedHeaders", () => {
  it("parses a CSV upload and reports its headers", async () => {
    const file = new File([GOOD_CSV], "feed.csv", { type: "text/csv" });

    const result = await detectFeedHeaders(file, null);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.format).toBe("csv");
      expect(result.headers).toEqual(["item_id", "shop_id", "title", "shop_name", "price"]);
      expect(result.parsedRowCount).toBe(1);
    }
  });

  it("rejects an empty file", async () => {
    const file = new File([], "feed.csv", { type: "text/csv" });

    const result = await detectFeedHeaders(file, null);

    expect(result.status).toBe("error");
  });

  it("rejects a file over the size limit without reading its full contents", async () => {
    const oversized = "a".repeat(MAX_FEED_FILE_BYTES + 1);
    const file = new File([oversized], "feed.csv", { type: "text/csv" });

    const result = await detectFeedHeaders(file, null);

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toMatch(/besar/i);
    }
  });

  it("rejects an unsupported file type rather than guessing a format", async () => {
    const file = new File(["binary-ish content"], "feed.exe", { type: "application/octet-stream" });

    const result = await detectFeedHeaders(file, null);

    expect(result.status).toBe("error");
  });

  it("honors an explicit format override even when the filename suggests otherwise", async () => {
    const file = new File(["item_id,title\n1,Case\n"], "feed.txt", { type: "text/plain" });

    const result = await detectFeedHeaders(file, "csv");

    expect(result.status).toBe("ok");
  });

  it("sanitizes the filename shown back to the admin without touching any filesystem path", async () => {
    const file = new File([GOOD_CSV], "../../etc/passwd.csv", { type: "text/csv" });

    const result = await detectFeedHeaders(file, null);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.fileName).not.toContain("/");
      expect(result.fileName).not.toContain("\\");
    }
  });
});

describe("runFeedPreview — end to end", () => {
  it("accepts a well-formed row through the full parse -> map -> normalize -> validate pipeline", async () => {
    const file = new File([GOOD_CSV], "feed.csv", { type: "text/csv" });

    const result = await runFeedPreview(file, null, FULL_MAPPING);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.mappingIssues).toEqual([]);
      expect(result.summary.accepted).toBe(1);
      expect(result.rows[0].outcome).toBe("accepted");
      expect(result.rows[0].normalized?.title).toBe("Wireless Earbuds");
    }
  });

  it("reports mapping issues and skips the dry-run when the mapping is incomplete", async () => {
    const file = new File([GOOD_CSV], "feed.csv", { type: "text/csv" });

    const result = await runFeedPreview(file, null, { itemId: "item_id" });

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.mappingIssues.length).toBeGreaterThan(0);
      expect(result.rows).toEqual([]);
    }
  });

  it("never persists the upload -- calling it twice re-parses independently with no shared state", async () => {
    const file = new File([GOOD_CSV], "feed.csv", { type: "text/csv" });

    const first = await runFeedPreview(file, null, FULL_MAPPING);
    const second = await runFeedPreview(file, null, FULL_MAPPING);

    expect(first).toEqual(second);
  });
});
