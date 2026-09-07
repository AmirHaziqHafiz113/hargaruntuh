/**
 * Pre-fetch filtering and ranking for Brave web-search results — task
 * section 5 (domain/result filtering) and section 10 (result ranking).
 * Pure — no network, no DB. Runs BEFORE any candidate URL is ever fetched,
 * so a blocked/irrelevant result never spends any of the bounded candidate-
 * page-fetch budget.
 *
 * Two distinct jobs, deliberately kept separate:
 *   - `isExcludedResult`: a HARD reject — marketplaces/social platforms and
 *     obviously non-commerce content (review/blog/forum/comparison pages)
 *     are dropped outright, never fetched at all.
 *   - `rankCandidates`: a SOFT ranking signal over whatever survives the
 *     hard filter, deciding fetch ORDER within the bounded budget — never
 *     used to decide final product identity (task: "Do not rely on these
 *     heuristics for final identity. They only decide which pages to
 *     inspect first."). Real identity verification is retail-matching.ts's
 *     job, after the page is actually fetched.
 */

/** Marketplaces/social/forums — never a primary Malaysian retail benchmark source (task: "Keep marketplaces such as Shopee/Lazada separate from the primary retail median"). Suffix-matched against the full hostname, so a subdomain (e.g. "shop.tiktok.com") is caught too. */
const BLOCKED_DOMAIN_SUFFIXES = [
  "shopee.com",
  "shopee.com.my",
  "lazada.com",
  "lazada.com.my",
  "tiktok.com",
  "amazon.com",
  "ebay.com",
  "carousell.com",
  "carousell.com.my",
  "carousell.my",
  "mudah.my",
  "facebook.com",
  "instagram.com",
  "youtube.com",
  "reddit.com",
  "pinterest.com",
];

/** Well-known content-platform hosting domains — a page here is never itself a retailer's own storefront, regardless of path. */
const BLOCKED_CONTENT_PLATFORM_SUFFIXES = ["wordpress.com", "blogspot.com", "medium.com", "wixsite.com", "weebly.com", "tumblr.com"];

/** Path/title fragments that mark a page as an article/review/forum/comparison rather than a retailer's own product page — checked as whole words, never a bare substring, so "review" never wrongly matches "preview"/"reviewed" mid-word inside an unrelated slug. */
const NON_COMMERCE_CONTENT_WORDS = ["review", "reviews", "blog", "forum", "news", "vs", "comparison", "compare"];

/** Positive ranking signals — soft, fetch-order only. */
const COMMERCE_INTENT_WORDS = ["product", "shop", "store", "buy", "beli"];

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function matchesSuffix(hostname: string, suffixes: string[]): boolean {
  return suffixes.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length > 0)
  );
}

function pathAndTitleWords(url: string, title: string): Set<string> {
  let pathname = "";

  try {
    pathname = new URL(url).pathname;
  } catch {
    pathname = "";
  }

  return wordsOf(`${pathname} ${title}`);
}

export function isBlockedDomain(url: string): boolean {
  const hostname = hostnameOf(url);

  return hostname === null || matchesSuffix(hostname, BLOCKED_DOMAIN_SUFFIXES) || matchesSuffix(hostname, BLOCKED_CONTENT_PLATFORM_SUFFIXES);
}

/** True when the URL/title itself plainly marks this as an article/review/forum/comparison page rather than a retailer's own product listing — a hard pre-fetch exclusion (task section 5), not merely a ranking penalty. */
export function looksLikeNonCommerceContent(url: string, title: string): boolean {
  const words = pathAndTitleWords(url, title);

  return NON_COMMERCE_CONTENT_WORDS.some((word) => words.has(word));
}

/** The one hard gate applied to every raw Brave result before it is ever considered for fetching. */
export function isExcludedResult(url: string, title: string): boolean {
  return isBlockedDomain(url) || looksLikeNonCommerceContent(url, title);
}

/**
 * Soft relevance score for fetch ORDERING only — higher fetches first.
 * Brand/model tokens appearing in the title score highest (the strongest
 * signal this is actually about the queried product at all); the same
 * tokens in the URL path score next; generic commerce-intent words
 * ("shop"/"store"/"buy"/"product") add a small tiebreaker.
 */
export function rankResultRelevance(url: string, title: string, tokens: string[]): number {
  const titleWords = wordsOf(title);
  const pathWords = (() => {
    try {
      return wordsOf(new URL(url).pathname);
    } catch {
      return new Set<string>();
    }
  })();

  let score = 0;

  for (const token of tokens) {
    if (titleWords.has(token)) {
      score += 3;
    }

    if (pathWords.has(token)) {
      score += 2;
    }
  }

  for (const word of COMMERCE_INTENT_WORDS) {
    if (titleWords.has(word) || pathWords.has(word)) {
      score += 1;
    }
  }

  return score;
}

export function domainOf(url: string): string | null {
  return hostnameOf(url);
}
