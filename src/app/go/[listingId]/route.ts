import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { shouldRecordAffiliateClick } from "@/lib/go/click-policy";
import { resolveClickCountryCode } from "@/lib/go/country";
import { classifyDeviceType, isLikelyBotUserAgent, isPrefetchRequest } from "@/lib/go/device";
import { recordAffiliateClick } from "@/lib/go/record-click";
import { resolveRedirectTarget } from "@/lib/go/resolve-listing";
import { extractRefererHostname, sanitizeAnalyticsToken, sanitizeSource } from "@/lib/go/sanitize";
import { computeVisitorHash } from "@/lib/go/visitor-hash";

/**
 * GET route handlers already default to dynamic (not statically cached) as
 * of Next.js 15 — see the "Version History" table in
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md
 * ("The default caching for GET handlers was changed from static to
 * dynamic"). Declared explicitly anyway: this route must always have the
 * chance to record a click and use the CURRENT destination, and that must
 * not depend on an unstated default surviving a future Next.js upgrade.
 */
export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

function notFound(): NextResponse {
  return new NextResponse("Not Found", { status: 404 });
}

/**
 * Server-side affiliate redirect: `/go/{listingId}` -> that listing's
 * marketplace URL, recording one `affiliate_clicks` row on the way (unless
 * shouldRecordAffiliateClick() suppresses it — see click-policy.ts).
 *
 * The redirect destination comes EXCLUSIVELY from the trusted `listings` row
 * resolved by resolveRedirectTarget() (which itself only ever reads through
 * `supabaseAdmin`) — never from a query parameter, form input, header, or
 * referrer. This route does not implement a generic open redirect.
 *
 * The redirect below is UNCONDITIONAL once a listing resolves: it does not
 * depend on the rate limiter being available, on click tracking being
 * suppressed, or on the analytics insert succeeding — none of those can
 * ever prevent a real visitor from reaching the marketplace. No CAPTCHA
 * exists on this path, and none should ever be added here (see
 * src/security/public-actions/policies.ts's go_click_tracking doc).
 */
export async function GET(
  request: NextRequest,
  context: RouteContext<"/go/[listingId]">
) {
  const { listingId } = await context.params;

  // Malformed input is treated identically to "not found" below — never a
  // 500, and never a response that reveals whether the format or the id
  // itself was the problem.
  if (!UUID_PATTERN.test(listingId)) {
    return notFound();
  }

  const target = await resolveRedirectTarget(listingId);

  if (!target) {
    return notFound();
  }

  const searchParams = request.nextUrl.searchParams;

  // Section 15's noise/bot handling: a bot's link-preview fetch or a
  // browser's own speculative prefetch is a real HTTP request but NEVER a
  // human's actual navigation — recording either would inflate click
  // counts with non-visits. `request.method !== "GET"` is additional
  // defense-in-depth on top of only ever exporting a GET handler here (see
  // this file's own module doc): if a future Next.js version ever changed
  // how HEAD-from-GET is dispatched, this still guarantees a non-GET
  // request never gets counted as a click. NONE of this ever affects the
  // redirect below — it only decides whether one more analytics row gets
  // written, exactly like shouldRecordAffiliateClick() itself.
  const userAgent = request.headers.get("user-agent");
  const isNoise =
    request.method !== "GET" || isPrefetchRequest(request.headers) || isLikelyBotUserAgent(userAgent);

  // shouldRecordAffiliateClick() is documented to never throw (fails OPEN
  // on its own errors — see click-policy.ts) and never influences the
  // redirect below, only whether ONE MORE affiliate_clicks row gets
  // written. Wrapped in try/catch anyway, as defense-in-depth on top of
  // that contract — same "do not fully trust even a never-throws
  // function" convention this codebase applies elsewhere (e.g.
  // src/operations/imports/run-source.ts around runIngestion()) — so a
  // future change to click-policy.ts could never turn an analytics
  // decision into a broken redirect. Awaited, not fire-and-forget, same
  // reasoning as recordAffiliateClick() itself: a serverless/edge runtime
  // can suspend or tear down the function the instant the response is
  // sent, which would race an un-awaited insert.
  let shouldRecord = !isNoise;

  if (shouldRecord) {
    try {
      shouldRecord = await shouldRecordAffiliateClick(target.listingId);
    } catch (error) {
      console.error("[go] click-recording policy threw unexpectedly:", error);
    }
  }

  if (shouldRecord) {
    // src/campaign/social query-param attribution (task section 4/5): `src`
    // is the primary parameter; `social` is accepted as an alias for it
    // (someone hand-typing a link with ?social=threads instead of
    // ?src=threads still gets attributed) — `src` wins when both are
    // present. Both pass through the SAME allowlist/normalization
    // (sanitizeSource), so a manually typed or malformed value is never
    // trusted as-is.
    const source = sanitizeSource(searchParams.get("src")) ?? sanitizeSource(searchParams.get("social"));

    // Cloudflare's own `CF-Connecting-IP` header — set at the edge,
    // overwritten/stripped for any client-supplied version, so it is
    // already trustworthy to read directly (unlike `request.cf.country`,
    // which is a Workers-API-only value the Worker itself must forward as
    // a header — see src/lib/go/country.ts's own doc for why that one
    // needs the extra indirection). Used ONLY as transient input to
    // computeVisitorHash below — never stored itself, on this or any
    // other field.
    const clientIp = request.headers.get("cf-connecting-ip");
    const visitorHash = await computeVisitorHash(clientIp, userAgent);

    // Section 1/9's own requirement, restated at the route boundary:
    // "if analytics recording fails: STILL REDIRECT THE USER." —
    // recordAffiliateClick already never throws by its own contract (see
    // record-click.ts), but this try/catch is the same defense-in-depth
    // already applied to shouldRecordAffiliateClick above: a future change
    // to recordAffiliateClick that broke that contract must never be able
    // to turn a real shopping click into a broken redirect.
    try {
      await recordAffiliateClick({
        listingId: target.listingId,
        marketplaceId: target.marketplaceId,
        dealId: target.dealId,
        productId: target.productId,
        placement: sanitizeAnalyticsToken(searchParams.get("placement")),
        campaign: sanitizeAnalyticsToken(searchParams.get("campaign")),
        referrer: extractRefererHostname(request.headers.get("referer")),
        source,
        deviceType: classifyDeviceType(userAgent),
        countryCode: resolveClickCountryCode(request.headers),
        visitorHash,
      });
    } catch (error) {
      console.error("[go] click recording threw unexpectedly:", error);
    }
  }

  // Temporary, not permanent: the destination is live marketplace/affiliate
  // data that can change later (a real affiliate_url replacing product_url,
  // a marketplace URL migration) — a 307 keeps this mapping from being
  // cached as permanent by clients or intermediaries, and preserves GET.
  return NextResponse.redirect(target.destinationUrl, 307);
}
