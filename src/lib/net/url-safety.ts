/**
 * Pure URL safety — validation/normalization shared by every part of Promo
 * Discovery that ever turns an admin-submitted or retailer-site-supplied
 * URL string into something Cheapskit acts on:
 *   - Phase 1 retailer onboarding (src/operations/retailers/url.ts,
 *     re-exports `normalizeRootUrl` from here unchanged)
 *   - Phase 2 site discovery (src/ingestion/adapters/web-crawl/discovery/url.ts,
 *     which layers scope/relative-resolution on top of this)
 *
 * Lives under src/lib/ rather than under either src/operations/ or
 * src/ingestion/ specifically because BOTH depend on it and this codebase's
 * existing convention is operations -> ingestion, never the reverse — a
 * shared, dependency-free `src/lib` module is what keeps that direction
 * intact instead of one adapter reaching back into src/operations.
 *
 * No database, no network, no DNS — every check operates on the URL
 * literal only, and this file must stay that way.
 */

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const MAX_URL_LENGTH = 2048;

export interface NormalizedRootUrl {
  /** Normalized, absolute URL — protocol/hostname lowercased, default port and fragment stripped. */
  href: string;
  /** Lowercased hostname only (no brackets for IPv6, no port). */
  hostname: string;
}

export type NormalizeRootUrlResult =
  | { ok: true; value: NormalizedRootUrl }
  | { ok: false; reason: string };

function fail(reason: string): NormalizeRootUrlResult {
  return { ok: false, reason };
}

/** Strips IPv6 brackets, if present, for range-checking purposes only — never for display. */
function unbracket(hostname: string): string {
  return hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
}

function isPrivateOrLoopbackIpv4Octets(octets: number[]): boolean {
  const [a, b] = octets;

  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 0) return true; // 0.0.0.0/8 "this network"
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 carrier-grade NAT

  return false;
}

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * True for localhost, loopback, and private/internal IP literals — anything
 * that would make a future crawl target the operator's own infrastructure
 * rather than a genuine public retailer site. IPv6 coverage is limited to
 * the ranges determinable from the literal alone (::1, ::, fc00::/7,
 * fe80::/10, and IPv4-mapped ::ffff:a.b.c.d) — full IPv6 range parsing is
 * out of scope here, matching the task's "where determinable" instruction.
 */
function isDisallowedHost(hostname: string): boolean {
  const bare = unbracket(hostname).toLowerCase();

  if (bare === "localhost" || bare.endsWith(".localhost")) {
    return true;
  }

  const ipv4Match = bare.match(IPV4_PATTERN);

  if (ipv4Match) {
    const octets = ipv4Match.slice(1, 5).map(Number);

    // Any octet out of range is not a real IPv4 literal — URL parsing would
    // normally reject this already, but treat it as disallowed rather than
    // falling through if it somehow gets here.
    if (octets.some((value) => value > 255)) {
      return true;
    }

    return isPrivateOrLoopbackIpv4Octets(octets);
  }

  if (bare.includes(":")) {
    if (bare === "::1" || bare === "::") {
      return true;
    }

    if (/^f[cd][0-9a-f]{2}:/.test(bare)) {
      return true; // fc00::/7 unique local
    }

    if (/^fe[89ab][0-9a-f]:/.test(bare)) {
      return true; // fe80::/10 link-local
    }

    const mapped = bare.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);

    if (mapped) {
      const octets = mapped[1].split(".").map(Number);

      return octets.some((value) => value > 255) || isPrivateOrLoopbackIpv4Octets(octets);
    }
  }

  return false;
}

/**
 * Validates and normalizes a URL — a Phase 1 admin-submitted root URL, or a
 * Phase 2 candidate URL already resolved to absolute form. Never makes a
 * network request and never performs a DNS lookup — every check operates on
 * the URL literal only. See src/ingestion/adapters/web-crawl/discovery/url.ts's
 * own doc for why a hostname passing this check can still resolve to a
 * private IP at fetch time, and what that module does about it.
 */
export function normalizeRootUrl(input: string): NormalizeRootUrlResult {
  const trimmed = input.trim();

  if (trimmed.length === 0) {
    return fail("Enter a website URL.");
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return fail("URL is too long.");
  }

  let parsed: URL;

  try {
    parsed = new URL(trimmed);
  } catch {
    return fail("Enter a valid URL.");
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return fail("Only http:// and https:// URLs are allowed.");
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return fail("URL must not include a username or password.");
  }

  // A trailing dot makes an FQDN and its bare form the same host
  // ("example.com." === "example.com") — canonicalize away the noise.
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");

  if (hostname.length === 0) {
    return fail("Enter a valid URL.");
  }

  if (isDisallowedHost(hostname)) {
    return fail("This host is not allowed.");
  }

  parsed.hash = "";

  const pathname = parsed.pathname.length === 0 ? "/" : parsed.pathname;
  const port = parsed.port ? `:${parsed.port}` : "";
  const href = `${parsed.protocol}//${hostname}${port}${pathname}${parsed.search}`;

  return { ok: true, value: { href, hostname } };
}
