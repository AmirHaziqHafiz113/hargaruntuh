/**
 * Bounded HTTP fetch for manual Shopee link resolution.
 *
 * Deliberately minimal and independent of the website crawler
 * (src/ingestion/adapters/web-crawl/) — this task is a much simpler,
 * one-off admin-triggered fetch, not a crawling engine, and must not become
 * coupled to (or need to change alongside) the frozen website pipeline.
 *
 * NO CAPTCHA bypass, browser stealth, anti-bot circumvention, cookie
 * farming, or proxy rotation — plain HTTP GET only, following redirects
 * itself (rather than trusting undici's automatic following) so every hop
 * can be validated (https-only) and bounded.
 */

import { meteredFetch } from "@/lib/observability/request-meter";


const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const USER_AGENT = "CheapskitLinkResolver/1.0 (+https://cheapskit.com)";

/**
 * A SAFE record of one hop in the redirect chain — hostname/pathname/query
 * parameter NAMES only. Never the affiliate URL itself, never a query
 * parameter's VALUE (that is exactly where affiliate tracking tokens live),
 * never cookies or headers. Kept so a resolution failure can be diagnosed
 * later without re-fetching or ever logging the sensitive original link.
 */
export interface RedirectHopTrace {
  hostname: string;
  pathname: string;
  queryKeys: string[];
}

export type BoundedFetchResult =
  | { ok: true; finalUrl: string; status: number; html: string; hops: RedirectHopTrace[] }
  | { ok: false; reason: string; hops: RedirectHopTrace[] };

interface BoundedFetchOptions {
  maxRedirects?: number;
  timeoutMs?: number;
}

function isHttpsUrl(value: string): URL | null {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "https:" ? parsed : null;
  } catch {
    return null;
  }
}

function traceOf(url: URL): RedirectHopTrace {
  return { hostname: url.hostname, pathname: url.pathname, queryKeys: [...url.searchParams.keys()] };
}

/**
 * Fetches `url`, following redirects manually up to `maxRedirects` hops.
 * Every hop (the starting URL and every Location header) must be https —
 * a single non-https hop anywhere in the chain fails the whole resolution.
 * Bounded by an overall timeout via AbortController, shared across every
 * hop (not reset per-hop), so a redirect chain cannot be used to extend the
 * effective budget indefinitely.
 */
export async function fetchWithBoundedRedirects(
  url: string,
  options: BoundedFetchOptions = {}
): Promise<BoundedFetchResult> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const hops: RedirectHopTrace[] = [];

  let current = isHttpsUrl(url);

  if (!current) {
    return { ok: false, reason: "URL must use https", hops };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      hops.push(traceOf(current));

      let response: Response;

      try {
        response = await meteredFetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        return { ok: false, reason: `Request failed: ${message}`, hops };
      }

      const isRedirect = response.status >= 300 && response.status < 400;

      if (isRedirect) {
        const location = response.headers.get("location");

        if (!location) {
          return { ok: false, reason: `Redirect (${response.status}) had no Location header`, hops };
        }

        let next: URL;

        try {
          next = new URL(location, current);
        } catch {
          return { ok: false, reason: "Redirect Location header was not a valid URL", hops };
        }

        if (next.protocol !== "https:") {
          return { ok: false, reason: "Redirect chain left https", hops };
        }

        current = next;

        if (hop === maxRedirects) {
          return { ok: false, reason: `Exceeded maximum of ${maxRedirects} redirects`, hops };
        }

        continue;
      }

      if (!response.ok) {
        return { ok: false, reason: `Final response was HTTP ${response.status}`, hops };
      }

      const html = await response.text();

      return { ok: true, finalUrl: current.toString(), status: response.status, html, hops };
    }

    return { ok: false, reason: `Exceeded maximum of ${maxRedirects} redirects`, hops };
  } finally {
    clearTimeout(timer);
  }
}
