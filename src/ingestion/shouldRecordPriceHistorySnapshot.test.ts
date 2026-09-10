import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { shouldRecordPriceHistorySnapshot } from "./repository";

function mockLastObservation(result: { data: unknown; error: unknown }) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "price_history") {
      return {
        select: () => ({
          eq: () => ({
            order: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: () => Promise.resolve(result),
                }),
              }),
            }),
          }),
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("shouldRecordPriceHistorySnapshot — cleanup task section 5 (weekly-snapshot price-history policy)", () => {
  it("H: a genuine price change is always recorded immediately — never even queries price_history", async () => {
    const result = await shouldRecordPriceHistorySnapshot("listing-1", true);

    expect(result).toBe(true);
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("F: an unchanged price with a recent last observation (within 7 days) is NOT recorded again — no daily/repeated noise", async () => {
    const now = new Date("2026-09-10T12:00:00.000Z");

    mockLastObservation({ data: { observed_at: "2026-09-08T12:00:00.000Z" }, error: null }); // 2 days ago

    const result = await shouldRecordPriceHistorySnapshot("listing-1", false, now);

    expect(result).toBe(false);
  });

  it("G: an unchanged price with the last observation exactly 7 days old IS recorded (the routine weekly snapshot)", async () => {
    const now = new Date("2026-09-10T12:00:00.000Z");

    mockLastObservation({ data: { observed_at: "2026-09-03T12:00:00.000Z" }, error: null }); // exactly 7 days ago

    const result = await shouldRecordPriceHistorySnapshot("listing-1", false, now);

    expect(result).toBe(true);
  });

  it("an unchanged price with the last observation more than 7 days old is recorded", async () => {
    const now = new Date("2026-09-10T12:00:00.000Z");

    mockLastObservation({ data: { observed_at: "2026-08-01T12:00:00.000Z" }, error: null });

    const result = await shouldRecordPriceHistorySnapshot("listing-1", false, now);

    expect(result).toBe(true);
  });

  it("an unchanged price with no prior observation at all is recorded (safe default, never silently establishes zero history)", async () => {
    mockLastObservation({ data: null, error: null });

    const result = await shouldRecordPriceHistorySnapshot("listing-1", false);

    expect(result).toBe(true);
  });

  it("fails closed (does not record) when the lookup itself errors — never risks a duplicate/inconsistent write over a routine snapshot", async () => {
    mockLastObservation({ data: null, error: { message: "db down" } });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await shouldRecordPriceHistorySnapshot("listing-1", false);

    expect(result).toBe(false);

    consoleErrorSpy.mockRestore();
  });
});
