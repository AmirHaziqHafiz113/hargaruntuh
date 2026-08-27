import { NextResponse, type NextRequest } from "next/server";

import { createImportRun, finishImportRun, recordHeartbeatAndCheckCancellation } from "@/ingestion/repository";
import type { ImportRunCounters, ImportRunStatus } from "@/ingestion/types";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { OVERLAP_INDEX_NAME } from "@/operations/imports/overlap";

import { actionRequiresRunId, isHarnessAction, type HarnessAction } from "./allowlist";

/**
 * DEVELOPMENT-ONLY integration harness for the import-control feature
 * (heartbeat, cooperative cancellation, stale-run recovery, final-state
 * race protection — migrations 0007/0008).
 *
 * This exists to exercise the REAL repository/control functions
 * (createImportRun, finishImportRun, recordHeartbeatAndCheckCancellation)
 * against a disposable synthetic import run, so the admin UI's Request
 * Cancel / Recover Stuck Run actions can be proven end-to-end against the
 * real database WITHOUT ever running local-fixture (which would move real
 * listing prices and deals).
 *
 * It touches ONLY `data_sources` (one dedicated, obviously-synthetic row)
 * and `import_runs` (rows owned by that row). It never calls
 * runIngestion(), runRegisteredSource(), or evaluateDeals(), never writes
 * to `import_errors`/`price_history`/`listings`/`products`/`merchants`/
 * `affiliate_clicks`, and never implements its own cancellation/recovery
 * logic — those must be exercised through the real admin Server Actions,
 * not re-implemented here (see the "worker-finish-*" actions below, which
 * exist specifically to play the WORKER's side of that interaction).
 */

const HARNESS_SOURCE_SLUG = "import-control-harness";
const HARNESS_SOURCE_NAME = "HargaRuntuh Import Control Harness (DEV TEST DATA)";
/** Comfortably past src/operations/imports/stale.ts's 30-minute threshold. */
const STALE_AGE_MINUTES = 31;

const ZERO_COUNTERS: ImportRunCounters = {
  itemsReceived: 0,
  itemsProcessed: 0,
  itemsCreated: 0,
  itemsUpdated: 0,
  itemsRejected: 0,
  errorCount: 0,
};

/** Carries an intended HTTP status + safe reason code out of an action handler, without ever leaking a raw Postgres/Supabase error. */
class HarnessActionError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly reason: string
  ) {
    super(reason);
  }
}

function fail(operation: string, error: unknown): never {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message?: unknown }).message)
      : String(error);

  throw new Error(`${operation}: ${message}`);
}

/**
 * True only for the exact unique-violation shape migration 0007's partial
 * index produces — reuses the SAME constant src/operations/imports/overlap.ts
 * checks against runIngestion()'s result, rather than a second copy of the
 * magic string. createImportRun() here throws a plain Error on conflict
 * (it is called directly, not through runIngestion()), so this checks the
 * thrown message instead of a typed IngestionResult.
 */
function isOverlapViolation(error: unknown): boolean {
  return error instanceof Error && error.message.includes(`"${OVERLAP_INDEX_NAME}"`);
}

// -----------------------------------------------------------------------------
// Harness source
// -----------------------------------------------------------------------------

interface HarnessSourceRow {
  id: string;
  slug: string;
}

async function findHarnessSource(): Promise<HarnessSourceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("id, slug")
    .eq("slug", HARNESS_SOURCE_SLUG)
    .maybeSingle();

  if (error) {
    fail("harness source lookup failed", error);
  }

  return (data as HarnessSourceRow | null) ?? null;
}

/**
 * Creates the dedicated harness source on first use. `is_active: true` is
 * required so /admin/sources' precondition check reaches the REGISTRY
 * check (and correctly reports "Tiada adapter berdaftar") rather than
 * stopping earlier at "inactive". `marketplace_id: null` — never attached
 * to a marketplace. Never touches `local-fixture` or any other row.
 */
