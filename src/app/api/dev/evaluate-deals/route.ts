import { NextResponse } from "next/server";

import { evaluateDeals } from "@/deals";

/**
 * DEVELOPMENT-ONLY endpoint that runs the real deal evaluation engine.
 *
 * The route writes nothing itself — no manual inserts, no direct status
 * changes. Everything goes through evaluateDeals() -> repository -> Supabase.
 *
 * No cleanup: evaluated deals are left in place for inspection.
 */
export async function POST() {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  // `evaluateDeals` never throws and its summary carries no secrets, so it is
  // safe to return verbatim.
  const result = await evaluateDeals();

  // A batch-level failure (listingId === null) means nothing was evaluated;
  // per-listing failures still leave a useful, successful summary.
  const failedOutright = result.errors.some((issue) => issue.listingId === null);

  return NextResponse.json(result, { status: failedOutright ? 500 : 200 });
}
