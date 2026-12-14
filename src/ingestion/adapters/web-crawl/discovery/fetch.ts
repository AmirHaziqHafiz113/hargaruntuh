/**
 * Controlled, SSRF-resistant fetch for site discovery. The ONE place every
 * outbound request this feature makes goes through — robots.txt, sitemap
 * files, and HTML fallback pages all call `safeFetchText()`, never the raw
 * global `fetch`.
 *
 * Protections applied:
 *   - timeout (AbortController, same mechanism as
 *     src/social/providers/shared/fetch-with-timeout.ts)
 *   - manual redirect handling: every hop's Location is re-validated with
 *     the SAME hostname-literal check normalizeRootUrl already applies
 *     (localhost/loopback/private-IP/disallowed-scheme), so a redirect can
 *     never walk somewhere a direct request would have been refused
 *   - response body capped mid-stream at `maxResponseBytes` — never
 *     buffered in full before the check
 *   - content-type allowlisted per caller-declared purpose
 *   - fixed User-Agent; no cookies, no Authorization, no caller-supplied
 *     headers of any kind
 *   - caller supplies a `requestBudget` object it owns — this module only
 *     decrements it and refuses to fetch once exhausted, it never resets it
 *
 * KNOWN, DOCUMENTED GAP — read before relying on this for anything beyond
 * Phase 2's own discovery scope: this project runs on Cloudflare Workers
 * (see wrangler.jsonc), whose `fetch()` gives no hook to inspect or
 * constrain the IP address a hostname actually resolves to before — or
 * even after — the connection is made. A hostname that passes the literal
 * checks below (not `localhost`, not a literal private/loopback IP) can
 * still resolve to an internal address via DNS at request time (DNS
 * rebinding, or simply a misconfigured retailer DNS record), and this
 * module cannot detect or prevent that. This is a genuine, currently
 * unavoidable limitation of the runtime, not an oversight — every
 * protection that IS achievable without a DNS/IP hook (literal-hostname
 * rejection, scope checks, redirect re-validation, no credential/cookie
 * forwarding) is applied here and nowhere weakened to compensate.
 */

import { recordRetailerFetchUsage } from "@/lib/observability/usage-events";

import { CRAWLER_USER_AGENT } from "./config";
import { meteredFetch } from "@/lib/observability/request-meter";
import { isWithinSourceScope, normalizeCandidateUrl } from "./url";

/**
 * Which real-world purpose this fetch serves — the SAME small, fixed
 * vocabulary Admin Product Freshness & Cost Monitoring's usage ledger uses
 * to break down "how much network work is Cheapskit actually doing, and
 * why" (task: "Operations may distinguish: watch_page, product_detail,
 * discovery... or follow existing safe conventions"). Required, not
 * optional/defaulted — every one of this module's callers already knows
 * exactly why it's fetching, so a silent "other" bucket would only hide a
 * real miscategorization rather than surface it at compile time.
 */
export type RetailerFetchOperation = "watch_page" | "product_detail" | "discovery" | "manual_validation" | "market_benchmark";

export interface FetchBudget {
  /** Requests remaining in the current discovery run — see config.ts's maxRequestsPerRun. Mutated in place by spend(). */
  remaining: number;
}

