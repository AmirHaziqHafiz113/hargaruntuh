import { NextResponse, type NextRequest } from "next/server";

import { DEFAULT_VARIANT_ID } from "@/ingestion";
import { getPriceAnalytics } from "@/pricing";

/**
 * DEVELOPMENT-ONLY endpoint exposing the price analytics module.
 *
 *   GET /api/dev/price-analytics?marketplace=shopee&externalProductId=fixture-monitor-002
 *   GET /api/dev/price-analytics?marketplace=shopee&externalProductId=fixture-monitor-002&variant=black
 *
 * Read-only: this route and everything it calls only ever SELECTs.
 */
export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const params = request.nextUrl.searchParams;
  const marketplace = params.get("marketplace")?.trim() ?? "";
  const externalProductId = params.get("externalProductId")?.trim() ?? "";
  const variant = params.get("variant")?.trim() || DEFAULT_VARIANT_ID;

  if (marketplace.length === 0 || externalProductId.length === 0) {
    return NextResponse.json(
      {
        error: "invalid_request",
        message:
          'Query parameters "marketplace" and "externalProductId" are required.',
      },
      { status: 400 }
    );
  }

  try {
    const analytics = await getPriceAnalytics({
      marketplaceSlug: marketplace,
      externalProductId,
      externalVariantId: variant,
    });

    if (analytics === null) {
      return NextResponse.json(
        {
          error: "listing_not_found",
          message:
            "No listing matches the given marketplace, externalProductId and variant.",
        },
        { status: 404 }
      );
    }

    return NextResponse.json(analytics, { status: 200 });
  } catch {
    // No internals leaked: not the raw Supabase error, not env config.
    return NextResponse.json(
      {
        error: "analytics_failed",
        message: "Price analytics could not be computed for this listing.",
      },
      { status: 500 }
    );
  }
}
