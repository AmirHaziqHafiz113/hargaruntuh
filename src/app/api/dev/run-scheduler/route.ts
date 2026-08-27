import { NextResponse } from "next/server";

import { formatSchedulerSummaryLine } from "@/operations/scheduler/log-summary";
import { runDueSources } from "@/operations/scheduler/run-due-sources";

/**
 * DEVELOPMENT-ONLY endpoint for exercising the scheduler service ahead of a
 * real Cloudflare Cron Trigger existing.
 *
 * Calls the SAME service a future Cloudflare scheduled handler would call
 * (src/operations/scheduler/run-due-sources.ts) — no separate logic, no
 * source-specific override, and no source id accepted from the request at
 * all (POST takes no body). Every source this finds is resolved entirely
 * server-side from `data_sources`.
 *
 * Because every existing source has `schedule_enabled = false` by default
 * (supabase/migrations/0010_source_scheduling.sql), and 'local-fixture' is
 * never enabled by that migration, calling this route today is expected to
 * find zero due sources until a source is explicitly configured for
 * scheduling — see the module doc on run-due-sources.ts.
 */
export async function POST() {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  const result = await runDueSources();

  if (result.status === "error") {
    return NextResponse.json({ status: "error" }, { status: 500 });
  }

  console.log(formatSchedulerSummaryLine(result.summary));

  return NextResponse.json({ status: "ok", summary: result.summary });
}