/**
 * Production bug fix: `safeFetchText` spends ONE unit of `budget` PER HOP
 * of its redirect loop (line ~160 below), not once per logical "fetch this
 * URL" call — a single request that redirects even ONCE (extremely common
 * for a real retailer URL: http->https, www/non-www, a trailing-slash
 * normalization, a WAF/CDN redirect) needs 2+ units, not 1. Every
 * single-fetch call site in this codebase (register-watch-url.ts,
 * check-deal-watch-page.ts, inspect-candidate.ts, inspect-watch-page.ts,
 * verify-website-candidate.ts) previously hardcoded `{ remaining: 1 }` —
 * correct ONLY for a URL that happens to resolve with zero redirects,
 * which is exactly why a real Admin "Add Watch URL" submission reported
 * "Couldn't fetch that page: budget exhausted" for a page that fetches
 * completely normally in a browser: the manual budget was exhausted on
 * hop 0, then refused hop 1 (the redirect target) outright, even though
 * `maxRedirects` itself was never actually exceeded.
 *
 * This is a fresh, OPERATION-SCOPED budget every time it's called — never
 * a shared/module-level counter, never reused across requests or between
 * discovery and manual validation (each call site already constructs its
 * own object; this only fixes what NUMBER they construct it with). Never
 * unbounded: still exactly `maxRedirects + 1` units, matching the same
 * `maxRedirects` value already passed to `safeFetchText` for that same
 * call — one unit per hop the redirect loop could legitimately need
 * (the initial request plus up to `maxRedirects` follow-ups), never more.
 */
export function createSingleFetchBudget(maxRedirects: number): FetchBudget {
  return { remaining: maxRedirects + 1 };
}

export function spend(budget: FetchBudget): boolean {
  if (budget.remaining <= 0) {
    return false;
  }

  budget.remaining -= 1;

  return true;
}

export type SafeFetchFailureReason =
  | "budget_exhausted"
  | "invalid_url"
  | "out_of_scope"
  | "too_many_redirects"
  | "redirect_out_of_scope"
  | "redirect_missing_location"
  | "timeout"
  | "network_error"
  | "request_refused"
  | "http_error"
  | "unsupported_content_type"
  | "response_too_large";

export type SafeFetchResult =
  | { ok: true; url: string; contentType: string; text: string }
  | { ok: false; reason: SafeFetchFailureReason; httpStatus?: number };

export interface SafeFetchOptions {
  /** URL to fetch — MUST already be a normalizeRootUrl-validated href (this function re-validates anyway, defense in depth). */
  url: string;
  /** The retailer's configured hostname — every hop (initial request and every redirect) must stay in scope for it; see url.ts's isWithinSourceScope. Pass null to skip the scope check (used for the initial robots.txt/root fetch, which IS the scope anchor itself). */
  scopeHostname: string | null;
  /** Content-type prefixes this request will accept (e.g. ["text/plain"] for robots.txt, ["text/xml", "application/xml"] for a sitemap). A response with any other content-type is rejected unread. */
  acceptedContentTypes: string[];
  budget: FetchBudget;
  timeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
  /** See RetailerFetchOperation's own doc — used only for the usage ledger's operation breakdown, never for fetch/scope/budget behavior. */
  operation: RetailerFetchOperation;
}

function isAcceptedContentType(contentType: string, accepted: string[]): boolean {
  const lower = contentType.toLowerCase();

  return accepted.some((prefix) => lower.startsWith(prefix));
}

/** Reads a response body up to `maxBytes`, aborting the read (not just flagging it after the fact) once exceeded — never buffers an oversized body in full first. */
async function readBodyWithLimit(response: Response, maxBytes: number): Promise<{ ok: true; text: string } | { ok: false }> {
  const contentLengthHeader = response.headers.get("content-length");

  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader);

    if (Number.isFinite(declared) && declared > maxBytes) {
      return { ok: false };
    }
  }

  if (!response.body) {
    const text = await response.text();

    return text.length > maxBytes ? { ok: false } : { ok: true, text };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    total += value.byteLength;

    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);

      return { ok: false };
    }

    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return { ok: true, text: new TextDecoder("utf-8").decode(combined) };
}

/**
 * Best-effort, defense-in-depth wrapper around recordRetailerFetchUsage —
 * that function's own contract is already "never throws" for the
 * synchronous accumulation step, and its occasional auto-flush swallows
 * its own errors too (see src/lib/observability/usage-events.ts's own
 * doc), but this second layer of try/catch means a retailer fetch can
 * NEVER be broken by usage logging even if either contract were ever
 * violated (task Part E section 1 / Part G section 6: "usage logging
 * failure must NEVER break the retailer fetch").
 *
 * Deliberately does NOT pass a hostname (task Part G section 2: "prefer
 * low-cardinality aggregation") — once fetches are batched by
 * (operation, status) across potentially many different retailers, a
 * single hostname per aggregated row would no longer mean anything
 * specific; the batch's own `operation` tag is the useful dimension here.
 */
