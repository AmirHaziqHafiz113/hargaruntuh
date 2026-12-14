import { beforeEach, describe, expect, it, vi } from "vitest";

const { loadApifyUsageEventsSince } = vi.hoisted(() => ({ loadApifyUsageEventsSince: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock("@/lib/observability/usage-events", async () => {
  const actual = await vi.importActual<typeof import("@/lib/observability/usage-events")>("@/lib/observability/usage-events");

  return { ...actual, loadApifyUsageEventsSince };
});

import { loadApifySection } from "./freshness-queries";

const NOW = new Date("2026-10-15T12:00:00.000Z");

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("loadApifySection (Admin → Monitoring → Product Freshness)", () => {
  it("reports calls this month, estimated spend, the $4.50 default budget and what remains", async () => {
    loadApifyUsageEventsSince.mockResolvedValue({
      status: "ok",
      value: [
        { status: "ok", event_count: 1, occurred_at: "2026-10-02T00:00:00.000Z", metadata: { estimatedCostUsd: 0.15 } },
        { status: "ok", event_count: 1, occurred_at: "2026-10-03T00:00:00.000Z", metadata: { estimatedCostUsd: 0.15 } },
      ],
    });

    expect(await loadApifySection(NOW)).toEqual({ status: "ok", callsThisMonth: 2, spentUsd: 0.3, budgetUsd: 4.5, remainingUsd: 4.2, blocked: false });
    expect(loadApifyUsageEventsSince).toHaveBeenCalledWith("2026-10-01T00:00:00.000Z");
  });

  it("flags blocked once the next run would exceed the budget", async () => {
    loadApifyUsageEventsSince.mockResolvedValue({ status: "ok", value: [{ status: "ok", event_count: 1, occurred_at: "2026-10-02T00:00:00.000Z", metadata: { estimatedCostUsd: 4.4 } }] });

    expect(await loadApifySection(NOW)).toMatchObject({ status: "ok", spentUsd: 4.4, remainingUsd: 0.1, blocked: true });
  });

  it("is unavailable (matching the guard's fail-closed condition) when the ledger can't be read or the settings are invalid", async () => {
    loadApifyUsageEventsSince.mockResolvedValue({ status: "unavailable" });
    expect(await loadApifySection(NOW)).toEqual({ status: "unavailable" });

    loadApifyUsageEventsSince.mockResolvedValue({ status: "ok", value: [] });
    vi.stubEnv("APIFY_MONTHLY_BUDGET_USD", "garbage");
    expect(await loadApifySection(NOW)).toEqual({ status: "unavailable" });
  });
});
