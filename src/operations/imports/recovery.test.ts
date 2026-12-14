import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, recordOperationalEventMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));

import { loadRunControlSnapshot, recoverStuckRun, type RunControlSnapshot } from "./recovery";

const STALE_STARTED_AT = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1 hour ago — well past the 30-minute threshold

function baseSnapshot(overrides: Partial<RunControlSnapshot> = {}): RunControlSnapshot {
  return {
    status: "running",
    startedAt: STALE_STARTED_AT,
    heartbeatAt: STALE_STARTED_AT,
    cancellationRequestedAt: null,
    dataSourceId: "source-1",
    sourceType: "web-crawl",
    ...overrides,
  };
}

/** Mirrors the real chain: update().eq("id").eq("status").(eq("heartbeat_at")|is("heartbeat_at")).select(). */
function mockUpdateChain(matchedRows: Array<{ id: string }>) {
  const terminal = { select: () => Promise.resolve({ data: matchedRows, error: null }) };
  const eqHeartbeat = vi.fn(() => terminal);
  const isHeartbeat = vi.fn(() => terminal);
  const eqStatus = vi.fn(() => ({ eq: eqHeartbeat, is: isHeartbeat }));
  const eqId = vi.fn(() => ({ eq: eqStatus }));
  const update = vi.fn((_payload: Record<string, unknown>) => ({ eq: eqId }));

  fromSpy.mockReturnValue({ update });

  return { update, eqId, eqStatus, eqHeartbeat, isHeartbeat };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recoverStuckRun — resumable web-crawl vs. cancel-everything-else (task item 7)", () => {
  it("returns a stale RUNNING web-crawl import to 'queued' — never 'cancelled' — preserving its progress", async () => {
    const { update } = mockUpdateChain([{ id: "run-1" }]);

    const outcome = await recoverStuckRun("run-1", baseSnapshot());

    expect(outcome).toBe("resumed");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "queued", completed_at: null }));
    expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
  });

  it("never rewrites metadata when recovering a resumable web-crawl run — the cursor is left exactly as it was", async () => {
    const { update } = mockUpdateChain([{ id: "run-1" }]);

    await recoverStuckRun("run-1", baseSnapshot());

    const payload = update.mock.calls[0][0];

    expect(payload).not.toHaveProperty("metadata");
  });

  it("still cancels a stale RUNNING import from a trusted (non-web-crawl) source, exactly as before", async () => {
    const { update } = mockUpdateChain([{ id: "run-2" }]);

    const outcome = await recoverStuckRun("run-2", baseSnapshot({ sourceType: "api" }));

    expect(outcome).toBe("recovered");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
  });

  it("cancels a stale QUEUED web-crawl request rather than treating it as already-resumable", async () => {
    const { update } = mockUpdateChain([{ id: "run-3" }]);

    const outcome = await recoverStuckRun(
      "run-3",
      baseSnapshot({ status: "queued", heartbeatAt: null, startedAt: STALE_STARTED_AT })
    );

    expect(outcome).toBe("recovered");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
  });

  it("reports no_longer_stale without writing anything when the run is not actually stale", async () => {
    const fresh = baseSnapshot({ startedAt: new Date().toISOString(), heartbeatAt: new Date().toISOString() });

    const outcome = await recoverStuckRun("run-4", fresh);

    expect(outcome).toBe("no_longer_stale");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("reports no_longer_stale (not an error) when the optimistic-concurrency guard matches zero rows — a fresh heartbeat raced in", async () => {
    mockUpdateChain([]);

    const outcome = await recoverStuckRun("run-5", baseSnapshot());

    expect(outcome).toBe("no_longer_stale");
  });

  it("resolves a resumable web-crawl import's source_type through the embedded data_sources join", async () => {
    const chain = {
      maybeSingle: () =>
        Promise.resolve({
          data: {
            status: "running",
            started_at: STALE_STARTED_AT,
            heartbeat_at: STALE_STARTED_AT,
            cancellation_requested_at: null,
            data_source_id: "source-1",
            data_source: { source_type: "web-crawl" },
          },
          error: null,
        }),
    };

    fromSpy.mockReturnValue({ select: () => ({ eq: () => chain }) });

    const result = await loadRunControlSnapshot("run-1");

    expect(result).toEqual({
      status: "ok",
      run: {
        status: "running",
        startedAt: STALE_STARTED_AT,
        heartbeatAt: STALE_STARTED_AT,
        cancellationRequestedAt: null,
        dataSourceId: "source-1",
        sourceType: "web-crawl",
      },
    });
  });
});

describe("recoverStuckRun — scheduler as the recovery trigger (shopee-my automatic recovery)", () => {
  it("applies the SAME transition as the admin path (non-web-crawl -> cancelled) and records who triggered it, with age and threshold", async () => {
    const { update } = mockUpdateChain([{ id: "run-1" }]);
    const outcome = await recoverStuckRun("run-1", baseSnapshot({ sourceType: "api" }), { recoveredBy: "scheduler" });

    expect(outcome).toBe("recovered");
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "source_recovered",
        importRunId: "run-1",
        metadata: expect.objectContaining({ trigger: "scheduler", recoveredRunId: "run-1", staleThresholdMinutes: 30 }),
      })
    );
  });
});
