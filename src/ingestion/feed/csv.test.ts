import { describe, expect, it } from "vitest";

import { parseCsv, parseTsv, stripBom } from "./csv";

describe("stripBom", () => {
  it("removes a leading UTF-8 BOM", () => {
    expect(stripBom("﻿hello")).toBe("hello");
  });

  it("leaves text without a BOM unchanged", () => {
    expect(stripBom("hello")).toBe("hello");
  });
});

describe("parseCsv — normal file", () => {
  it("parses headers and rows", () => {
    const result = parseCsv("itemId,title,price\n1,Wireless Earbuds,99.9\n2,Phone Case,15\n", 100);

    expect(result.headers).toEqual(["itemId", "title", "price"]);
    expect(result.rows).toEqual([
      { index: 0, fields: { itemId: "1", title: "Wireless Earbuds", price: "99.9" } },
      { index: 1, fields: { itemId: "2", title: "Phone Case", price: "15" } },
    ]);
    expect(result.errors).toEqual([]);
    expect(result.truncated).toBe(false);
  });

  it("handles a file with no trailing newline", () => {
    const result = parseCsv("a,b\n1,2", 100);

    expect(result.rows).toEqual([{ index: 0, fields: { a: "1", b: "2" } }]);
  });
});

describe("parseCsv — quoted fields", () => {
  it("keeps a delimiter embedded inside a quoted field", () => {
    const result = parseCsv('title,price\n"Earbuds, Wireless",99.9\n', 100);

    expect(result.rows[0].fields.title).toBe("Earbuds, Wireless");
  });

  it("keeps a newline embedded inside a quoted field", () => {
    const result = parseCsv('title,note\n"Earbuds","Line one\nLine two"\n', 100);

    expect(result.rows[0].fields.note).toBe("Line one\nLine two");
  });

  it("unescapes a doubled quote inside a quoted field", () => {
    const result = parseCsv('title\n"Say ""hi"" now"\n', 100);

    expect(result.rows[0].fields.title).toBe('Say "hi" now');
  });

  it("reports an unterminated quoted field rather than silently truncating it", () => {
    const result = parseCsv('title\n"unterminated\n', 100);

    expect(result.errors.some((issue) => /unterminated/i.test(issue.message))).toBe(true);
  });
});

describe("parseCsv — BOM", () => {
  it("strips a UTF-8 BOM before parsing headers", () => {
    const result = parseCsv("﻿itemId,title\n1,Case\n", 100);

    expect(result.headers).toEqual(["itemId", "title"]);
  });
});

describe("parseCsv — blank rows", () => {
  it("skips a blank line without counting it as a data row or an error", () => {
    const result = parseCsv("a,b\n1,2\n\n3,4\n", 100);

    expect(result.rows).toEqual([
      { index: 0, fields: { a: "1", b: "2" } },
      { index: 1, fields: { a: "3", b: "4" } },
    ]);
    expect(result.errors).toEqual([]);
  });
});

describe("parseCsv — malformed rows", () => {
  it("reports a row with the wrong column count and excludes it from rows, but keeps parsing", () => {
    const result = parseCsv("a,b,c\n1,2,3\n4,5\n6,7,8\n", 100);

    expect(result.rows).toEqual([
      { index: 0, fields: { a: "1", b: "2", c: "3" } },
      { index: 1, fields: { a: "6", b: "7", c: "8" } },
    ]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].message).toMatch(/expected 3.*found 2/i);
  });

  it("reports a missing header row as a file-level error", () => {
    const result = parseCsv("", 100);

    expect(result.errors.some((issue) => issue.row === null)).toBe(true);
    expect(result.rows).toEqual([]);
  });
});

describe("parseCsv — size/row safety", () => {
  it("truncates after maxRows and reports truncated: true", () => {
    const text = "a\n" + Array.from({ length: 10 }, (_, i) => `${i}`).join("\n");
    const result = parseCsv(text, 3);

    expect(result.rows).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });

  it("does not truncate when the file has exactly maxRows rows", () => {
    const text = "a\n1\n2\n3\n";
    const result = parseCsv(text, 3);

    expect(result.rows).toHaveLength(3);
    expect(result.truncated).toBe(false);
  });
});

describe("parseTsv", () => {
  it("parses tab-separated values", () => {
    const result = parseTsv("itemId\ttitle\n1\tWireless Earbuds\n", 100);

    expect(result.headers).toEqual(["itemId", "title"]);
    expect(result.rows[0].fields).toEqual({ itemId: "1", title: "Wireless Earbuds" });
  });

  it("reports a row missing a column", () => {
    const result = parseTsv("a\tb\tc\n1\t2\n", 100);

    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
  });
});
