/**
 * Deterministic, lightweight, VERSIONED fingerprinting for a watched deal
 * page (task item 5/6). Pure — no database, no network, no Node-specific
 * `crypto` module (this project runs on Cloudflare Workers via vinext; a
 * plain synchronous string hash avoids any Web Crypto async/portability
 * question entirely, and "lightweight" is the task's own explicit word —
 * a cryptographic hash is unnecessary strength for "did this page's
 * product-card state change").
 *
 * V2 fingerprinted PRODUCT-CARD STATE (url + currentPrice + referencePrice
 * + availability, from product-card-extractor.ts), not just the URL SET —
 * V1 only fingerprinted URLs, so "same product URL, RM1999 -> RM1499" (the
 * exact event Cheapskit exists to catch) never changed the fingerprint at
 * all.
 *
 * V3 additionally folds in discountPercent (card-local-facts.ts's own
 * "-NN%" badge signal). Root cause this fixes: a real deal-hub page (e.g.
 * Senheng's /hot-deals/) exposes NO parseable card-local current/reference
 * price at all — every V2 signal for it has currentPrice/referencePrice
 * both null, so "same URL, -17% -> -28%" (a genuine deal change) produced
 * an IDENTICAL V2 hash and was silently never detected. discountPercent is
 * a discovery/priority TRIGGER only (see WatchProductSignal's own doc) —
 * folding it into the fingerprint changes only WHETHER a re-check happens,
 * never what Cheapskit treats as an observed price.
 *
 * See check-deal-watch-page.ts's own doc for why every fingerprint is
 * prefixed `v3:` — a stored fingerprint from an older version (a bare hex
 * hash, or `v2:...`) never matches ANY v3 fingerprint, which is exactly
 * what makes the version check double as a safe, automatic re-baseline
 * (task item 6) — no notification/deal storm on upgrade.
 */

const FINGERPRINT_VERSION = "v3";

/**
 * A small, well-known non-cryptographic string hash (djb2), returned as an
 * 8-hex-character string. Same input always produces the same output; no
 * clock, no randomness.
 */
export function hashString(value: string): string {
  let hash = 5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }

  return hash.toString(16).padStart(8, "0");
}

/** One product-card's state, exactly the fields that matter for change detection — pulled out of WatchProductSignal here rather than importing that whole type, to keep this module dependency-free and independently testable. */
export interface FingerprintableProductState {
  url: string;
  currentPrice: number | null;
  referencePrice: number | null;
  discountPercent: number | null;
  availability: string | null;
}

/**
 * Sorted by URL before hashing, so DOM/extraction order on the page never
 * produces a false "changed" result on its own (task item 5's own "avoid
 * dynamic: ... DOM ordering"). URLs are expected to already have tracking
 * query parameters stripped (url-normalize.ts) by the caller — this
 * function does not re-normalize them, to stay a pure, dependency-free
 * function over already-normalized input.
 */
export function computeProductStateFingerprint(products: FingerprintableProductState[]): string {
  const sorted = [...products].sort((a, b) => a.url.localeCompare(b.url));
  const canonical = sorted
    .map((p) => `${p.url}|${p.currentPrice ?? ""}|${p.referencePrice ?? ""}|${p.discountPercent ?? ""}|${p.availability ?? ""}`)
    .join("\n");

  return `${FINGERPRINT_VERSION}:${hashString(canonical)}`;
}

/** True only for a fingerprint produced by THIS version's algorithm — anything else (including a V1 bare-hex fingerprint, or null) must be treated as "no comparable prior snapshot", see check-deal-watch-page.ts. */
export function isCurrentFingerprintVersion(fingerprint: string | null): boolean {
  return fingerprint !== null && fingerprint.startsWith(`${FINGERPRINT_VERSION}:`);
}
