/**
 * Deterministic, lightweight fingerprinting for a watched deal page (task
 * item 2). Pure — no database, no network, no Node-specific `crypto`
 * module (this project runs on Cloudflare Workers via vinext; a plain
 * synchronous string hash avoids any Web Crypto async/portability
 * question entirely, and "lightweight" is the task's own explicit word —
 * a cryptographic hash is unnecessary strength for "did this set of links
 * change").
 *
 * Deliberately fingerprints the EXTRACTED PRODUCT LINK SET, not the raw
 * HTML: raw HTML on a real retailer page routinely embeds session ids,
 * CSRF tokens, ad slots, and "last updated" timestamps that change on
 * every single fetch regardless of whether the actual deal lineup changed
 * — hashing that would make every check report "changed" and defeat the
 * entire point of a cheap, change-first watcher. The product link set is
 * exactly the signal task item 3 cares about ("if changed -> identify
 * product links -> compare against previously known links").
 */

/**
 * A small, well-known non-cryptographic string hash (djb2), returned as an
 * 8-hex-character string. Same input always produces the same output; no
 * clock, no randomness.
 */
function hashString(value: string): string {
  let hash = 5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }

  return hash.toString(16).padStart(8, "0");
}

/**
 * Deduplicates and sorts `productUrls` before hashing, so link ORDER on
 * the page (which can vary run to run for reasons that have nothing to do
 * with the deal lineup — ad-driven reshuffling, A/B layouts) never
 * produces a false "changed" result on its own.
 */
export function computeWatchFingerprint(productUrls: string[]): string {
  const normalized = Array.from(new Set(productUrls)).sort();

  return hashString(normalized.join("\n"));
}
