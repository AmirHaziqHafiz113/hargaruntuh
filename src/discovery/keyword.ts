/**
 * The only gate between a stored/recommended target keyword and the Apify search input. Targets come from
 * the seed pool, admins and (later) an intelligence agent — none of which is trusted to hand Apify an
 * arbitrary string. Letters/digits and a few harmless separators only, bounded length.
 */

import { KEYWORD_MAX_LENGTH } from "./config";

const SAFE_KEYWORD = /^[\p{L}\p{N}][\p{L}\p{N} \-+&'./]*$/u;

export function normalizeKeyword(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  const keyword = raw.trim().replace(/\s+/g, " ").toLowerCase();

  if (keyword.length === 0 || keyword.length > KEYWORD_MAX_LENGTH || !SAFE_KEYWORD.test(keyword)) {
    return null;
  }

  return keyword;
}

export function normalizeCategory(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  const category = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");

  return /^[a-z][a-z0-9_]{1,39}$/.test(category) ? category : null;
}
