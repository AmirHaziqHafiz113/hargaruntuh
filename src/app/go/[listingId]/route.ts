import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { recordAffiliateClick } from "@/lib/go/record-click";
import { resolveRedirectTarget } from "@/lib/go/resolve-listing";
import { extractRefererHostname, sanitizeAnalyticsToken } from "@/lib/go/sanitize";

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
 * marketplace URL, recording one `affiliate_clicks` row on the way.
 *
 * The redirect destination comes EXCLUSIVELY from the trusted `listings` row
 * resolved by resolveRedirectTarget() (which itself only ever reads through
 * `supabaseAdmin`) — never from a query parameter, form input, header, or
 * referrer. This route does not implement a generic open redirect.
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

  // Awaited, not fire-and-forget: recordAffiliateClick() never throws (a
  // failure only logs), but a serverless/edge runtime can suspend or tear
  // down the function the instant the response is sent, which would race an
  // un-awaited insert. This still cannot block the redirect below — only a
  // failed LISTING/destination lookup does that.
  await recordAffiliateClick({
    listingId: target.listingId,
    marketplaceId: target.marketplaceId,
    dealId: target.dealId,
    placement: sanitizeAnalyticsToken(searchParams.get("placement")),
    campaign: sanitizeAnalyticsToken(searchParams.get("campaign")),
    referrer: extractRefererHostname(request.headers.get("referer")),
  });

  // Temporary, not permanent: the destination is live marketplace/affiliate
  // data that can change later (a real affiliate_url replacing product_url,
  // a marketplace URL migration) — a 307 keeps this mapping from being
  // cached as permanent by clients or intermediaries, and preserves GET.
  return NextResponse.redirect(target.destinationUrl, 307);
}
