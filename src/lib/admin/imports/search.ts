/**
 * Pure search-query classification for /admin/imports. No database — see
 * queries.ts's resolveRunSearch/findMatchingSourceIds, which do the actual
 * DB work once this has decided WHICH kind of search is being performed.
 *
 * A well-formed run id resolves to an EXACT id lookup — the efficient path
 * this task asks for ("If exact run ID search can be handled more
 * efficiently than fuzzy source search, do so cleanly"). Anything else is
 * treated as a source name/slug substring search, word-split the same way
 * every other admin search in this codebase already splits its query (see
 * src/lib/products/search-query.ts's splitSearchWords).
 */

import { splitSearchWords } from "@/lib/products/search-query";

import { isValidUuid } from "./validation";

export type ImportSearchClassification =
  | { mode: "none" }
  | { mode: "run-id"; runId: string }
  | { mode: "source-search"; words: string[] };

export function classifyImportSearch(query: string): ImportSearchClassification {
  if (query.length === 0) {
    return { mode: "none" };
  }

  if (isValidUuid(query)) {
    return { mode: "run-id", runId: query };
  }

  return { mode: "source-search", words: splitSearchWords(query) };
}

/**
 * True when every word appears somewhere in the combined haystack fields
 * (case-insensitive, "AND of words" — the same semantics every other
 * bounded-candidate search in this codebase uses). `null` haystack entries
 * are skipped rather than short-circuiting the whole match.
 */
export function matchesAllWords(haystacks: ReadonlyArray<string | null>, words: readonly string[]): boolean {
  const combined = haystacks
    .filter((value): value is string => value !== null)
    .join(" ")
    .toLowerCase();

  return words.every((word) => combined.includes(word.toLowerCase()));
}
