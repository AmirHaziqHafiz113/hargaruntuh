/**
 * Reusable security-header boundary applied at the Cloudflare Worker layer
 * (worker/index.ts) — the single source of truth for these headers. Pure
 * and framework-agnostic: takes a plain Fetch API `Response` and returns a
 * new one, no Cloudflare-specific type or binding involved, so it is fully
 * unit-testable with Vitest's native `Response`/`Headers` (same Fetch API
 * surface Cloudflare Workers itself implements — nothing here is a Workers
 * runtime assumption).
 *
 * -----------------------------------------------------------------------------
 * Why this replaced next.config.ts's `headers()` — see the task report this
 * shipped under for the full investigation, summarized here:
 * -----------------------------------------------------------------------------
 * next.config.ts's `headers()` only reaches RSC/page responses inside
 * vinext's own request pipeline (node_modules/vinext/dist/server/config-headers.js,
 * called from app-rsc-handler.js/app-rsc-response-finalizer.js) — it never
 * reaches Route Handlers (e.g. /go/[listingId]), and it never reaches a
 * request Cloudflare's Assets binding intercepts BEFORE the Worker's own
 * fetch() runs at all (Cheapskit's home page "/" is statically/ISR-rendered
 * — exactly this case). Applying headers here instead, wrapping the FINAL
 * Response worker/index.ts is about to return, covers every response this
 * Worker ever produces, regardless of which internal vinext code path built
 * it — pages, Route Handlers, and (once wrangler.jsonc's `run_worker_first`
 * routes requests here at all — see that file's own comment) Worker-served
 * static-asset responses too. next.config.ts no longer declares `headers()`
 * at all, so there is exactly one place these values are defined.
 */

/** Matches the policy already reviewed and shipped in the public-abuse-protection task — unchanged here, just relocated to the single source of truth. */
const PERMISSIONS_POLICY = "camera=(), microphone=(), geolocation=(), browsing-topics=()";

const SECURITY_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ["X-Content-Type-Options", "nosniff"],
  ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ["Permissions-Policy", PERMISSIONS_POLICY],
  // DENY, not SAMEORIGIN: Cheapskit never frames its own pages within
  // itself either — nothing in this codebase renders a page inside an
  // <iframe>, so there is no legitimate same-origin framing case to allow.
  ["X-Frame-Options", "DENY"],
];

/**
 * Returns a NEW Response with the security headers set, preserving
 * everything else about the original: status, statusText, every existing
 * header (including multiple `Set-Cookie` values — verified via
 * `Headers.getSetCookie()`, not just `.get()`, which can only ever see the
 * first one), and the body stream itself. The body is never read/consumed
 * here — `response.body` (a ReadableStream, or null) is handed directly to
 * the new Response's constructor, which transfers ownership of the stream
 * rather than buffering or re-encoding it, so this is safe to use on a
 * large or actively-streaming response without buffering it in memory.
 *
 * Idempotent and safe to call more than once on the same logical response
 * (e.g. defensively at more than one call site): every header here is
 * `.set()`, never `.append()`, so re-applying it only overwrites the same
 * value — it can never produce a duplicated header.
 */
export function applySecurityHeaders(response: Response): Response {
  const headers = new Headers(response.headers);

  for (const [key, value] of SECURITY_HEADERS) {
    headers.set(key, value);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
