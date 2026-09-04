/**
 * Generic, card-LOCAL structural extraction (title / discount% / price) for
 * a static product-grid page — the fix for the real false negative
 * diagnosed on Senheng's `/hot-deals/`: independent inspection of the SAME
 * server HTML confirmed many ordinary `/product/<slug>/` cards with visible
 * "-NN%" badges, so the zero-signal report was never a client-rendering
 * problem (see config.ts's own doc for the actual root cause — a
 * document-order href-scan cap that starved before ever reaching the
 * product grid). This module is the second half of that fix: once a
 * product anchor is found at all, extract whatever title/discount/price
 * evidence sits in the SAME card, rather than emitting a bare URL with
 * every field null.
 *
 * Deliberately no DOM parser (matches every other extractor in this
 * codebase — regex + JSON.parse over the raw HTML string only) and
 * deliberately no retailer-specific class names/selectors anywhere: only
 * generic HTML conventions are used —
 *   - a "card" is the span of raw HTML from a product anchor's first
 *     occurrence to its last occurrence (a grid item's image link and its
 *     title link commonly share one href), extended by a small, FIXED
 *     trailing lookahead to catch a price block that follows the last
 *     anchor but is capped at whichever comes first: that lookahead, or
 *     the START of the NEXT distinct product anchor — so one card's
 *     evidence can never bleed into a neighboring card's.
 *   - title: the first anchor occurrence (for this URL) with non-empty
 *     text content.
 *   - discountPercent: a literal "-NN%" token found anywhere in the card
 *     window — informational/priority signal only (see WatchProductSignal's
 *     own doc: never a verified deal on its own).
 *   - price: `<del>/<s>` (reference) and `<ins>` (current) tags are the
 *     standard, generic "was/now" price markup; absent those, the first
 *     CURRENCY-PREFIXED amount (RM/MYR) in the window that is NOT next to
 *     an installment/monthly marker ("12 x RM 8.25/mth") is trusted as the
 *     current price. Never a bare-number scan — a card with no
 *     currency-prefixed, non-installment amount simply yields
 *     currentPrice: null, which is the conservative, correct answer (the
 *     product detail page remains the authoritative price source).
 */

import { classifyPageUrl } from "@/ingestion/adapters/web-crawl/discovery/classify";
import { isLikelyNonPageResource, isWithinSourceScope, normalizeCandidateUrl } from "@/ingestion/adapters/web-crawl/discovery/url";
import { parseMoneyAmount } from "@/ingestion/adapters/web-crawl/extract";

import { MAX_ANCHOR_BODY_CHARS, MAX_ANCHOR_SCANS_PER_WATCH_PAGE } from "./config";
import { stripTrackingQueryParams } from "./url-normalize";

export interface CardLocalFacts {
  title: string | null;
  discountPercent: number | null;
  currentPrice: number | null;
  referencePrice: number | null;
}

/** How far past a card's LAST anchor occurrence to look for a trailing price block (e.g. a `<div class="product-price">` that sits right after a title link but outside any anchor) — bounded by the next distinct product anchor's start regardless, so this is a ceiling, not a guarantee. */
const CARD_TRAILING_LOOKAHEAD_CHARS = 800;

/**
 * Same href-attribute shape html-links.ts's extractHrefs supports (double/
 * single/unquoted), but capturing the anchor's own inner HTML (group 4) and
 * match position too — needed to bound a card window, which extractHrefs's
 * string-only output cannot provide. Attribute order in front of `href` is
 * unconstrained (`[^>]*`), so a reordered `<a class="x" href="...">` matches
 * the same as `<a href="..." class="x">`.
 *
 * Hub-CPU-runaway follow-up: the inner-HTML capture is bounded to
 * MAX_ANCHOR_BODY_CHARS (`{0,N}?`, still lazy — shortest match first, same
 * semantics as the previous unbounded `[\s\S]*?` for every REAL product
 * card, whose own anchor body is always far smaller) rather than unbounded
 * `[\s\S]*?`, which could otherwise scan arbitrarily far into the remaining
 * document searching for a `</a>` that is missing, distant, or belongs to a
 * huge non-card element (a mega-menu, a whole footer wrapped in one anchor)
 * — see config.ts's own MAX_ANCHOR_BODY_CHARS doc.
 */
const ANCHOR_WITH_BODY_PATTERN = new RegExp(
  `<a\\b[^>]*\\bhref\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))[^>]*>([\\s\\S]{0,${MAX_ANCHOR_BODY_CHARS}}?)<\\/a>`,
  "gi"
);

