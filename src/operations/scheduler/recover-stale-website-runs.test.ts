import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, recordOperationalEventMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));

import { recoverStaleWebsiteRuns } from "./recover-stale-website-runs";

const NOW = new Date("2026-02-01T12:00:00.000Z");
const STALE_STARTED_AT = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(); // 1 hour ago
const FRESH_STARTED_AT = new Date(NOW.getTime() - 5 * 60 * 1000).toISOString(); // 5 minutes ago

function mockQueryResult(rows: unknown[] | null, error: { message: string } | null = null) {
  const terminal = { data: rows, error };
  const chain: Record<string, unknown> = {};
  const methods = ["select", "eq", "order", "limit"];

  for (const method of methods) {
    chain[method] = vi.fn(() => chain);
  }

  chain.then = (...args: Parameters<PromiseLike<typeof terminal>["then"]>) => Promise.resolve(terminal).then(...args);

  fromSpy.mockReturnValue(chain);

  return chain;
}

function mockUpdateResult(matched: boolean) {
  const terminal = { data: matched ? [{ id: "run-1" }] : [], error: null };
  const select = vi.fn(() => Promise.resolve(terminal));
  const is = vi.fn(() => ({ select }));
  const eqHeartbeat = vi.fn(() => ({ select }));
  const eqStatus = vi.fn(() => ({ eq: eqHeartbeat, is }));
  const eqId = vi.fn(() => ({ eq: eqStatus }));
  const update = vi.fn(() => ({ eq: eqId }));

  return { update, eqId, eqStatus };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recoverStaleWebsiteRuns — automatic self-healing (production incident fix)", () => {
  it("returns ok with zero recovered when nothing is running", async () => {
    mockQueryResult([]);

    const result = await recoverStaleWebsiteRuns(NOW);

    expect(result).toEqual({ status: "ok", summary: { checked: 0, recovered: 0 } });
  });

  it("scopes the query to status = running and source_type = web-crawl", async () => {
    const chain = mockQueryResult([]);

    await recoverStaleWebsiteRuns(NOW);

    expect(chain.eq).toHaveBeenCalledWith("status", "running");
    expect(chain.eq).toHaveBeenCalledWith("data_source.source_type", "web-crawl");
  });

  it("recovers a stale running web-crawl import to queued, and records a source_recovered event", async () => {
    const updateChain = mockUpdateResult(true);
    let callCount = 0;

    fromSpy.mockImplementation(() => {
      callCount += 1;

      if (callCount === 1) {
        const terminal = {
          data: [{ id: "run-1", data_source_id: "source-1", started_at: STALE_STARTED_AT, heartbeat_at: STALE_STARTED_AT }],
          error: null,
        };
        const chain: Record<string, unknown> = {};
        const methods = ["select", "eq", "order", "limit"];

        for (const method of methods) {
          chain[method] = vi.fn(() => chain);
        }

        chain.then = (...args: Parameters<PromiseLike<typeof terminal>["then"]>) => Promise.resolve(terminal).then(...args);

        return chain;
      }

      return { update: updateChain.update };
    });

    const result = await recoverStaleWebsiteRuns(NOW);

    expect(result).toEqual({ status: "ok", summary: { checked: 1, recovered: 1 } });
    expect(updateChain.update).toHaveBeenCalledWith(expect.objectContaining({ status: "queued", completed_at: null }));
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "source_recovered", sourceId: "source-1", importRunId: "run-1" })
    );
  });

  it("does not touch a running web-crawl import whose heartbeat is still fresh", async () => {
    let callCount = 0;
    const updateSpy = vi.fn();

    fromSpy.mockImplementation(() => {
      callCount += 1;

      if (callCount === 1) {
        const terminal = {
          data: [{ id: "run-1", data_source_id: "source-1", started_at: FRESH_STARTED_AT, heartbeat_at: FRESH_STARTED_AT }],
          error: null,
        };
        const chain: Record<string, unknown> = {};

        for (const method of ["select", "eq", "order", "limit"]) {
          chain[method] = vi.fn(() => chain);
        }

        chain.then = (...args: Parameters<PromiseLike<typeof terminal>["then"]>) => Promise.resolve(terminal).then(...args);

        return chain;
      }

      return { update: updateSpy };
    });

    const result = await recoverStaleWebsiteRuns(NOW);

    expect(result).toEqual({ status: "ok", summary: { checked: 1, recovered: 0 } });
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("returns status error when the candidate query itself fails, without throwing", async () => {
    mockQueryResult(null, { message: "db unavailable" });

    const result = await recoverStaleWebsiteRuns(NOW);

    expect(result).toEqual({ status: "error" });
  });
});