async function ensureHarnessSource(): Promise<HarnessSourceRow> {
  const existing = await findHarnessSource();

  if (existing) {
    return existing;
  }

  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .insert({
      marketplace_id: null,
      name: HARNESS_SOURCE_NAME,
      slug: HARNESS_SOURCE_SLUG,
      source_type: "harness",
      is_active: true,
      configuration: {},
    })
    .select("id, slug")
    .single();

  if (!error && data) {
    return data as HarnessSourceRow;
  }

  // A concurrent call may have inserted it first (unique slug) — re-read
  // the winner rather than failing outright.
  const winner = await findHarnessSource();

  if (winner) {
    return winner;
  }

  fail("harness source creation failed", error ?? "no row returned");
}

async function findInFlightHarnessRunId(sourceId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from("import_runs")
    .select("id")
    .eq("data_source_id", sourceId)
    .in("status", ["queued", "running"] satisfies ImportRunStatus[])
    .limit(1)
    .maybeSingle();

  if (error) {
    fail("in-flight harness run check failed", error);
  }

  return (data as { id: string } | null)?.id ?? null;
}

// -----------------------------------------------------------------------------
// Run snapshot (safe fields only — never `configuration`)
// -----------------------------------------------------------------------------

interface HarnessRunSnapshot {
  id: string;
  sourceSlug: string | null;
  status: ImportRunStatus;
  startedAt: string;
  completedAt: string | null;
  heartbeatAt: string | null;
  cancellationRequestedAt: string | null;
  itemsReceived: number;
  itemsProcessed: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsRejected: number;
  errorCount: number;
}

async function readRunSnapshot(runId: string): Promise<HarnessRunSnapshot | null> {
  const { data, error } = await supabaseAdmin
    .from("import_runs")
    .select(
      `
        id,
        status,
        started_at,
        completed_at,
        heartbeat_at,
        cancellation_requested_at,
        items_received,
        items_processed,
        items_created,
        items_updated,
        items_rejected,
        error_count,
        data_source:data_sources ( slug )
      `
    )
    .eq("id", runId)
    .maybeSingle();

  if (error) {
    fail("run snapshot read failed", error);
  }

  if (!data) {
    return null;
  }

  const row = data as unknown as {
    id: string;
    status: ImportRunStatus;
    started_at: string;
    completed_at: string | null;
    heartbeat_at: string | null;
    cancellation_requested_at: string | null;
    items_received: number;
    items_processed: number;
    items_created: number;
    items_updated: number;
    items_rejected: number;
    error_count: number;
    data_source: { slug: string } | null;
  };

  return {
    id: row.id,
    sourceSlug: row.data_source?.slug ?? null,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    heartbeatAt: row.heartbeat_at,
    cancellationRequestedAt: row.cancellation_requested_at,
    itemsReceived: row.items_received,
    itemsProcessed: row.items_processed,
    itemsCreated: row.items_created,
    itemsUpdated: row.items_updated,
    itemsRejected: row.items_rejected,
    errorCount: row.error_count,
  };
}

/**
 * Ownership guard for every run-scoped action: refuses to operate on a
 * runId that does not belong to the harness source. This is stricter than
 * the task's own minimum ask, but keeps a dev-only route from ever being
 * usable as a generic "call finishImportRun on any run" backdoor, even in
 * development — heartbeat/worker-finish/inspect can only ever touch a run
 * this same harness created.
 */
async function requireHarnessRun(runId: string): Promise<HarnessRunSnapshot> {
  const snapshot = await readRunSnapshot(runId);

  if (!snapshot) {
    throw new HarnessActionError(404, "run_not_found");
  }

  if (snapshot.sourceSlug !== HARNESS_SOURCE_SLUG) {
    throw new HarnessActionError(403, "not_a_harness_run");
  }

  return snapshot;
}

// -----------------------------------------------------------------------------
// Actions
// -----------------------------------------------------------------------------

interface ActionResponse {
  httpStatus: number;
  body: Record<string, unknown>;
}