interface AnchorOccurrence {
  url: string;
  start: number;
  end: number;
  innerHtml: string;
}

function scanProductAnchors(html: string, pageUrl: string, hostname: string): AnchorOccurrence[] {
  const occurrences: AnchorOccurrence[] = [];
  let match: RegExpExecArray | null;
  let attempts = 0;

  ANCHOR_WITH_BODY_PATTERN.lastIndex = 0;

  // Hub-CPU-runaway follow-up: bounds the TOTAL number of match attempts
  // (kept or not), never just the kept-occurrence count — see
  // MAX_ANCHOR_SCANS_PER_WATCH_PAGE's own doc for why bounding only kept
  // occurrences left this loop able to call `.exec()` an effectively
  // unbounded number of times on a page dense with non-product anchors.
  while (attempts < MAX_ANCHOR_SCANS_PER_WATCH_PAGE && (match = ANCHOR_WITH_BODY_PATTERN.exec(html)) !== null) {
    attempts += 1;

    const rawHref = (match[1] ?? match[2] ?? match[3] ?? "").replace(/&amp;/g, "&").trim();

    if (rawHref.length === 0) {
      continue;
    }

    const normalized = normalizeCandidateUrl(rawHref, pageUrl);

    if (!normalized.ok) {
      continue;
    }

    if (!isWithinSourceScope(normalized.value.hostname, hostname)) {
      continue;
    }

    if (isLikelyNonPageResource(normalized.value.pathname)) {
      continue;
    }

    if (classifyPageUrl(normalized.value.pathname).pageType !== "product") {
      continue;
    }

    occurrences.push({
      url: stripTrackingQueryParams(normalized.value.href),
      start: match.index,
      end: ANCHOR_WITH_BODY_PATTERN.lastIndex,
      innerHtml: match[4] ?? "",
    });
  }

  return occurrences;
}

interface CardWindow {
  start: number;
  end: number;
  innerTexts: string[];
}

/**
 * Groups anchor occurrences by resolved URL (first-appearance order —
 * `scanProductAnchors` already yields them in document order, so this is
 * also start-position order), then bounds each URL's window so it can
 * never read past the START of the next distinct product URL's own first
 * anchor.
 */
function buildCardWindows(occurrences: AnchorOccurrence[], htmlLength: number): Map<string, CardWindow> {
  const byUrl = new Map<string, CardWindow>();
  const firstAppearanceOrder: string[] = [];

  for (const occurrence of occurrences) {
    const existing = byUrl.get(occurrence.url);

    if (existing) {
      existing.end = occurrence.end;
      existing.innerTexts.push(occurrence.innerHtml);
    } else {
      byUrl.set(occurrence.url, { start: occurrence.start, end: occurrence.end, innerTexts: [occurrence.innerHtml] });
      firstAppearanceOrder.push(occurrence.url);
    }
  }

  for (let index = 0; index < firstAppearanceOrder.length; index += 1) {
    const url = firstAppearanceOrder[index];
    const window = byUrl.get(url)!;
    const nextUrlStart = index + 1 < firstAppearanceOrder.length ? byUrl.get(firstAppearanceOrder[index + 1])!.start : htmlLength;
    const lastOccurrenceEnd = window.end;

    // Extend toward the lookahead ceiling, but never past the next card's
    // own start; never shrink below this URL's own last occurrence end.
    window.end = Math.max(lastOccurrenceEnd, Math.min(lastOccurrenceEnd + CARD_TRAILING_LOOKAHEAD_CHARS, nextUrlStart));
  }

  return byUrl;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    // Numeric character references (decimal &#8243; and hex &#x2033;) —
    // common in real product titles (e.g. a size/inch mark) that the small
    // named-entity list above doesn't cover. Invalid code points are left
    // as-is rather than throwing.
    .replace(/&#x([0-9a-f]+);/gi, (match, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return match;
      }
    })
    .replace(/&#(\d+);/g, (match, dec: string) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return match;
      }
    })
    .trim();
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Prefers the LONGEST non-empty anchor text among this URL's occurrences,
 * not simply the first — an image-only anchor commonly still has SOME
 * text content (a nested discount badge like "-36%"), which is real but
 * far too short to be the product title; the title anchor's actual text is
 * reliably the longest candidate in practice, without needing a
 * discount-shaped-text special case.
 */
