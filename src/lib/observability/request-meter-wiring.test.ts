/**
 * Regression for the production `request_meter_blind` failure.
 *
 * Production shape: the Supabase admin client is created at module load, THEN the runtime (vinext's
 * fetch-cache) replaces globalThis.fetch with a wrapper around the fetch it captured earlier. A global
 * patch installed by the Worker entry therefore never saw those requests. The meter is now injected
 * into the clients explicitly, so these tests build the clients in production order and re-patch the
 * global afterwards exactly as the runtime does.
 *
 * NOT covered here: the deployed vinext bundle (chunk evaluation order, ALS across the server-action
 * path). That needs one production verification run.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// request-meter is imported dynamically AFTER vi.resetModules() so the test and the clients share ONE
// module instance (one AsyncLocalStorage), as in the single shared chunk of the production bundle.
async function loadMeter() {
  return import("@/lib/observability/request-meter");
}

function mockProvider() {
  return {
    providerName: "mock",
    discoverProducts: vi.fn(async () => []),
    fetchProducts: vi.fn(async () => []),
    fetchProduct: vi.fn(async () => null),
  } as never;
}

const SUPABASE_URL = "https://prodshape.supabase.co";

let underlying: ReturnType<typeof vi.fn<(input?: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", SUPABASE_URL);
  vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret-not-real");
  underlying = vi.fn(async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", underlying);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** What vinext's fetch-cache does: capture the original at evaluation time, install a wrapper later. */
function installRuntimeFetchPatch(): void {
  const captured = globalThis.fetch;

  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => captured(input, init));
}

describe("production-order wiring", () => {
  it("counts Supabase requests made by a client created BEFORE the runtime patched globalThis.fetch", async () => {
    const { configuredSupabaseHost, runWithRequestMeter } = await loadMeter();
    const { supabaseAdmin } = await import("@/lib/supabase-admin"); // production order: client first…

    installRuntimeFetchPatch(); // …runtime patch afterwards

    await runWithRequestMeter(40, async (meter) => {
      await supabaseAdmin.from("data_sources").select("id").limit(1);
      await supabaseAdmin.from("admin_users").select("role").limit(1);

      expect(meter.count).toBe(2);
      expect(meter.hostsSeen.has(new URL(SUPABASE_URL).host)).toBe(true);
      expect(() => meter.assertObserving(configuredSupabaseHost())).not.toThrow();
    });

    expect(underlying).toHaveBeenCalledTimes(2);
  });

  it("run-now sequence: auth/source loads are counted, the adapter then sees a non-zero count and arms", async () => {
    const { runWithRequestMeter } = await loadMeter();
    const { supabaseAdmin } = await import("@/lib/supabase-admin");
    const { createShopeeMyAdapter } = await import("@/ingestion/adapters/shopee-my/adapter");

    installRuntimeFetchPatch();

    const adapter = createShopeeMyAdapter(mockProvider());

    await runWithRequestMeter(40, async (meter) => {
      await supabaseAdmin.from("admin_users").select("role").limit(1); // requireAdmin
      await supabaseAdmin.from("data_sources").select("id").limit(1); // source loading

      await adapter.load();

      expect(meter.count).toBeGreaterThan(0);
      expect(meter.armed).toBe(true);
    });
  });

  it("NEGATIVE MUTATION: a client that bypasses meteredFetch leaves the meter blind and load() fails closed", async () => {
    const { RequestMeterBlindError, runWithRequestMeter } = await loadMeter();
    const { createClient } = await import("@supabase/supabase-js");
    const { createShopeeMyAdapter } = await import("@/ingestion/adapters/shopee-my/adapter");
    const unmetered = createClient(SUPABASE_URL, "test-secret-not-real"); // default fetch: the old bug

    installRuntimeFetchPatch();

    const adapter = createShopeeMyAdapter(mockProvider());

    await runWithRequestMeter(40, async (meter) => {
      await unmetered.from("admin_users").select("role").limit(1);
      await unmetered.from("data_sources").select("id").limit(1);

      expect(meter.count).toBe(0);
      await expect(adapter.load()).rejects.toBeInstanceOf(RequestMeterBlindError);
      expect(meter.armed).toBe(false);
    });
  });

  it("concurrent invocations never share counts, even through the shared client", async () => {
    const { runWithRequestMeter } = await loadMeter();
    const { supabaseAdmin } = await import("@/lib/supabase-admin");

    installRuntimeFetchPatch();

    const run = (calls: number) =>
      runWithRequestMeter(40, async (meter) => {
        for (let i = 0; i < calls; i += 1) {
          await supabaseAdmin.from("data_sources").select("id").limit(1);
          await new Promise((resolve) => setTimeout(resolve, 1));
        }

        return meter.count;
      });

    expect(await Promise.all([run(3), run(1), run(5)])).toEqual([3, 1, 5]);
  });
});

describe("no unmetered server-side network call sites", () => {
  const SRC = path.resolve(__dirname, "../..");
  const ALLOWED = [
    "lib/observability/request-meter.ts",
    "proxy.ts", // outside the metered scope; its 2 requests are PRE_SCOPE_RESERVED_REQUESTS
  ];

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = path.join(dir, name);

      if (statSync(full).isDirectory()) {
        walk(full, out);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) && !full.includes("test-support")) {
        out.push(full);
      }
    }

    return out;
  }

  const files = walk(SRC).filter((file) => {
    const rel = path.relative(SRC, file);
    const text = readFileSync(file, "utf8");

    return !ALLOWED.includes(rel) && !/^\s*["']use client["']/m.test(text.slice(0, 400));
  });

  it("every Supabase client constructor passes the metered fetch", () => {
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8");

      return /\b(createClient|createServerClient)\(/.test(text) && !text.includes("meteredFetch");
    });

    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });

  it("no server module calls the bare global fetch (only meteredFetch or an injected fetchImpl)", () => {
    const offenders = files.filter((file) => {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(?<![:"'`])\/\/.*$/gm, "");

      return /(?<![\w.$])fetch\(/.test(text) && !text.includes("meteredFetch");
    });

    expect(offenders.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