/**
 * Creates a synthetic `running` run via the REAL createImportRun() — so
 * `heartbeat_at = now()` is exercised exactly as a genuine ingestion run
 * would set it. Guarded by the same friendly pre-check
 * src/operations/imports/run-source.ts uses, backed by the same
 * migration-0007 unique index as the real thing (see isOverlapViolation).
 */
async function actionSetupFresh(): Promise<ActionResponse> {
  const source = await ensureHarnessSource();
  const inFlightId = await findInFlightHarnessRunId(source.id);

  if (inFlightId !== null) {
    return {
      httpStatus: 409,
      body: { ok: false, reason: "already_in_flight", runId: inFlightId },
    };
  }

  let runId: string;

  try {
    runId = await createImportRun(source.id);
  } catch (error) {
    if (isOverlapViolation(error)) {
      return { httpStatus: 409, body: { ok: false, reason: "overlap_guard_rejected" } };
    }

    throw error;
  }

  const snapshot = await readRunSnapshot(runId);

  return {
    httpStatus: 200,
    body: {
      ok: true,
      runId,
      status: snapshot?.status ?? null,
      startedAt: snapshot?.startedAt ?? null,
      heartbeatAt: snapshot?.heartbeatAt ?? null,
      sourceSlug: source.slug,
    },
  };
}

/**
 * Same as setup-fresh, then — DEV-ONLY — backdates ONLY this synthetic
 * run's own `started_at`/`heartbeat_at` so it satisfies the REAL
 * isStaleImportRun() 30-minute threshold. Never touches production
 * timing logic, and the backdate is guarded by this run's own id.
 */
async function actionSetupStale(): Promise<ActionResponse> {
  const source = await ensureHarnessSource();
  const inFlightId = await findInFlightHarnessRunId(source.id);

  if (inFlightId !== null) {
    return {
      httpStatus: 409,
      body: { ok: false, reason: "already_in_flight", runId: inFlightId },
    };
  }

  let runId: string;

  try {
    runId = await createImportRun(source.id);
  } catch (error) {
    if (isOverlapViolation(error)) {
      return { httpStatus: 409, body: { ok: false, reason: "overlap_guard_rejected" } };
    }

    throw error;
  }

  const staleIso = new Date(Date.now() - STALE_AGE_MINUTES * 60 * 1000).toISOString();

  const { error: backdateError } = await supabaseAdmin
    .from("import_runs")
    .update({ started_at: staleIso, heartbeat_at: staleIso })
    .eq("id", runId)
    .eq("data_source_id", source.id);

  if (backdateError) {
    fail("stale backdate failed", backdateError);
  }

  const snapshot = await readRunSnapshot(runId);

  return {
    httpStatus: 200,
    body: {
      ok: true,
      runId,
      status: snapshot?.status ?? null,
      startedAt: snapshot?.startedAt ?? null,
      heartbeatAt: snapshot?.heartbeatAt ?? null,
      ageMinutes: STALE_AGE_MINUTES,
      sourceSlug: source.slug,
    },
  };
}

/** Calls the REAL recordHeartbeatAndCheckCancellation() — never reimplemented. */
async function actionHeartbeat(runId: string): Promise<ActionResponse> {
  await requireHarnessRun(runId);

  const control = await recordHeartbeatAndCheckCancellation(runId);

  return { httpStatus: 200, body: { ok: true, ...control } };
}

/**
 * Calls the REAL finishImportRun(), attempting the given terminal status
 * with harmless zero counters. `transitionSucceeded` is finishImportRun's
 * own conditional-write result; `persistedStatus` is an independent
 * readback proving what is ACTUALLY in the database regardless of what was
 * attempted — this pairing is what proves final-state race protection.
 */
async function actionWorkerFinish(
  runId: string,
  targetStatus: Extract<ImportRunStatus, "succeeded" | "cancelled">
): Promise<ActionResponse> {
  await requireHarnessRun(runId);

  const transitionSucceeded = await finishImportRun(runId, targetStatus, ZERO_COUNTERS);
  const after = await readRunSnapshot(runId);

  return {
    httpStatus: 200,
    body: {
      ok: true,
      attemptedStatus: targetStatus,
      transitionSucceeded,
      persistedStatus: after?.status ?? null,
    },
  };
}

