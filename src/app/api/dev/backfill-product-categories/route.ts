import { NextResponse } from "next/server";

import { backfillProductCategories } from "@/ingestion/category-backfill";

/**
 * DEVELOPMENT-ONLY endpoint for the one-time product-category reconciliation
 * (production category-assignment investigation — see this task's own final
 * report). Defaults to a dry run; apply mode requires an explicit
 * `?apply=true` query param — never the default, so a bare POST can never
 * accidentally write.
 *
 * The route writes nothing itself — everything goes through
 * backfillProductCategories() -> src/ingestion/repository.ts's own
 * loadCategoryIds() -> Supabase, the exact same primitives every other
 * ingestion path already uses.
 *
 * DO NOT point this at a production database in this task — see the final
 * report for the exact dry-run/apply commands to run later, deliberately
 * not executed here.
 */
export async function POST(request: Request) {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const apply = new URL(request.url).searchParams.get("apply") === "true";

  const result = await backfillProductCategories({ dryRun: !apply });

  return NextResponse.json(result, { status: 200 });
}
