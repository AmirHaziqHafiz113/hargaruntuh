import { describe, expect, it } from "vitest";

import { classifyImportSearch, matchesAllWords } from "./search";

describe("classifyImportSearch", () => {
  it("classifies an empty query as none", () => {
    expect(classifyImportSearch("")).toEqual({ mode: "none" });
  });

  it("classifies a well-formed UUID as an exact run-id lookup", () => {
    const runId = "123e4567-e89b-12d3-a456-426614174000";

    expect(classifyImportSearch(runId)).toEqual({ mode: "run-id", runId });
  });

  it("is case-insensitive for the UUID shape", () => {
    const runId = "123E4567-E89B-12D3-A456-426614174000";

    expect(classifyImportSearch(runId)).toEqual({ mode: "run-id", runId });
  });

  it("classifies a non-UUID query as a word-split source search", () => {
    expect(classifyImportSearch("Lazada Malaysia")).toEqual({
      mode: "source-search",
      words: ["Lazada", "Malaysia"],
    });
  });

  it("classifies a slug-shaped query as a source search, never a run-id match", () => {
    expect(classifyImportSearch("lazada-my")).toEqual({
      mode: "source-search",
      words: ["lazada-my"],
    });
  });
});

describe("matchesAllWords", () => {
  it("matches when every word is present across the haystack fields, case-insensitively", () => {
    expect(matchesAllWords(["Lazada Malaysia", "lazada-my"], ["lazada", "MY"])).toBe(true);
  });

  it("does not match when any word is missing", () => {
    expect(matchesAllWords(["Lazada Malaysia", "lazada-my"], ["lazada", "shopee"])).toBe(false);
  });

  it("skips null haystack entries rather than short-circuiting the whole match", () => {
    expect(matchesAllWords([null, "lazada-my"], ["lazada"])).toBe(true);
  });

  it("matches everything for an empty word list", () => {
    expect(matchesAllWords([null, null], [])).toBe(true);
  });
});