async function actionInspect(runId: string): Promise<ActionResponse> {
  const snapshot = await requireHarnessRun(runId);

  return { httpStatus: 200, body: { ok: true, ...snapshot } };
}

/**
 * Resolve source WHERE slug = exact harness slug -> delete import_runs
 * WHERE data_source_id = resolved id -> delete data_source WHERE id =
 * resolved id AND slug = exact harness slug. `import_runs.data_source_id`
 * is ON DELETE RESTRICT (migration 0002), so runs must be deleted first —
 * deleting the source before its runs would fail outright, not silently
 * cascade. A missing harness source is a safe no-op, never an error.
 */
async function actionCleanup(): Promise<ActionResponse> {
  const source = await findHarnessSource();

  if (!source) {
    return {
      httpStatus: 200,
      body: { ok: true, removedRuns: 0, removedSource: false, reason: "harness source did not exist" },
    };
  }

  if (source.slug !== HARNESS_SOURCE_SLUG) {
    // Unreachable given the exact-slug lookup above — kept as a defensive,
    // never-trust-it-blindly guard immediately before any delete.
    throw new HarnessActionError(500, "resolved_source_identity_mismatch");
  }

  const { error: deleteRunsError, count } = await supabaseAdmin
    .from("import_runs")
    .delete({ count: "exact" })
    .eq("data_source_id", source.id);

  if (deleteRunsError) {
    fail("harness run cleanup failed", deleteRunsError);
  }

  const { error: deleteSourceError } = await supabaseAdmin
    .from("data_sources")
    .delete()
    .eq("id", source.id)
    .eq("slug", HARNESS_SOURCE_SLUG);

  if (deleteSourceError) {
    fail("harness source cleanup failed", deleteSourceError);
  }

  return { httpStatus: 200, body: { ok: true, removedRuns: count ?? 0, removedSource: true } };
}

// -----------------------------------------------------------------------------
// Route
// -----------------------------------------------------------------------------

export async function POST(request: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    return new NextResponse("Not Found", { status: 404 });
  }

  let payload: unknown;

  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, reason: "invalid_json" }, { status: 400 });
  }

  if (typeof payload !== "object" || payload === null) {
    return NextResponse.json({ ok: false, reason: "invalid_body" }, { status: 400 });
  }

  const { action, runId } = payload as { action?: unknown; runId?: unknown };

  if (!isHarnessAction(action)) {
    return NextResponse.json({ ok: false, reason: "unknown_action" }, { status: 400 });
  }

  if (actionRequiresRunId(action) && !isValidUuid(typeof runId === "string" ? runId : "")) {
    return NextResponse.json({ ok: false, reason: "invalid_run_id" }, { status: 400 });
  }

  try {
    const result = await runAction(action, typeof runId === "string" ? runId : undefined);

    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (error) {
    if (error instanceof HarnessActionError) {
      return NextResponse.json({ ok: false, reason: error.reason }, { status: error.httpStatus });
    }

    console.error(`[import-control-harness] action "${action}" failed:`, error);

    return NextResponse.json({ ok: false, reason: "internal_error" }, { status: 500 });
  }
}

async function runAction(action: HarnessAction, runId: string | undefined): Promise<ActionResponse> {
  switch (action) {
    case "setup-fresh":
      return actionSetupFresh();
    case "setup-stale":
      return actionSetupStale();
    case "heartbeat":
      return actionHeartbeat(runId as string);
    case "worker-finish-success":
      return actionWorkerFinish(runId as string, "succeeded");
    case "worker-finish-cancelled":
      return actionWorkerFinish(runId as string, "cancelled");
    case "inspect":
      return actionInspect(runId as string);
    case "cleanup":
      return actionCleanup();
  }
}