function extractTitle(innerTexts: string[]): string | null {
  let best: string | null = null;

  for (const raw of innerTexts) {
    const text = decodeEntities(stripTags(raw));

    if (text.length > 0 && (best === null || text.length > best.length)) {
      best = text;
    }
  }

  return best;
}

const DISCOUNT_PATTERN = /-\s?(\d{1,3}(?:\.\d+)?)\s?%/;

function extractDiscountPercent(windowHtml: string): number | null {
  const match = windowHtml.match(DISCOUNT_PATTERN);

  if (!match) {
    return null;
  }

  const value = Number(match[1]);

  return Number.isFinite(value) && value > 0 && value <= 100 ? value : null;
}

const REFERENCE_TAG_PATTERN = /<(del|s)\b[^>]*>([\s\S]*?)<\/\1>/i;
const CURRENT_TAG_PATTERN = /<ins\b[^>]*>([\s\S]*?)<\/ins>/i;
/** Malaysia-first, matching this codebase's own established DEFAULT_CURRENCY ("MYR") convention elsewhere (extract.ts) — never a bare-number scan. */
const CURRENCY_AMOUNT_PATTERN = /\b(?:RM|MYR)\s?([\d,]+(?:\.\d{1,2})?)/gi;
/** A currency amount found near any of these tokens is an installment/recurring amount, never the product's actual price — e.g. "or 12 x RM 8.25/mth". */
const INSTALLMENT_CONTEXT_PATTERN = /instal{1,2}ment|\/\s?mth\b|\/\s?mo\b|per\s+month|\bmonthly\b/i;
const INSTALLMENT_CONTEXT_RADIUS_CHARS = 40;

function extractPrices(windowHtml: string): { currentPrice: number | null; referencePrice: number | null } {
  let referencePrice: number | null = null;
  let windowForCurrent = windowHtml;

  const referenceMatch = windowHtml.match(REFERENCE_TAG_PATTERN);

  if (referenceMatch && referenceMatch.index !== undefined) {
    referencePrice = parseMoneyAmount(decodeEntities(stripTags(referenceMatch[2])));
    // Removed before the current-price scan below so a "was RM199.00"
    // inside <del> is never re-read as the current price.
    windowForCurrent = windowHtml.slice(0, referenceMatch.index) + windowHtml.slice(referenceMatch.index + referenceMatch[0].length);
  }

  const currentTagMatch = windowForCurrent.match(CURRENT_TAG_PATTERN);

  if (currentTagMatch) {
    const price = parseMoneyAmount(decodeEntities(stripTags(currentTagMatch[1])));

    if (price !== null) {
      return { currentPrice: price, referencePrice };
    }
  }

  CURRENCY_AMOUNT_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = CURRENCY_AMOUNT_PATTERN.exec(windowForCurrent)) !== null) {
    const contextStart = Math.max(0, match.index - INSTALLMENT_CONTEXT_RADIUS_CHARS);
    const contextEnd = Math.min(windowForCurrent.length, match.index + match[0].length + INSTALLMENT_CONTEXT_RADIUS_CHARS);
    const context = windowForCurrent.slice(contextStart, contextEnd);

    if (INSTALLMENT_CONTEXT_PATTERN.test(context)) {
      continue;
    }

    const price = parseMoneyAmount(match[1]);

    if (price !== null) {
      return { currentPrice: price, referencePrice };
    }
  }

  return { currentPrice: null, referencePrice };
}

/**
 * Card-local title/discount/price facts, keyed by the SAME normalized,
 * tracking-stripped URL `extractDealPageProductLinks` produces — a caller
 * (product-card-extractor.ts) can look up a bare product link directly.
 * Never throws; a card with no safely-extractable evidence beyond its URL
 * simply yields every field null, which is the honest, conservative answer
 * (see this module's own doc — the product detail page remains the
 * authoritative price source).
 */
export function extractCardLocalFacts(html: string, pageUrl: string, hostname: string): Map<string, CardLocalFacts> {
  const occurrences = scanProductAnchors(html, pageUrl, hostname);
  const windows = buildCardWindows(occurrences, html.length);
  const result = new Map<string, CardLocalFacts>();

  for (const [url, window] of windows) {
    const windowHtml = html.slice(window.start, window.end);
    const { currentPrice, referencePrice } = extractPrices(windowHtml);

    result.set(url, {
      title: extractTitle(window.innerTexts),
      discountPercent: extractDiscountPercent(windowHtml),
      currentPrice,
      referencePrice,
    });
  }

  return result;
}
