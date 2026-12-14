import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  requireAdmin: vi.fn(),
  runRegisteredSource: vi.fn(),
  meterSeenByRun: { armed: false, count: -1 },
}));

vi.mock("next/cache", () => ({ revalidatePath: h.revalidatePath }));
vi.mock("@/lib/auth/admin", () => ({ requireAdmin: h.requireAdmin }));
vi.mock("@/operations/imports/run-source", () => ({ runRegisteredSource: h.runRegisteredSource }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { getRequestMeter } from "@/lib/observability/request-meter";
import { IDLE_IMPORT_OPERATION_STATE } from "@/lib/admin/imports/types";

import { runSourceNowAction } from "./actions";

const SOURCE_ID = "00000000-0000-4000-8000-0000000000aa";
const OK_RESULT = { status: "ok", sourceId: SOURCE_ID, sourceSlug: "x", sourceName: "X", importRunId: "run-1", importStatus: "succeeded", received: 1, processed: 1, created: 1, updated: 0, rejected: 0, errorCount: 0, dealEvaluation: { status: "skipped" }, moreChunksRemain: false };

beforeEach(() => {
  vi.clearAllMocks();
  h.requireAdmin.mockResolvedValue({ userId: "u", email: "a@b.c", role: "super_admin" });
});

describe("runSourceNowAction on Cloudflare Workers Free", () => {
  it("runs the whole action (including requireAdmin) inside a metered scope", async () => {
    h.requireAdmin.mockImplementation(async () => {
      expect(getRequestMeter()).not.toBeNull();

      return { userId: "u", email: "a@b.c", role: "super_admin" };
    });
    h.runRegisteredSource.mockImplementation(async () => {
      h.meterSeenByRun.armed = getRequestMeter()?.armed ?? false;

      return OK_RESULT;
    });

    await runSourceNowAction(SOURCE_ID, IDLE_IMPORT_OPERATION_STATE, new FormData());

    expect(h.meterSeenByRun.armed).toBe(false);
  });

  it("an ordinary (unarmed) source revalidates the admin and public pages exactly as before", async () => {
    h.runRegisteredSource.mockResolvedValue(OK_RESULT);

    const state = await runSourceNowAction(SOURCE_ID, IDLE_IMPORT_OPERATION_STATE, new FormData());

    expect(state).toMatchObject({ status: "ok", importRunId: "run-1" });
    expect(h.revalidatePath).toHaveBeenCalledWith("/admin/sources");
    expect(h.revalidatePath).toHaveBeenCalledWith("/deals");
  });

  it("a run that armed the envelope (the Apify Shopee source) SKIPS in-action revalidation: it would re-render the admin page inside the same invocation and spend ~18 external requests", async () => {
    h.runRegisteredSource.mockImplementation(async () => {
      getRequestMeter()?.arm();

      return OK_RESULT;
    });

    const state = await runSourceNowAction(SOURCE_ID, IDLE_IMPORT_OPERATION_STATE, new FormData());

    expect(state).toMatchObject({ status: "ok", importRunId: "run-1" });
    expect(h.revalidatePath).not.toHaveBeenCalled();
  });

  it("an invalid source id is rejected without touching the run path", async () => {
    const state = await runSourceNowAction("not-a-uuid", IDLE_IMPORT_OPERATION_STATE, new FormData());

    expect(state.status).toBe("error");
    expect(h.runRegisteredSource).not.toHaveBeenCalled();
  });
});
