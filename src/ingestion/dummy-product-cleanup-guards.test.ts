import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * G (cleanup task section 3/7): "fixture/dev ingestion cannot seed
 * production automatically." Two independent guards are exercised here:
 *
 *   1. The registry-level guard (src/ingestion/registry.ts) is ALREADY
 *      fully covered by registry.test.ts — `getSourceRunnability`/
 *      `getSourceSchedulingCapability` both refuse `local-fixture` in
 *      production with reason "development_only", and it is never
 *      `schedulingAllowed`. Not duplicated here.
 *
 *   2. The two `/api/dev/*` routes that can write product/listing rows
 *      (fixture-ingestion, test-ingestion) each have their OWN independent
 *      `NODE_ENV !== "development" -> 404` guard at the route-handler
 *      level, in addition to the registry guard above (defense in depth —
 *      test-ingestion in particular never goes through the registry at
 *      all). This file proves BOTH routes actually return 404 in a
 *      production-shaped environment, and touch supabaseAdmin/the
 *      ingestion engine zero times when they do.
 */

const { fromSpy, runIngestion } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  runIngestion: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/ingestion", () => ({ runIngestion }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.clearAllMocks();
});

describe("dev product-seeding routes refuse to run outside development (task section 3/7, letter G)", () => {
  it("POST /api/dev/fixture-ingestion returns 404 in production and never calls the ingestion engine", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const { POST } = await import("@/app/api/dev/fixture-ingestion/route");
    const response = await POST({ nextUrl: { searchParams: new URLSearchParams() } } as never);

    expect(response.status).toBe(404);
    expect(runIngestion).not.toHaveBeenCalled();
  });

  it("POST /api/dev/test-ingestion returns 404 in production and never touches the database", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const { POST } = await import("@/app/api/dev/test-ingestion/route");
    const response = await POST();

    expect(response.status).toBe(404);
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
