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

const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 10_000;
const USER_AGENT = "CheapskitLinkResolver/1.0 (+https://cheapskit.com)";

export type BoundedFetchResult =
  | { ok: true; finalUrl: string; status: number; html: string }
  | { ok: false; reason: string };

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

  let current = isHttpsUrl(url);

  if (!current) {
    return { ok: false, reason: "URL must use https" };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      let response: Response;

      try {
        response = await fetch(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml" },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        return { ok: false, reason: `Request failed: ${message}` };
      }

      const isRedirect = response.status >= 300 && response.status < 400;

      if (isRedirect) {
        const location = response.headers.get("location");

        if (!location) {
          return { ok: false, reason: `Redirect (${response.status}) had no Location header` };
        }

        let next: URL;

        try {
          next = new URL(location, current);
        } catch {
          return { ok: false, reason: "Redirect Location header was not a valid URL" };
        }

        if (next.protocol !== "https:") {
          return { ok: false, reason: "Redirect chain left https" };
        }

        current = next;

        if (hop === maxRedirects) {
          return { ok: false, reason: `Exceeded maximum of ${maxRedirects} redirects` };
        }

        continue;
      }

      if (!response.ok) {
        return { ok: false, reason: `Final response was HTTP ${response.status}` };
      }

      const html = await response.text();

      return { ok: true, finalUrl: current.toString(), status: response.status, html };
    }

    return { ok: false, reason: `Exceeded maximum of ${maxRedirects} redirects` };
  } finally {
    clearTimeout(timer);
  }
}
