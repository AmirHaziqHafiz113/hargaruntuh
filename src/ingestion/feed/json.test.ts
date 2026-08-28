import { describe, expect, it } from "vitest";

import { parseJsonArray, parseNdjson } from "./json";

describe("parseJsonArray — valid array", () => {
  it("parses an array of record objects", () => {
    const result = parseJsonArray('[{"itemId":"1","title":"Case"},{"itemId":"2","title":"Earbuds"}]', 100);

    expect(result.headers).toEqual(["itemId", "title"]);
    expect(result.rows).toEqual([
      { index: 0, fields: { itemId: "1", title: "Case" } },
      { index: 1, fields: { itemId: "2", title: "Earbuds" } },
    ]);
    expect(result.errors).toEqual([]);
  });

  it("unions headers across rows with different shapes, in first-seen order", () => {
    const result = parseJsonArray('[{"a":1},{"a":2,"b":3}]', 100);

    expect(result.headers).toEqual(["a", "b"]);
  });

  it("strips a leading BOM before parsing", () => {
    const result = parseJsonArray('﻿[{"a":1}]', 100);

    expect(result.rows).toHaveLength(1);
  });
});

describe("parseJsonArray — malformed JSON", () => {
  it("reports a file-level error for invalid JSON syntax", () => {
    const result = parseJsonArray("{not valid json", 100);

    expect(result.rows).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBeNull();
  });
});

describe("parseJsonArray — non-array JSON", () => {
  it("reports an error when the top-level value is an object, not an array", () => {
    const result = parseJsonArray('{"itemId":"1"}', 100);

    expect(result.rows).toEqual([]);
    expect(result.errors[0].message).toMatch(/array/i);
  });

  it("reports a per-element error for a non-object array entry, but keeps the rest", () => {
    const result = parseJsonArray('[{"a":1},"not an object",{"a":2}]', 100);

    expect(result.rows).toHaveLength(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(2);
  });
});

describe("parseJsonArray — row limit", () => {
  it("truncates after maxRows", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ a: i }));
    const result = parseJsonArray(JSON.stringify(items), 3);

    expect(result.rows).toHaveLength(3);
    expect(result.truncated).toBe(true);
  });
});

describe("parseNdjson", () => {
  it("parses one JSON object per line", () => {
    const result = parseNdjson('{"a":1}\n{"a":2}\n', 100);

    expect(result.rows).toEqual([
      { index: 0, fields: { a: 1 } },
      { index: 1, fields: { a: 2 } },
    ]);
  });

  it("skips blank lines", () => {
    const result = parseNdjson('{"a":1}\n\n{"a":2}\n', 100);

    expect(result.rows).toHaveLength(2);
  });

  it("reports a malformed line but keeps parsing the rest", () => {
    const result = parseNdjson('{"a":1}\nnot json\n{"a":2}\n', 100);

    expect(result.rows).toHaveLength(2);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].row).toBe(2);
  });

  it("reports a line whose value is not an object", () => {
    const result = parseNdjson('{"a":1}\n["not","an","object"]\n', 100);

    expect(result.rows).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
  });
});