async function logRetailerFetchUsage(operation: RetailerFetchOperation, status: "success" | "failure", latencyMs: number): Promise<void> {
  try {
    await recordRetailerFetchUsage(operation, status, latencyMs);
  } catch {
    // Never let a usage-logging failure propagate into the actual fetch.
  }
}

/**
 * Fetches ONE resource (following redirects itself, manually) with every
 * protection described in this module's own doc. Never throws.
 */
export async function safeFetchText(options: SafeFetchOptions): Promise<SafeFetchResult> {
  let currentUrl = options.url;

  for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
    const validated = normalizeCandidateUrl(currentUrl, currentUrl);

    if (!validated.ok) {
      return { ok: false, reason: "invalid_url" };
    }

    if (options.scopeHostname !== null && !isWithinSourceScope(validated.value.hostname, options.scopeHostname)) {
      return { ok: false, reason: hop === 0 ? "out_of_scope" : "redirect_out_of_scope" };
    }

    if (!spend(options.budget)) {
      return { ok: false, reason: "budget_exhausted" };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs);
    const fetchStartedAt = Date.now();

    let response: Response;

    try {
      response = await meteredFetch(validated.value.href, {
        method: "GET",
        redirect: "manual",
        credentials: "omit",
        signal: controller.signal,
        headers: {
          "User-Agent": CRAWLER_USER_AGENT,
          Accept: options.acceptedContentTypes.join(", ") || "*/*",
        },
      });
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === "AbortError";

      // Exactly ONE usage event per actual outbound HTTP attempt (task
      // Part E section 1) — this hop genuinely reached the network and
      // failed, unlike the budget/scope/URL-validation checks above, which
      // never made a real request at all and are correctly never logged
      // here.
      await logRetailerFetchUsage(options.operation, "failure", Date.now() - fetchStartedAt);

      // The invocation request meter refused the call (never sent) — a headroom decision, not a network fault.
      const refused = error instanceof Error && error.name === "SubrequestBudgetExceededError";

      return { ok: false, reason: isTimeout ? "timeout" : refused ? "request_refused" : "network_error" };
    } finally {
      clearTimeout(timeoutId);
    }

    await logRetailerFetchUsage(options.operation, "success", Date.now() - fetchStartedAt);

    // `redirect: "manual"` surfaces a redirect as an opaqueredirect-shaped
    // response in a browser, but in the Workers/undici fetch implementation
    // this project runs on it comes back as a normal 3xx with a readable
    // Location header — handled explicitly rather than relying on either
    // behavior blindly.
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");

      if (!location) {
        return { ok: false, reason: "redirect_missing_location" };
      }

      if (hop === options.maxRedirects) {
        return { ok: false, reason: "too_many_redirects" };
      }

      let resolvedLocation: string;

      try {
        resolvedLocation = new URL(location, validated.value.href).href;
      } catch {
        return { ok: false, reason: "redirect_out_of_scope" };
      }

      currentUrl = resolvedLocation;
      continue;
    }

    if (!response.ok) {
      return { ok: false, reason: "http_error", httpStatus: response.status };
    }

    const contentType = response.headers.get("content-type") ?? "";

    if (!isAcceptedContentType(contentType, options.acceptedContentTypes)) {
      return { ok: false, reason: "unsupported_content_type" };
    }

    const body = await readBodyWithLimit(response, options.maxResponseBytes);

    if (!body.ok) {
      return { ok: false, reason: "response_too_large" };
    }

    return { ok: true, url: validated.value.href, contentType, text: body.text };
  }

  return { ok: false, reason: "too_many_redirects" };
}
