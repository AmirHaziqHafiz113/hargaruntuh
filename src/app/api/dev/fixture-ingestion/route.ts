import { NextResponse, type NextRequest } from "next/server";

import { createLocalFixtureAdapter } from "@/ingestion/adapters/local-fixture-adapter";
import {
  FIXTURE_SCENARIOS,
  isFixtureScenario,
} from "@/ingestion/fixtures/scenarios";
import { runIngestion } from "@/ingestion";

/**
 * DEVELOPMENT-ONLY endpoint that runs a local fixture scenario through the real
 * ingestion engine.
 *
 * Everything goes fixture -> adapter -> runIngestion() -> repository ->
 * Supabase. This route never writes to the database itself, and in particular
 * never updates a price directly: a price change is expressed as fixture data
 * and travels the same path a real marketplace update would.
 *
 *   POST /api/dev/fixture-ingestion                        -> baseline
 *   POST /api/dev/fixture-ingestion?scenario=price-change  -> six moved prices
 *   POST /api/dev/fixture-ingestion?scenario=deal-expiry   -> five prices restored
 *
 * It also does NOT clean up. Fixture rows are left in the database on purpose,
 * so runs can be inspected afterwards.
 */
export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  // Absent scenario stays `baseline`, so the original URL keeps working.
  const requested = request.nextUrl.searchParams.get("scenario") ?? "baseline";

  if (!isFixtureScenario(requested)) {
    return NextResponse.json(
      {
        error: "unknown_scenario",
        message: `Unknown fixture scenario "${requested}"`,
        allowed: FIXTURE_SCENARIOS,
      },
      { status: 400 }
    );
  }

  // `runIngestion` never throws and returns a summary that carries no secrets
  // and no raw payloads, so it is safe to hand back verbatim.
  const result = await runIngestion(createLocalFixtureAdapter(requested));

  const status =
    result.status === "succeeded"
      ? 200
      : result.status === "cancelled"
        ? 409
        : 500;

  return NextResponse.json({ scenario: requested, ...result }, { status });
}
